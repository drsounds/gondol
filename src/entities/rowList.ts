import { isEditableElement, isMac } from "../navigation/shortcuts";
import { playerHost } from "../playback/playerHost";
import { findEntityTarget, playEntity } from "../playback/PlayerStage";
import type { MenuAction } from "./ActionMenu";

/**
 * Rows in lists and tables, all behaving like a playlist's (and like Spotify's):
 *
 * - With a mouse, a click anywhere on a row selects it (Ctrl/⌘ toggles, Shift selects a range) and
 *   a double-click plays it, or opens it when there is nothing to play. On touch screens a tap
 *   plays or opens at once (holding opens the row menu, see ActionMenu).
 * - The keyboard moves through the rows: ↑/↓, Home/End, PageUp/PageDown (Shift extends), Mod+A
 *   selects all, Escape clears, Enter plays (Mod/Alt+Enter opens), F2 edits, Delete deletes and
 *   Mod+C copies the selected rows' URIs. Lists that can do more (a playlist cuts, pastes and moves
 *   rows) pass handlers with `useRowList`.
 *
 * It needs no per-list code: every `.action-row` (or `tr.clickable-row`) whose parent is a `tbody`,
 * a `.library-list` or a `[data-row-list]` takes part, through listeners on the document that
 * `installRowLists()` adds once (the shell's `<RowLists/>`). `data-row-list="off"` opts a list out.
 * Selection is drawn from `data-selected` / `data-row-cursor` on the rows.
 */

export const ROW_SELECTOR = ".action-row, tr.clickable-row";
const LIST_SELECTOR = "tbody, .library-list, [data-row-list]";
/** Rows that are tiles (grids, carousels) rather than list rows, and lists that opt out. */
const SKIP_SELECTOR = "[data-row-list='off'], [data-row-list='off'] *, [class*='-tile'], [class*='card']";
/** Things in a row that do something of their own when clicked. The row's main button doesn't. */
const INTERACTIVE_SELECTOR = [
  "a[href]",
  "button:not(.library-row__main):not(.search-row__main):not([data-row-main])",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "[contenteditable='true']",
  "[role='button']",
  "[role='checkbox']",
  "[role='switch']",
  "[role='menuitem']",
  "[role='option']",
  "[role='tab']",
  "[role='slider']",
  ".action-menu-trigger",
  ".action-row__like",
].join(", ");
const PAGE = 10;
/** How long a double-click waits to find out whether a row without a direct player can play. */
const PLAYABLE_WAIT_MS = 400;

export interface RowSelection {
  keys: string[];
  /** Where a Shift range starts. */
  anchor: string | null;
  /** The row the arrow keys move from. */
  cursor: string | null;
}

export const NO_ROW_SELECTION: RowSelection = { keys: [], anchor: null, cursor: null };

/** What a list does beyond selecting (all optional: the defaults use the rows' menus and URIs). */
export interface RowListHandlers {
  /** Enter, a double-click or a tap: play the row, else open it. */
  activate?: (key: string, row: HTMLElement) => void;
  /** Mod+Enter / Alt+Enter. */
  open?: (key: string, row: HTMLElement) => void;
  /** Delete / Backspace on the selection. */
  remove?: (keys: string[]) => void;
  /** Alt+↑/↓ (or Mod+Shift+↑/↓) moves the selection. */
  move?: (keys: string[], direction: 1 | -1) => void;
  /** F2. */
  edit?: (key: string) => void;
  /** Mod+C / Mod+X. Without it, copying puts the rows' entity URIs on the clipboard; cutting needs it. */
  copy?: (keys: string[], cut: boolean, event: ClipboardEvent) => void;
  /** Mod+V. */
  paste?: (text: string, event: ClipboardEvent) => void;
  /** False while the list shouldn't answer keys (a sheet of its own is open). */
  active?: () => boolean;
}

/** What a row does when activated or opened, registered by the row itself (EntityRow). */
export interface RowBehaviour {
  activate?: () => void;
  open?: () => void;
}

