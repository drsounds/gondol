import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Icon } from "../design-system/bungalow-79d923";
import { useI18n } from "../i18n/i18n";
import { useCustomize } from "./CustomizeContext";
import {
  isDefaultLayout,
  LAYOUT_SCOPES,
  mergeLayout,
  moveElement,
  parseLayout,
  setElementHidden,
  toLayout,
  type LayoutScope,
  type PlacedElement,
} from "./layout";
import { useSaveViewLayout, useViewLayout } from "./viewLayouts";

/** One of a view's own elements: its id (stable: layouts store it), its name and what it draws. */
export interface ViewElement {
  id: string;
  title: string;
  node: ReactNode;
}

export interface CustomizableViewProps {
  /** The view's id, stable across releases: `home`, `entity:creator`, `<app>.<view>`. */
  view: string;
  /** Its name, for the edit bar and the AI tools. */
  title: string;
  /** Its elements, in their default order. */
  elements: ViewElement[];
  className?: string;
}

/** How long a finger rests on an element before it can be dragged (the row menus' hold is the same idea). */
const HOLD_MS = 500;
/** How far a finger may move during the hold before it counts as scrolling. */
const HOLD_SLOP = 8;

/**
 * A view whose elements users can reorder and hide (./layout.ts), in their own layout or, for a
 * site's owner, the site's. Outside customize mode it draws the elements in the layout's order and
 * nothing else, so a page that nobody customized looks exactly as before. In customize mode every
 * element gets a frame with a drag handle and a hide switch; with a mouse it is dragged by the
 * handle, on touch screens by holding it for half a second, and ↑/↓ on the handle move it too.
 * Every change is saved at once.
 */
