import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Icon } from "../design-system/bungalow-79d923";
import { useI18n } from "../i18n/i18n";
import { useCustomize } from "./CustomizeContext";
import { componentName, missingProps, useViewComponents, withDefaultProps, type ViewComponent, type ViewComponentProps } from "./components";
import { SkeletonRows } from "../shell/Skeleton";
import { ElementSettingsButton, ElementSettingsSheet } from "./ElementSheets";
import {
  addElement,
  isDefaultLayout,
  LAYOUT_SCOPES,
  mergeLayout,
  moveElement,
  parseLayout,
  removeElement,
  setElementHidden,
  toLayout,
  updateElement,
  type ViewLayout,
  type LayoutScope,
  type PlacedElement,
} from "./layout";
import { useSaveViewLayout, useViewLayout } from "./viewLayouts";

/**
 * One of a view's own elements: its id (stable: layouts store it), its name and what it draws:
 * the page's own `node`, or a `component` (`<app>.<id>`, customize/components.ts) with its settings.
 */
export interface ViewElement {
  id: string;
  title: string;
  node?: ReactNode;
  component?: string;
  props?: Record<string, unknown>;
}

/**
 * Where a view keeps its layout when it isn't the shared `view_layouts` overrides: a custom view's
 * own row. Every change is saved whole; there are no scopes and no reset.
 */
export interface ViewLayoutStore {
  layout: unknown;
  save: (layout: ViewLayout) => void;
  /** Whether the user may change it. */
  editable?: boolean;
}