const behaviours = new WeakMap<HTMLElement, RowBehaviour>();
const menus = new WeakMap<HTMLElement, () => MenuAction[]>();
const lists = new WeakMap<HTMLElement, RowList>();
let autoKey = 0;
const autoKeys = new WeakMap<HTMLElement, string>();
let activeList: RowList | null = null;
/** An element whose next click is ours to let through (an activation falling back to the row's own click). */
let passThrough: Element | null = null;
let lastPointer: string = "mouse";
let messages: { copied: (count: number) => string } = { copied: (count) => `Copied ${count}` };
let toast: (message: string) => void = () => {};
let openUri: ((uri: string) => void) | null = null;

/** Registers what a row does on activation (play) and opening; returns the removal. */
export function setRowBehaviour(row: HTMLElement, behaviour: RowBehaviour): () => void {
  behaviours.set(row, behaviour);
  return () => {
    if (behaviours.get(row) === behaviour) behaviours.delete(row);
  };
}

/** Registers a row's menu actions (ActionMenu), so Delete and F2 can run its delete and edit items. */
export function setRowMenu(row: HTMLElement, actions: () => MenuAction[]): () => void {
  menus.set(row, actions);
  return () => {
    if (menus.get(row) === actions) menus.delete(row);
  };
}

/** The key a row is selected by: `data-row-key`, else its entity URI, else one made up for it. */
export function rowKey(row: HTMLElement): string {
  const own = row.dataset.rowKey ?? row.dataset.entityUri;
  if (own) return own;
  let key = autoKeys.get(row);
  if (!key) {
    key = `row-${++autoKey}`;
    autoKeys.set(row, key);
  }
  return key;
}

function isListContainer(element: Element | null): element is HTMLElement {
  return !!element && element instanceof HTMLElement && element.matches(LIST_SELECTOR) && !element.matches(SKIP_SELECTOR);
}

/** The row `target` is in, when it's a row of a list (not a tile, not a nested row's parent). */
export function rowOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest<HTMLElement>(ROW_SELECTOR);
  if (!row || row.matches(SKIP_SELECTOR) || !isListContainer(row.parentElement)) return null;
  return row;
}

function listFor(container: HTMLElement): RowList {
  let list = lists.get(container);
  if (!list) {
    list = new RowList(container);
    lists.set(container, list);
  }
  return list;
}

/** The list a container element runs (made on first use). */
export function rowListFor(container: HTMLElement): RowList {
  return listFor(container);
}

function isTouch(): boolean {
  if (lastPointer === "touch" || lastPointer === "pen") return true;
  return typeof window !== "undefined" && !!window.matchMedia?.("(hover: none) and (pointer: coarse)").matches;
}

function hasTextSelection() {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  return !!selection && !selection.isCollapsed && selection.toString().trim().length > 0;
}

/** A sheet or dialog is open over the page (keys on the page body are then not the list's). */
function modalOpen(): boolean {
  return !!document.querySelector("[aria-modal='true'], dialog[open], .sheet-backdrop, .entity-sheet");
}

/**
 * Opens a row the way clicking it did before lists selected on click: its own main control (or the
 * row, for `.clickable-row`s), else its entity's page, else its first link.
 */
function clickRow(row: HTMLElement) {
  const main =
    row.querySelector<HTMLElement>(".library-row__main, .search-row__main, [data-row-main]") ??
    (row.matches(".clickable-row") ? row : null);
  const uri = row.dataset.entityUri;
  if (!main && uri && openUri) {
    openUri(uri);
    return;
  }
  const target = main ?? row.querySelector<HTMLElement>("a[href]");
  if (!target || (target as HTMLButtonElement).disabled) return;
  passThrough = target;
  try {
    target.click();
  } finally {
    passThrough = null;
  }
}

/** Plays an entity when it has a player (found within a moment); otherwise does `fallback`. */
async function playOr(uri: string, title: string, fallback: () => void) {
  if (playerHost.canPlay(uri)) {
    if (!(await playEntity({ uri, title }).catch(() => false))) fallback();
    return;
  }
  const found = await Promise.race([
    findEntityTarget({ uri, title }).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), PLAYABLE_WAIT_MS)),
  ]);
  if (found && (await playEntity({ uri, title }).catch(() => false))) return;
  fallback();
}

function rowTitle(row: HTMLElement): string {
  return (row.querySelector(".library-row__label, .search-row__title, td")?.textContent ?? "").trim();
}

