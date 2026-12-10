import { supabase } from "../supabase/client";
import type { Json } from "../supabase/types";

/**
 * The state of an EntitySheet's form, read straight from the DOM (every native field) plus the
 * values of the custom fields registered with `useSheetField()` (pickers, rich text, …). It is what
 * tells a sheet that it has unsaved changes, what "Restore changes" writes back and what an
 * autosaved draft holds. Plain JSON, so drafts can go to localStorage and the database.
 */
export interface SheetFormState {
  /** Native fields in document order: a key (id or tag/type/name/position) and the value. */
  fields: { k: string; v: string | boolean }[];
  /** Registered custom fields by their key. */
  custom: Record<string, Json>;
}

/** What is compared for "unsaved changes" but never saved or restored: the form's visible text and pressed states. */
export interface SheetFormSnapshot extends SheetFormState {
  look: string;
}

export interface SheetDraft {
  key: string;
  title: string | null;
  path: string | null;
  data: SheetFormState;
  updated_at: string;
}

/** create: a `new` segment, edit: an `edit` segment, else neither. */
export function sheetModeForPath(pathname: string): "create" | "edit" | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.includes("edit")) return "edit";
  if (segments.includes("new")) return "create";
  return null;
}

/** A field is left out of drafts and change tracking when it, or anything around it, says so. */
export const SHEET_DRAFT_OFF = '[data-sheet-draft="off"]';
const SKIPPED_TYPES = new Set(["password", "file", "hidden", "search", "submit", "button", "reset", "image"]);

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function trackedFields(root: HTMLElement): Field[] {
  const all = root.querySelectorAll<Field>("input, textarea, select");
  return [...all].filter((el) => {
    if (el.closest(SHEET_DRAFT_OFF)) return false;
    if (el.getAttribute("role") === "combobox") return false;
    if (el instanceof HTMLInputElement && SKIPPED_TYPES.has(el.type)) return false;
    // Secrets are never written to a draft.
    if (/(secret|password|api[-_]?key|token)/i.test(`${el.name} ${el.id} ${el.autocomplete}`)) return false;
    return true;
  });
}

function fieldKey(el: Field, index: number): string {
  const type = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
  return el.id && !/^[:«_]/.test(el.id) ? `#${el.id}` : `${type}:${el.name}:${index}`;
}

function fieldValue(el: Field): string | boolean {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked;
  if (el instanceof HTMLSelectElement && el.multiple) return [...el.selectedOptions].map((o) => o.value).join("\u001f");
  return el.value;
}

/** The form's visible text and toggle states, minus open suggestion lists and live regions. */
function lookOf(root: HTMLElement): string {
  const parts: string[] = [];
  const skip = (node: Element | null) => !!node?.closest(`${SHEET_DRAFT_OFF}, [role="listbox"], [role="status"], [aria-live], [aria-busy="true"]`);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.trim();
      if (text && !skip(node.parentElement) && !(node.parentElement instanceof HTMLTextAreaElement)) parts.push(text);
    } else {
      const el = node as Element;
      for (const attr of ["aria-pressed", "aria-checked", "aria-selected"]) {
        const value = el.getAttribute(attr);
        if (value !== null && !skip(el)) parts.push(`${attr}=${value}`);
      }
    }
  }
  return parts.join("\u001e");
}

export function readSheetForm(root: HTMLElement, custom: Record<string, Json>): SheetFormSnapshot {
  const fields = trackedFields(root).map((el, i) => ({ k: fieldKey(el, i), v: fieldValue(el) }));
  return { fields, custom, look: lookOf(root) };
}

export function sameState(a: SheetFormState, b: SheetFormState): boolean {
  return stableJson({ f: a.fields, c: a.custom }) === stableJson({ f: b.fields, c: b.custom });
}

export function sameSnapshot(a: SheetFormSnapshot, b: SheetFormSnapshot): boolean {
  return a.look === b.look && sameState(a, b);
}

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/**
 * Writes native field values back the way a user would, so React's onChange handlers update the
 * form's state: the native value setter plus an `input`/`change` event, and a click for checkboxes
 * and radios. Returns how many fields it changed.
 */
