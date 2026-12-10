import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import type { Json } from "../supabase/types";
import {
  deleteSheetDraft,
  draftUserId,
  loadSheetDraft,
  readSheetForm,
  sameSnapshot,
  sameState,
  saveRemoteDraft,
  stableJson,
  writeLocalDraft,
  writeSheetForm,
  type SheetDraft,
  type SheetFormSnapshot,
  type SheetFormState,
} from "./sheetDraft";

/**
 * Unsaved changes and drafts for every EntitySheet with a form (see CLAUDE.md, "Create/edit
 * views"). The sheet takes a snapshot of its form the first time the user touches it (by then the
 * entity has loaded into it); from there on it compares the form with that snapshot:
 *
 * - `FormActions` keeps Save disabled on an edit sheet until something differs, and shows
 *   "Restore changes", which writes the snapshot back.
 * - While something differs, the form is saved as a draft, debounced and only when it changed:
 *   to localStorage at once and to `sheet_drafts` (per user) a little later. Opening the same sheet
 *   again, on any device, offers to resume it. Saving the sheet, or undoing every change, drops it.
 *
 * Native fields are read from the DOM. A custom field (a picker, rich text, …) joins in with
 * `useSheetField(value, onChange)`, and wraps its own helper inputs in `data-sheet-draft="off"`.
 */

export interface SheetDraftState {
  enabled: boolean;
  /** An edit sheet: Save waits for a change. Create sheets can save their defaults. */
  requireChanges: boolean;
  dirty: boolean;
  restore: () => void;
}

interface SheetFieldRegistry {
  register: (key: string, field: { get: () => Json; set: (value: Json) => void }) => () => void;
  changed: () => void;
}

const DraftStateContext = createContext<SheetDraftState | null>(null);
const FieldRegistryContext = createContext<SheetFieldRegistry | null>(null);

/** Read by FormActions: whether the sheet has unsaved changes, and how to undo them. */
export function useSheetDraftState(): SheetDraftState | null {
  return useContext(DraftStateContext);
}

/**
 * Registers a custom form field with the sheet it's in, so its value counts as a change, goes into
 * drafts and comes back with "Restore changes" and "Resume draft". Values must be plain JSON. A
 * no-op outside a sheet.
 */
export function useSheetField<T>(value: T, onChange: ((value: T) => void) | undefined): void {
  const registry = useContext(FieldRegistryContext);
  const key = useId();
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    if (!registry) return;
    return registry.register(key, {
      get: () => (latest.current.value === undefined ? null : (JSON.parse(JSON.stringify(latest.current.value)) as Json)),
      set: (next) => latest.current.onChange?.(next as T),
    });
  }, [registry, key]);
  const serialized = useMemo(() => stableJson(value), [value]);
  useEffect(() => {
    registry?.changed();
  }, [registry, serialized]);
}

export function SheetDraftProviders({ value, registry, children }: { value: SheetDraftState; registry: SheetFieldRegistry; children: React.ReactNode }) {
  return (
    <FieldRegistryContext.Provider value={registry}>
      <DraftStateContext.Provider value={value}>{children}</DraftStateContext.Provider>
    </FieldRegistryContext.Provider>
  );
}

const LOCAL_DELAY_MS = 600;
const REMOTE_DELAY_MS = 2500;
/** A sheet that closes this soon after a submit, with no edits since, was saved: its draft goes. */
const SAVED_CLOSE_MS = 15000;

export interface SheetDraftController {
  state: SheetDraftState;
  registry: SheetFieldRegistry;
  /** A draft from earlier that differs from the form as it is, offered to resume. */
  pending: SheetDraft | null;
  resume: () => void;
  discard: () => void;
  onSubmitCapture: () => void;
}