/** Runs the row's own menu item (`delete`, `edit`, …), if it has one that's enabled. */
function runMenuAction(row: HTMLElement, keys: string[]): boolean {
  const action = menus.get(row)?.().find((a) => keys.includes(a.key) && !a.disabled);
  if (!action) return false;
  action.onSelect();
  return true;
}

export class RowList {
  readonly container: HTMLElement;
  handlers: RowListHandlers = {};
  private selection: RowSelection = NO_ROW_SELECTION;
  private listeners = new Set<() => void>();
  private observer: MutationObserver | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    if (typeof MutationObserver !== "undefined") {
      // Rows re-rendered, added (a paste) or filtered keep showing what's selected.
      this.observer = new MutationObserver(() => this.paint());
      this.observer.observe(container, { childList: true });
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSelection = () => this.selection;

  rows(): HTMLElement[] {
    return Array.from(this.container.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el.matches(ROW_SELECTOR) && !el.matches(SKIP_SELECTOR) && !el.hidden && !el.classList.contains("action-row--filtered"),
    );
  }

  keys(): string[] {
    return this.rows().map(rowKey);
  }

  row(key: string | null): HTMLElement | null {
    return key ? (this.rows().find((r) => rowKey(r) === key) ?? null) : null;
  }

  /** The selected keys in list order, else the cursor row's. */
  chosen(): string[] {
    const { keys, cursor } = this.selection;
    const wanted = new Set(keys.length > 0 ? keys : cursor ? [cursor] : []);
    return this.keys().filter((k) => wanted.has(k));
  }

  select(keys: string[], anchor: string | null = keys[0] ?? null, cursor: string | null = keys[keys.length - 1] ?? null) {
    this.set({ keys, anchor, cursor });
  }

  set(selection: RowSelection) {
    const same =
      selection.anchor === this.selection.anchor &&
      selection.cursor === this.selection.cursor &&
      selection.keys.length === this.selection.keys.length &&
      selection.keys.every((k, i) => k === this.selection.keys[i]);
    if (same) return;
    this.selection = selection;
    this.paint();
    this.listeners.forEach((l) => l());
  }

  /** Marks the selected rows and the cursor row in the DOM. */
  paint() {
    const selected = new Set(this.selection.keys);
    for (const row of Array.from(this.container.children)) {
      if (!(row instanceof HTMLElement) || !row.matches(ROW_SELECTOR)) continue;
      const key = rowKey(row);
      const on = selected.has(key);
      if (on) row.setAttribute("data-selected", "true");
      else row.removeAttribute("data-selected");
      if (row.matches("tr, li, [role='row'], [role='option']")) row.setAttribute("aria-selected", on ? "true" : "false");
      if (key === this.selection.cursor) row.setAttribute("data-row-cursor", "true");
      else row.removeAttribute("data-row-cursor");
    }
  }

  focus(key: string | null) {
    const row = this.row(key);
    if (!row) return;
    if (!row.hasAttribute("tabindex")) row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: "nearest" });
  }

  goTo(index: number, extend: boolean) {
    const keys = this.keys();
    const key = keys[index];
    if (!key) return;
    const { anchor } = this.selection;
    if (extend && anchor) {
      const from = keys.indexOf(anchor);
      const [lo, hi] = from < 0 ? [index, index] : [Math.min(from, index), Math.max(from, index)];
      this.set({ keys: keys.slice(lo, hi + 1), anchor, cursor: key });
    } else {
      this.select([key]);
    }
    this.focus(key);
  }

  moveCursor(direction: 1 | -1, extend: boolean) {
    const keys = this.keys();
    if (keys.length === 0) return;
    const at = this.selection.cursor ? keys.indexOf(this.selection.cursor) : -1;
    this.goTo(at < 0 ? (direction > 0 ? 0 : keys.length - 1) : Math.max(0, Math.min(keys.length - 1, at + direction)), extend);
  }

  /** A click (mouse) on a row: select, toggle with Ctrl/⌘, a range with Shift. */
  click(row: HTMLElement, event: MouseEvent) {
    const key = rowKey(row);
    const toggle = isMac() ? event.metaKey : event.ctrlKey || event.metaKey;
    if (event.shiftKey) {
      const keys = this.keys();
      this.goTo(keys.indexOf(key), true);
      return;
    }
    if (toggle) {
      const { keys } = this.selection;
      this.set({ keys: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key], anchor: key, cursor: key });
    } else {
      this.select([key]);
    }
    this.focus(key);
  }

  activate(row: HTMLElement) {
    const key = rowKey(row);
    if (this.handlers.activate) return this.handlers.activate(key, row);
    const own = behaviours.get(row);
    if (own?.activate) return own.activate();
    const uri = row.dataset.entityUri;
    if (uri) void playOr(uri, rowTitle(row), () => this.open(row));
    else this.open(row);
  }

  open(row: HTMLElement) {
    const key = rowKey(row);
    if (this.handlers.open) return this.handlers.open(key, row);
    const own = behaviours.get(row);
    if (own?.open) return own.open();
    clickRow(row);
  }

  /** Keys while focus is in the list (or on the page, when it was the last list used). */
  key(event: KeyboardEvent): void {
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const keys = this.keys();
    const done = () => event.preventDefault();
    const { cursor } = this.selection;
    if (mod && !event.altKey && !event.shiftKey && key === "a") {
      if (keys.length === 0) return;
      done();
      this.select(keys, keys[0], cursor ?? keys[0]);
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      const direction = key === "ArrowUp" ? -1 : 1;
      if (event.altKey || (mod && event.shiftKey)) {
        if (!this.handlers.move) return;
        const chosen = this.chosen();
        if (chosen.length === 0) return;
        done();
        this.handlers.move(chosen, direction);
        if (cursor) this.focus(cursor);
      } else if (!mod) {
        done();
        this.moveCursor(direction, event.shiftKey);
      }
    } else if ((key === "Home" || key === "End") && !mod && !event.altKey && keys.length > 0) {
      done();
      this.goTo(key === "Home" ? 0 : keys.length - 1, event.shiftKey);
    } else if ((key === "PageUp" || key === "PageDown") && !mod && !event.altKey && keys.length > 0) {
      done();
      const at = Math.max(0, cursor ? keys.indexOf(cursor) : 0);
      this.goTo(Math.max(0, Math.min(keys.length - 1, at + (key === "PageUp" ? -PAGE : PAGE))), event.shiftKey);
    } else if (key === "Escape" && this.selection.keys.length > 0) {
      done();
      this.set({ keys: [], anchor: null, cursor });
    } else if (key === "F2" && !mod && !event.altKey) {
      const row = this.row(cursor);
      if (!row) return;
      if (this.handlers.edit) {
        done();
        this.handlers.edit(rowKey(row));
      } else if (runMenuAction(row, ["edit"])) done();
    } else if ((key === "Delete" || key === "Backspace") && !event.altKey && !event.shiftKey) {
      const chosen = this.chosen();
      if (chosen.length === 0) return;
      if (this.handlers.remove) {
        done();
        this.handlers.remove(chosen);
      } else if (chosen.length === 1) {
        // One row at a time: its menu's delete asks for confirmation itself.
        const row = this.row(chosen[0]);
        if (row && runMenuAction(row, ["delete", "remove"])) done();
      }
    } else if (key === "Enter") {
      const target = event.target as HTMLElement | null;
      // Enter on a control in the row (its ⋯, a checkbox) is that control's.
      if (target?.closest(INTERACTIVE_SELECTOR) && rowOf(target)) return;
      const row = this.row(cursor) ?? rowOf(target);
      if (!row) return;
      done();
      if (mod || event.altKey) this.open(row);
      else this.activate(row);
    }
  }

  clipboard(event: ClipboardEvent): void {
    if (event.type === "paste") {
      if (!this.handlers.paste) return;
      const text = event.clipboardData?.getData("text/plain") || event.clipboardData?.getData("text/uri-list") || "";
      if (!text.trim()) return;
      event.preventDefault();
      this.handlers.paste(text, event);
      return;
    }
    if (hasTextSelection()) return;
    const chosen = this.chosen();
    if (chosen.length === 0) return;
    const cut = event.type === "cut";
    if (this.handlers.copy) {
      this.handlers.copy(chosen, cut, event);
      return;
    }
    if (cut) return;
    const uris = chosen.map((k) => this.row(k)?.dataset.entityUri).filter((u): u is string => !!u);
    if (uris.length === 0 || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", uris.join("\n"));
    toast(messages.copied(uris.length));
  }

  isActive(): boolean {
    return this.container.isConnected && (this.handlers.active?.() ?? true);
  }
}