export function CustomizableView({ view, title, elements, className }: CustomizableViewProps) {
  const { t } = useI18n();
  const customize = useCustomize();
  const editing = !!customize?.editing;
  const scope: LayoutScope = customize?.scope ?? "user";
  const state = useViewLayout(view);
  const save = useSaveViewLayout(view);
  const defaults = useMemo(() => elements.map((element) => element.id), [elements]);
  const defaultsKey = defaults.join("\n");

  // While customizing a scope, it starts from what that scope (or a less specific one) stores.
  const editingLayout = useMemo(() => {
    for (const s of LAYOUT_SCOPES.slice(LAYOUT_SCOPES.indexOf(scope))) {
      const layout = parseLayout(state.stored[s]);
      if (layout) return layout;
    }
    return null;
  }, [scope, state.stored]);
  const shown = useMemo(
    () => mergeLayout(defaults, editing ? editingLayout : state.layout),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [defaultsKey, editing, editingLayout, state.layout],
  );

  // The order while dragging, before it is saved.
  const [draft, setDraft] = useState<PlacedElement[] | null>(null);
  const order = draft ?? shown;

  const scopeIdOf = useCallback((s: LayoutScope) => state.scopeIds[s] ?? null, [state.scopeIds]);
  const persist = useCallback(
    (next: PlacedElement[]) => {
      const scopeId = scopeIdOf(scope);
      if (!scopeId) return;
      // A scope that would just repeat the defaults stores nothing, unless a less specific scope differs.
      const fallback = LAYOUT_SCOPES.slice(LAYOUT_SCOPES.indexOf(scope) + 1).some((s) => parseLayout(state.stored[s]));
      const layout = isDefaultLayout(defaults, next) && !fallback ? null : toLayout(next);
      save.mutate({ scope, scopeId, layout });
    },
    [defaults, save, scope, scopeIdOf, state.stored],
  );

  // Register with the page, so the Customize button shows and Reset reaches this view.
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveRef = useRef(save);
  saveRef.current = save;
  const register = customize?.register;
  // Registered again when what is stored changes, so the edit bar's Reset follows it.
  const storedKey = JSON.stringify(state.stored);
  useEffect(() => {
    if (!register) return;
    return register({
      id: view,
      title,
      customized: (s) => !!parseLayout(stateRef.current.stored[s]),
      reset: (s) => {
        const scopeId = stateRef.current.scopeIds[s];
        if (scopeId) saveRef.current.mutate({ scope: s, scopeId, layout: null });
      },
    });
  }, [register, view, title, storedKey]);

  // Dragging: the dragged element's id and the pointer; the order follows the pointer live.
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointerId: number; startY: number } | null>(null);
  const hold = useRef<{ timer: number; pointerId: number; x: number; y: number; id: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const lastY = useRef(0);

  const targetIndex = (clientY: number, id: string, list: PlacedElement[]) => {
    const nodes = Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-customize-id]") ?? []);
    let index = 0;
    for (const node of nodes) {
      if (node.dataset.customizeId === id) continue;
      const rect = node.getBoundingClientRect();
      if (clientY > rect.top + rect.height / 2) index++;
    }
    return Math.min(index, list.length - 1);
  };

  const startDrag = (id: string, pointerId: number, clientY: number) => {
    drag.current = { id, pointerId, startY: clientY };
    lastY.current = clientY;
    setDraggingId(id);
    setDraft(order);
  };

  const cancelHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, id: string, fromHandle: boolean) => {
    if (!editing || drag.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (fromHandle) {
      event.preventDefault();
      event.stopPropagation();
      startDrag(id, event.pointerId, event.clientY);
      return;
    }
    if (event.pointerType === "mouse") return;
    // Touch and pen: hold still to pick the element up, so a swipe still scrolls the page.
    const pointerId = event.pointerId;
    const startY = event.clientY;
    cancelHold();
    hold.current = {
      pointerId,
      x: event.clientX,
      y: event.clientY,
      id,
      timer: window.setTimeout(() => {
        hold.current = null;
        navigator.vibrate?.(10);
        startDrag(id, pointerId, startY);
      }, HOLD_MS),
    };
  };

  const follow = (clientY: number) => {
    const current = drag.current;
    if (!current) return;
    setDraft((list) => {
      const base = list ?? order;
      const from = base.findIndex((element) => element.id === current.id);
      const to = targetIndex(clientY, current.id, base);
      return from === to || from < 0 ? base : moveElement(base, from, to);
    });
  };

  // Before a hold has picked an element up, moving the finger means scrolling.
  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const pending = hold.current;
    if (pending && pending.pointerId === event.pointerId && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > HOLD_SLOP) cancelHold();
  };

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const endDrag = (pointerId: number, commit: boolean) => {
    const current = drag.current;
    if (!current || current.pointerId !== pointerId) return;
    drag.current = null;
    setDraggingId(null);
    const next = draftRef.current;
    setDraft(null);
    const ids = (list: PlacedElement[]) => list.map((e) => e.id).join("\n");
    if (commit && next && ids(next) !== ids(shownRef.current)) persistRef.current(next);
  };
  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  // While an element is held on a touch screen the page must not scroll under it; near the top or
  // bottom edge of what scrolls, it scrolls by itself so an element can go anywhere on a long page.
  const followRef = useRef(follow);
  followRef.current = follow;
  useEffect(() => {
    if (!draggingId) return;
    const stop = (event: TouchEvent) => event.preventDefault();
    document.addEventListener("touchmove", stop, { passive: false });
    // The page listens rather than the element: reordering moves the element in the DOM, which
    // would drop a pointer capture.
    const move = (event: PointerEvent) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      event.preventDefault();
      lastY.current = event.clientY;
      followRef.current(event.clientY);
    };
    const up = (event: PointerEvent) => endDragRef.current(event.pointerId, true);
    const cancel = (event: PointerEvent) => endDragRef.current(event.pointerId, false);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    const scroller = scrollParent(listRef.current);
    let frame = 0;
    const tick = () => {
      const bounds = scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const y = lastY.current;
      const edge = 64;
      // Not before the pointer has moved, or picking up an element near an edge would scroll at once.
      if (!drag.current || Math.abs(y - drag.current.startY) < HOLD_SLOP * 2) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const speed = y < bounds.top + edge ? -Math.ceil((bounds.top + edge - y) / 4) : y > bounds.bottom - edge ? Math.ceil((y - bounds.bottom + edge) / 4) : 0;
      if (speed) {
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== before) followRef.current(y);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("touchmove", stop);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [draggingId]);
  useEffect(() => () => cancelHold(), []);

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!delta) return;
    event.preventDefault();
    const to = index + delta;
    if (to < 0 || to >= order.length) return;
    const handle = event.currentTarget;
    persist(moveElement(order, index, to));
    // Keep the focus on the handle that moved.
    requestAnimationFrame(() => handle.focus());
  };

  const byId = useMemo(() => new Map(elements.map((element) => [element.id, element])), [elements]);
  const classes = ["customizable-view", editing ? "customizable-view--editing" : "", className ?? ""].filter(Boolean).join(" ");
  const first = customize?.views[0] === view;

  return (
    <div className={classes} data-customize-view={view}>
      <div ref={listRef} className="customizable-view__elements">
        {order.map((element, index) => {
          const own = byId.get(element.id);
          // Added components arrive with phase 2's component registry; until then they draw nothing.
          if (!own) return null;
          if (!editing) return element.hidden ? null : <div key={element.id} data-customize-id={element.id} className="customize-slot">{own.node}</div>;
          const name = element.title ?? own.title;
          return (
            <section
              key={element.id}
              data-customize-id={element.id}
              className={[
                "customize-element",
                element.hidden ? "is-hidden" : "",
                draggingId === element.id ? "is-dragging" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-label={name}
              onPointerDown={(event) => onPointerDown(event, element.id, false)}
              onPointerMove={onPointerMove}
              onPointerUp={cancelHold}
              onPointerCancel={cancelHold}
              onContextMenu={(event) => event.preventDefault()}
            >
              <header className="customize-element__bar">
                <button
                  type="button"
                  className="customize-element__handle"
                  aria-label={t("customize.move", { name })}
                  title={t("customize.moveHint")}
                  onPointerDown={(event) => onPointerDown(event, element.id, true)}
                  onKeyDown={(event) => onHandleKey(event, index)}
                >
                  <GripIcon />
                </button>
                <span className="customize-element__name">{name}</span>
                {element.hidden ? <span className="customize-element__badge">{t("customize.hidden")}</span> : null}
                <button
                  type="button"
                  className="customize-element__toggle"
                  aria-pressed={!element.hidden}
                  aria-label={element.hidden ? t("customize.show", { name }) : t("customize.hide", { name })}
                  title={element.hidden ? t("customize.show", { name }) : t("customize.hide", { name })}
                  onClick={() => persist(setElementHidden(order, element.id, !element.hidden))}
                >
                  <Icon name="eye" />
                </button>
              </header>
              <div className="customize-element__content" inert>
                {own.node}
              </div>
            </section>
          );
        })}
      </div>
      {!editing && first && customize ? (
        <div className="customize-entry">
          <button type="button" className="customize-entry__button" onClick={() => customize.setEditing(true)}>
            <Icon name="grid" /> {t("customize.page")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The nearest ancestor that scrolls vertically, else the page. */
function scrollParent(node: HTMLElement | null): HTMLElement {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if ((overflow === "auto" || overflow === "scroll" || overflow === "overlay") && el.scrollHeight > el.clientHeight) return el;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function GripIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
      {[3, 8, 13].flatMap((y) => [5, 11].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />))}
    </svg>
  );
}