export interface CustomizableViewProps {
  /** The view's id, stable across releases: `home`, `entity:creator`, `<app>.<view>`. */
  view: string;
  /** Its name, for the edit bar and the AI tools. */
  title: string;
  /** Its elements, in their default order. */
  elements: ViewElement[];
  className?: string;
  /** Keep the layout here instead of in the overrides (a custom view's own row). */
  store?: ViewLayoutStore;
  /** Shown when the view has no element to show (a new custom view). */
  empty?: ReactNode;
  /** Offer the phones' "Customize this page" button under it when it's the page's first view (default true). */
  entry?: boolean;
  /** Whether "Add element" can add components here (default: when it offers the entry button). */
  addable?: boolean;
  /** Small frames with the handle beside each element and no name (menus, buttons). */
  compact?: boolean;
  /** `x` for a row of elements (header buttons, a tab bar): dragged sideways, moved with ←/→. */
  axis?: "x" | "y";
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
export function CustomizableView({ view, title, elements, className, store, empty, axis = "y", entry = true, addable = entry, compact = false }: CustomizableViewProps) {
  const along = (event: { clientX: number; clientY: number }) => (axis === "x" ? event.clientX : event.clientY);
  const { t, locale } = useI18n();
  const customize = useCustomize();
  const canEdit = !store || store.editable !== false;
  const editing = !!customize?.editing && canEdit;
  const scope: LayoutScope = customize?.scope ?? "user";
  const overrides = useViewLayout(view, { enabled: !store });
  const storeLayout = useMemo(() => (store ? parseLayout(store.layout) : null), [store]);
  const state = store ? { ...overrides, layout: storeLayout, stored: {} as typeof overrides.stored } : overrides;
  const components = useViewComponents();
  const componentById = useMemo(() => new Map(components.map((component) => [component.id, component])), [components]);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  // Leaving customize mode closes an element's settings.
  useEffect(() => {
    if (!editing) setSettingsFor(null);
  }, [editing]);
  const save = useSaveViewLayout(view);
  const defaults = useMemo(() => elements.map((element) => element.id), [elements]);
  const defaultsKey = defaults.join("\n");

  // While customizing a scope, it starts from what that scope (or a less specific one) stores.
  const editingLayout = useMemo(() => {
    if (store) return storeLayout;
    for (const s of LAYOUT_SCOPES.slice(LAYOUT_SCOPES.indexOf(scope))) {
      const layout = parseLayout(state.stored[s]);
      if (layout) return layout;
    }
    return null;
  }, [scope, state.stored, store, storeLayout]);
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
      if (store) {
        store.save(toLayout(next));
        return;
      }
      const scopeId = scopeIdOf(scope);
      if (!scopeId) return;
      // A scope that would just repeat the defaults stores nothing, unless a less specific scope differs.
      const fallback = LAYOUT_SCOPES.slice(LAYOUT_SCOPES.indexOf(scope) + 1).some((s) => parseLayout(state.stored[s]));
      const layout = isDefaultLayout(defaults, next) && !fallback ? null : toLayout(next);
      save.mutate({ scope, scopeId, layout });
    },
    [defaults, save, scope, scopeIdOf, state.stored, store],
  );

  // Register with the page, so the Customize button shows and Reset reaches this view.
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveRef = useRef(save);
  saveRef.current = save;
  const orderRef = useRef<PlacedElement[]>([]);
  const persistLatest = useRef<(next: PlacedElement[]) => void>(() => {});
  orderRef.current = order;
  persistLatest.current = persist;
  const register = customize?.register;
  // Registered again when what is stored changes, so the edit bar's Reset follows it.
  const storedKey = JSON.stringify(state.stored);
  useEffect(() => {
    if (!register || !canEdit) return;
    return register({
      id: view,
      title,
      entry,
      customized: (s) => !store && !!parseLayout(stateRef.current.stored[s]),
      reset: (s) => {
        if (store) return;
        const scopeId = stateRef.current.scopeIds[s];
        if (scopeId) saveRef.current.mutate({ scope: s, scopeId, layout: null });
      },
      add: addable ? (component: ViewComponent) => {
        const next = addElement(orderRef.current, component.id);
        persistLatest.current(next);
        // A component with settings opens them at once.
        if (component.props.length) setSettingsFor(next[next.length - 1].id);
      } : undefined,
    });
  }, [register, view, title, storedKey, canEdit, !!store, entry, addable]);

  // Dragging: the dragged element's id and the pointer; the order follows the pointer live.
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; pointerId: number; startY: number } | null>(null);
  const hold = useRef<{ timer: number; pointerId: number; x: number; y: number; id: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const lastY = useRef(0);

  const targetIndex = (position: number, id: string, list: PlacedElement[]) => {
    const nodes = Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-customize-id]") ?? []);
    let index = 0;
    for (const node of nodes) {
      if (node.dataset.customizeId === id) continue;
      const rect = node.getBoundingClientRect();
      if (axis === "x" ? position > rect.left + rect.width / 2 : position > rect.top + rect.height / 2) index++;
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
      startDrag(id, event.pointerId, along(event));
      return;
    }
    if (event.pointerType === "mouse") return;
    // A view inside another view's element (a menu section's pages) picks up its own elements.
    event.stopPropagation();
    // Touch and pen: hold still to pick the element up, so a swipe still scrolls the page.
    const pointerId = event.pointerId;
    const startY = along(event);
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
      lastY.current = axis === "x" ? event.clientX : event.clientY;
      followRef.current(lastY.current);
    };
    const up = (event: PointerEvent) => endDragRef.current(event.pointerId, true);
    const cancel = (event: PointerEvent) => endDragRef.current(event.pointerId, false);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    const scroller = scrollParent(listRef.current);
    let frame = 0;
    const tick = () => {
      if (axis === "x") return;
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
  }, [draggingId, axis]);
  useEffect(() => () => cancelHold(), []);

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const back = axis === "x" ? "ArrowLeft" : "ArrowUp";
    const forward = axis === "x" ? "ArrowRight" : "ArrowDown";
    const delta = event.key === back ? -1 : event.key === forward ? 1 : 0;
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
  const settingsElement = settingsFor ? order.find((element) => element.id === settingsFor) : undefined;
  const settingsComponentId = settingsElement ? (byId.get(settingsElement.id)?.component ?? settingsElement.component) : undefined;
  const settingsComponent = settingsComponentId ? componentById.get(settingsComponentId) : undefined;
  const classes = ["customizable-view", editing ? "customizable-view--editing" : "", axis === "x" ? "customizable-view--x" : "", compact ? "customizable-view--compact" : "", className ?? ""].filter(Boolean).join(" ");
  // The first view that offers the entry button (the menu and header don't) gets it.
  const first = entry && customize?.entryView === view;

  return (
    <div className={classes} data-customize-view={view}>
      <div ref={listRef} className="customizable-view__elements">
        {order.map((element, index) => {
          const own = byId.get(element.id);
          const componentId = own ? own.component : element.component;
          const component = componentId ? componentById.get(componentId) : undefined;
          // An element the user added whose app is off (or not on this site) waits until it's back.
          if (!own && !component && !editing) return null;
          const props = withDefaultProps(component, element.props ?? own?.props);
          const name = element.title ?? own?.title ?? componentName(component, locale, t("customize.unavailable"));
          const missing = component ? missingProps(component, props) : [];
          const body = own?.node ?? (component ? (
            missing.length ? (
              editing ? <p className="customize-element__missing muted">{t("customize.needsSettings")}</p> : null
            ) : (
              <ComponentSlot component={component} props={props} viewId={view} elementId={element.id} title={name} source={element.source} />
            )
          ) : (
            <p className="customize-element__missing muted">{t("customize.unavailableHint")}</p>
          ));
          if (!editing) return element.hidden || body === null ? null : <div key={element.id} data-customize-id={element.id} className="customize-slot">{body}</div>;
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
                {component ? <ElementSettingsButton name={name} onClick={() => setSettingsFor(element.id)} /> : null}
                {!element.isDefault && !component ? (
                  <button
                    type="button"
                    className="customize-element__toggle"
                    aria-label={t("customize.removeNamed", { name })}
                    title={t("customize.removeNamed", { name })}
                    onClick={() => persist(removeElement(order, element.id))}
                  >
                    <Icon name="recycle-bin" />
                  </button>
                ) : (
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
                )}
              </header>
              <div className="customize-element__content" inert>
                {body}
              </div>
            </section>
          );
        })}
      </div>
      {!order.some((element) => !element.hidden) && !editing ? empty ?? null : null}
      {editing && !order.length ? <div className="customize-empty muted">{t("customize.emptyHint")}</div> : null}
      {settingsElement && settingsComponent ? (
        <ElementSettingsSheet
          component={settingsComponent}
          title={settingsElement.title}
          props={settingsElement.props ?? byId.get(settingsElement.id)?.props}
          onClose={() => setSettingsFor(null)}
          onRemove={settingsElement.isDefault ? undefined : () => {
            persist(removeElement(order, settingsElement.id));
            setSettingsFor(null);
          }}
          onSave={({ title: heading, props }) => {
            persist(updateElement(order, settingsElement.id, { title: heading, props }));
            setSettingsFor(null);
          }}
        />
      ) : null}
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

/** A placed component, kept apart so a component that throws doesn't take the page with it. */
function ComponentSlot({ component, ...props }: { component: ViewComponent } & ViewComponentProps) {
  const Drawn = component.Component;
  return (
    <ComponentBoundary name={component.id}>
      <Suspense fallback={<SkeletonRows />}>
        <Drawn {...props} />
      </Suspense>
    </ComponentBoundary>
  );
}

class ComponentBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(`[customize] component ${this.props.name} failed`, error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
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