/** The list a keyboard or clipboard event is for: the focused one, or the last one used while nothing has focus. */
function listForEvent(event: Event): RowList | null {
  const target = event.target;
  if (isEditableElement(target)) return null;
  const row = rowOf(target);
  if (row) return listFor(row.parentElement as HTMLElement);
  if (target instanceof HTMLElement && isListContainer(target)) return listFor(target);
  if ((target === document.body || target === document.documentElement) && activeList?.isActive() && !modalOpen()) return activeList;
  return null;
}

let installed = 0;

/**
 * Adds the document listeners every list shares. Returns the removal; safe to call more than once.
 * `copied` words the toast after copying rows; `showToast` shows it; `openUri` opens a row's entity
 * when the row has nothing of its own to click.
 */
export function installRowLists(
  options: { copied?: (count: number) => string; showToast?: (message: string) => void; openUri?: (uri: string) => void } = {},
): () => void {
  if (options.copied) messages = { copied: options.copied };
  if (options.showToast) toast = options.showToast;
  if (options.openUri) openUri = options.openUri;
  if (typeof document === "undefined") return () => {};
  installed++;
  if (installed > 1) return () => void installed--;

  const onPointerDown = (event: PointerEvent) => {
    lastPointer = event.pointerType || "mouse";
    const row = rowOf(event.target);
    // Shift-click selects rows, not text.
    if (row && event.shiftKey && lastPointer === "mouse" && !(event.target as Element).closest(INTERACTIVE_SELECTOR)) event.preventDefault();
  };
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target as Element | null;
    if (passThrough && target && (target === passThrough || passThrough.contains(target))) return;
    const row = rowOf(target);
    if (!row) return;
    // Controls in the row do their own thing (links, checkboxes, the ⋯ menu, the like).
    const control = target?.closest(INTERACTIVE_SELECTOR);
    if (control && row.contains(control)) return;
    // Keyboard clicks (Space on the main button) activate, like Enter.
    const list = listFor(row.parentElement as HTMLElement);
    activeList = list;
    if (!list.isActive()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.detail === 0 || isTouch()) {
      // A tap plays or opens at once, as on Spotify's phone app (no selection left behind).
      if (event.detail === 0) list.select([rowKey(row)]);
      list.activate(row);
      return;
    }
    list.click(row, event);
  };
  const onDoubleClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || isTouch()) return;
    const target = event.target as Element | null;
    const row = rowOf(target);
    if (!row) return;
    const control = target?.closest(INTERACTIVE_SELECTOR);
    if (control && row.contains(control)) return;
    if (event.shiftKey || event.ctrlKey || event.metaKey) return;
    const list = listFor(row.parentElement as HTMLElement);
    if (!list.isActive()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    list.activate(row);
  };
  const onFocusIn = (event: FocusEvent) => {
    const row = rowOf(event.target);
    if (!row) return;
    const list = listFor(row.parentElement as HTMLElement);
    activeList = list;
    const key = rowKey(row);
    const selection = list.getSelection();
    if (selection.cursor !== key) list.set({ ...selection, cursor: key, anchor: selection.keys.length > 0 ? selection.anchor : key });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const list = listForEvent(event);
    if (list?.isActive()) list.key(event);
  };
  const onClipboard = (event: ClipboardEvent) => {
    if (event.defaultPrevented) return;
    const list = listForEvent(event);
    if (list?.isActive()) list.clipboard(event);
  };
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("dblclick", onDoubleClick, true);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("copy", onClipboard);
  document.addEventListener("cut", onClipboard);
  document.addEventListener("paste", onClipboard);
  return () => {
    installed--;
    if (installed > 0) return;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("dblclick", onDoubleClick, true);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("copy", onClipboard);
    document.removeEventListener("cut", onClipboard);
    document.removeEventListener("paste", onClipboard);
  };
}
