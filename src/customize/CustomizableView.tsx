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
  }, [register, view, title]);

  // Dragging: the dragged element's id and the pointer; the order follows the pointer live.
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointerId: number } | null>(null);
  const hold = useRef<{ timer: number; pointerId: number; x: number; y: number; id: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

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

  const startDrag = (id: string, pointerId: number, target: Element) => {
    drag.current = { id, pointerId };
    setDraggingId(id);
    setDraft(order);
    try {
      (target as HTMLElement).setPointerCapture(pointerId);
    } catch {
      // The pointer may already be gone.
    }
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
      startDrag(id, event.pointerId, event.currentTarget);
      return;
    }
    if (event.pointerType === "mouse") return;
    // Touch and pen: hold still to pick the element up, so a swipe still scrolls the page.
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    cancelHold();
    hold.current = {
      pointerId,
      x: event.clientX,
      y: event.clientY,
      id,
      timer: window.setTimeout(() => {
        hold.current = null;
        navigator.vibrate?.(10);
        startDrag(id, pointerId, target);
      }, HOLD_MS),
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const pending = hold.current;
    if (pending && pending.pointerId === event.pointerId && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > HOLD_SLOP) cancelHold();
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.preventDefault();
    setDraft((list) => {
      const base = list ?? order;
      const from = base.findIndex((element) => element.id === current.id);
      const to = targetIndex(event.clientY, current.id, base);
      return from === to || from < 0 ? base : moveElement(base, from, to);
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>, commit: boolean) => {
    if (hold.current?.pointerId === event.pointerId) cancelHold();
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDraggingId(null);
    const next = draft;
    setDraft(null);
    if (commit && next && next.map((e) => e.id).join("\n") !== shown.map((e) => e.id).join("\n")) persist(next);
  };

  // While an element is held on a touch screen the page must not scroll under it.
  useEffect(() => {
    if (!draggingId) return;
    const stop = (event: TouchEvent) => event.preventDefault();
    document.addEventListener("touchmove", stop, { passive: false });
    return () => document.removeEventListener("touchmove", stop);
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
              onPointerUp={(event) => endDrag(event, true)}
              onPointerCancel={(event) => endDrag(event, false)}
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

function GripIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
      {[3, 8, 13].flatMap((y) => [5, 11].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />))}
    </svg>
  );
}