export function useSheetDraftController(options: {
  enabled: boolean;
  requireChanges: boolean;
  draftKey: string;
  title: string | null;
  path: string | null;
  root: RefObject<HTMLElement | null>;
}): SheetDraftController {
  const { enabled, requireChanges, draftKey, title, path, root } = options;
  const fields = useRef(new Map<string, { get: () => Json; set: (value: Json) => void }>());
  const baseline = useRef<SheetFormSnapshot | null>(null);
  const current = useRef<SheetFormSnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [stored, setStored] = useState<SheetDraft | null>(null);
  const [pending, setPending] = useState<SheetDraft | null>(null);
  const userId = useRef<string | null>(null);
  /** What the database and the browser last got, so an unchanged form isn't written again. */
  const lastWritten = useRef<string | null>(null);
  const lastLocal = useRef<string | null>(null);
  const wroteDraft = useRef(false);
  const submittedAt = useRef<number | null>(null);
  const lastEditAt = useRef(0);
  const timers = useRef<{ local?: ReturnType<typeof setTimeout>; remote?: ReturnType<typeof setTimeout>; scan?: number }>({});
  const meta = useRef({ draftKey, title, path });
  meta.current = { draftKey, title, path };

  const customValues = useCallback((): Record<string, Json> => {
    const out: Record<string, Json> = {};
    for (const [key, field] of fields.current) out[key] = field.get();
    return out;
  }, []);

  const snapshot = useCallback((): SheetFormSnapshot | null => {
    const el = root.current;
    return el ? readSheetForm(el, customValues()) : null;
  }, [root, customValues]);

  const scheduleSave = useCallback((state: SheetFormState | null) => {
    const uid = userId.current;
    clearTimeout(timers.current.local);
    clearTimeout(timers.current.remote);
    if (!uid) return;
    const { draftKey: key, title: t, path: p } = meta.current;
    if (!state) {
      // Back to how it was: drop the draft this sheet wrote.
      if (!wroteDraft.current) return;
      timers.current.local = setTimeout(() => {
        wroteDraft.current = false;
        lastWritten.current = null;
        lastLocal.current = null;
        void deleteSheetDraft(uid, key);
      }, LOCAL_DELAY_MS);
      return;
    }
    const body = stableJson(state);
    if (body === lastWritten.current && body === lastLocal.current) return;
    timers.current.local = setTimeout(() => {
      const draft: SheetDraft = { key, title: t, path: p, data: state, updated_at: new Date().toISOString() };
      writeLocalDraft(uid, draft);
      lastLocal.current = body;
      wroteDraft.current = true;
      if (body === lastWritten.current) return;
      timers.current.remote = setTimeout(() => {
        lastWritten.current = body;
        void saveRemoteDraft(uid, draft);
      }, REMOTE_DELAY_MS - LOCAL_DELAY_MS);
    }, LOCAL_DELAY_MS);
  }, []);

  const recompute = useCallback(() => {
    const now = snapshot();
    if (!now) return;
    current.current = now;
    const base = baseline.current;
    const isDirty = !!base && !sameSnapshot(base, now);
    setDirty(isDirty);
    if (base) scheduleSave(sameState(base, now) ? null : { fields: now.fields, custom: now.custom });
  }, [snapshot, scheduleSave]);

  const scan = useCallback(() => {
    if (timers.current.scan) return;
    timers.current.scan = requestAnimationFrame(() => {
      timers.current.scan = undefined;
      recompute();
    });
  }, [recompute]);

  const captureBaseline = useCallback(() => {
    if (baseline.current) return;
    baseline.current = snapshot();
  }, [snapshot]);

  const registry = useMemo<SheetFieldRegistry>(
    () => ({
      register: (key, field) => {
        fields.current.set(key, field);
        return () => {
          fields.current.delete(key);
        };
      },
      changed: () => scan(),
    }),
    [scan],
  );

  // The first touch fixes "how it was"; every change after that is compared with it.
  useEffect(() => {
    const el = root.current;
    if (!enabled || !el) return;
    const touch = (event: Event) => {
      if (!event.isTrusted) return;
      captureBaseline();
      lastEditAt.current = Date.now();
      scan();
    };
    const changed = () => {
      lastEditAt.current = Date.now();
      scan();
    };
    const capture = { capture: true } as const;
    for (const type of ["pointerdown", "keydown", "paste", "drop"]) el.addEventListener(type, touch, capture);
    el.addEventListener("input", changed);
    el.addEventListener("change", changed);
    const observer = new MutationObserver(scan);
    observer.observe(el, { subtree: true, childList: true, characterData: true, attributeFilter: ["aria-pressed", "aria-checked", "aria-selected"] });
    return () => {
      for (const type of ["pointerdown", "keydown", "paste", "drop"]) el.removeEventListener(type, touch, capture);
      el.removeEventListener("input", changed);
      el.removeEventListener("change", changed);
      observer.disconnect();
    };
  }, [enabled, root, captureBaseline, scan]);

  // A draft from earlier, on this device or another.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const uid = await draftUserId();
      if (cancelled || !uid) return;
      userId.current = uid;
      const draft = await loadSheetDraft(uid, draftKey);
      if (!cancelled && draft) {
        lastWritten.current = stableJson(draft.data);
        setStored(draft);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, draftKey]);

  // Offer it while it differs from what the form shows.
  useEffect(() => {
    if (!stored) {
      setPending(null);
      return;
    }
    const id = setTimeout(() => {
      const now = current.current ?? snapshot();
      setPending(now && sameState(stored.data, now) ? null : stored);
    }, 300);
    return () => clearTimeout(id);
  }, [stored, dirty, snapshot]);

  // Saved (closed soon after a submit, untouched since): the draft has done its job.
  useEffect(() => {
    const t = timers.current;
    return () => {
      clearTimeout(t.local);
      clearTimeout(t.remote);
      if (t.scan) cancelAnimationFrame(t.scan);
      const uid = userId.current;
      const at = submittedAt.current;
      if (uid && at && Date.now() - at < SAVED_CLOSE_MS && lastEditAt.current <= at) {
        void deleteSheetDraft(uid, meta.current.draftKey);
      } else if (uid && baseline.current && current.current && !sameState(baseline.current, current.current)) {
        // Closed with unsaved changes: make sure the latest state is stored right away.
        const draft: SheetDraft = {
          key: meta.current.draftKey,
          title: meta.current.title,
          path: meta.current.path,
          data: { fields: current.current.fields, custom: current.current.custom },
          updated_at: new Date().toISOString(),
        };
        const body = stableJson(draft.data);
        if (body !== lastLocal.current) writeLocalDraft(uid, draft);
        if (body !== lastWritten.current) void saveRemoteDraft(uid, draft);
      }
    };
  }, []);

  const setCustom = useCallback((key: string, value: Json) => fields.current.get(key)?.set(value), []);

  const restore = useCallback(() => {
    const el = root.current;
    const base = baseline.current;
    if (!el || !base) return;
    void writeSheetForm(el, base, setCustom).then(() => scan());
  }, [root, setCustom, scan]);

  const resume = useCallback(() => {
    const el = root.current;
    if (!el || !stored) return;
    captureBaseline();
    setPending(null);
    setStored(null);
    void writeSheetForm(el, stored.data, setCustom).then(() => {
      lastEditAt.current = Date.now();
      scan();
    });
  }, [root, stored, captureBaseline, setCustom, scan]);

  const discard = useCallback(() => {
    setPending(null);
    setStored(null);
    lastWritten.current = null;
    lastLocal.current = null;
    wroteDraft.current = false;
    if (userId.current) void deleteSheetDraft(userId.current, draftKey);
  }, [draftKey]);

  const onSubmitCapture = useCallback(() => {
    submittedAt.current = Date.now();
  }, []);

  const state = useMemo<SheetDraftState>(() => ({ enabled, requireChanges, dirty, restore }), [enabled, requireChanges, dirty, restore]);
  return { state, registry, pending, resume, discard, onSubmitCapture };
}