function writeFields(root: HTMLElement, wanted: SheetFormState["fields"]): number {
  const els = trackedFields(root);
  const byKey = new Map(wanted.map((f) => [f.k, f.v]));
  let changed = 0;
  els.forEach((el, i) => {
    const key = fieldKey(el, i);
    if (!byKey.has(key)) return;
    const value = byKey.get(key)!;
    if (fieldValue(el) === value) return;
    changed++;
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      if (el.checked !== value) el.click();
      return;
    }
    if (el instanceof HTMLSelectElement) {
      if (el.multiple) {
        const picked = new Set(String(value).split("\u001f"));
        for (const o of el.options) o.selected = picked.has(o.value);
      } else {
        el.value = String(value);
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return changed;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/**
 * Puts a saved state back into the form. Fields that only appear once another one has a value
 * (a kind that shows more fields) are written on a later pass, after React has rendered them.
 */
export async function writeSheetForm(
  root: HTMLElement,
  state: SheetFormState,
  setCustom: (key: string, value: Json) => void,
): Promise<void> {
  for (const [key, value] of Object.entries(state.custom)) setCustom(key, value);
  for (let pass = 0; pass < 4; pass++) {
    await nextFrame();
    if (writeFields(root, state.fields) === 0) break;
  }
}

// ---- Storage: the browser first (instant, offline), the database for other devices. ----

const LOCAL_PREFIX = "gondol:sheet-draft:";
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function localKey(userId: string, key: string) {
  return `${LOCAL_PREFIX}${userId}:${key}`;
}

function readLocal(userId: string, key: string): SheetDraft | null {
  try {
    const raw = window.localStorage.getItem(localKey(userId, key));
    if (!raw) return null;
    const draft = JSON.parse(raw) as SheetDraft;
    if (Date.now() - Date.parse(draft.updated_at) > MAX_AGE_MS) {
      window.localStorage.removeItem(localKey(userId, key));
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function writeLocalDraft(userId: string, draft: SheetDraft) {
  try {
    window.localStorage.setItem(localKey(userId, draft.key), JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the database copy still goes.
  }
}

function removeLocal(userId: string, key: string) {
  try {
    window.localStorage.removeItem(localKey(userId, key));
  } catch {
    // ignore
  }
}

// sheet_drafts isn't in gondol's base schema type; the app's migration creates it.
const drafts = () => (supabase as unknown as { from: (t: string) => ReturnType<typeof supabase.from> }).from("sheet_drafts");

export async function draftUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

/** The newer of the browser's and the database's draft for this sheet. */
export async function loadSheetDraft(userId: string, key: string): Promise<SheetDraft | null> {
  const local = readLocal(userId, key);
  let remote: SheetDraft | null = null;
  try {
    const { data } = await drafts()
      .select("draft_key, title, path, data, updated_at")
      .eq("user_id", userId)
      .eq("draft_key", key)
      .maybeSingle();
    const row = data as { draft_key: string; title: string | null; path: string | null; data: SheetFormState; updated_at: string } | null;
    if (row && Date.now() - Date.parse(row.updated_at) <= MAX_AGE_MS) {
      remote = { key: row.draft_key, title: row.title, path: row.path, data: row.data, updated_at: row.updated_at };
    }
  } catch {
    // Offline or the table isn't there: the browser's copy is enough.
  }
  if (!local) return remote;
  if (!remote) return local;
  return Date.parse(remote.updated_at) > Date.parse(local.updated_at) ? remote : local;
}

export async function saveRemoteDraft(userId: string, draft: SheetDraft): Promise<void> {
  try {
    await drafts().upsert(
      { user_id: userId, draft_key: draft.key, title: draft.title, path: draft.path, data: draft.data as unknown as Json, updated_at: draft.updated_at } as never,
      { onConflict: "user_id,draft_key" },
    );
  } catch {
    // The browser keeps it.
  }
}

export async function deleteSheetDraft(userId: string, key: string): Promise<void> {
  removeLocal(userId, key);
  try {
    await drafts().delete().eq("user_id", userId).eq("draft_key", key);
  } catch {
    // ignore
  }
}
