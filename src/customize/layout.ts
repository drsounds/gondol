/**
 * Customizable views (docs/guide/customize.md): a view is an ordered list of elements, each a part of
 * the page the app draws (its own id) or, later, a component the user added. What a user, a
 * workspace or a site changes is stored as a layout, versioned JSON in `view_layouts.layout`, that
 * records only the order, what is hidden and what was added; the app's own defaults are never
 * stored, so deleting the layout resets the view. Everything here is pure, so it is tested and
 * shared with the server (the MCP tools validate layouts the same way).
 */

/** The layout JSON's current version; older ones are migrated forward by parseLayout. */
export const LAYOUT_VERSION = 1;

/** One element of a stored layout. */
export interface LayoutElement {
  /** A default element's id (the app's), or a generated one for an element the user added. */
  id: string;
  /** For an added element: the component it draws (`<app>.<component>`). Absent for the app's own elements. */
  component?: string;
  /** Left out of the view, shown dimmed only while customizing. */
  hidden?: boolean;
  /** A heading of the user's own instead of the element's. */
  title?: string;
  /** The component's settings. */
  props?: Record<string, unknown>;
  /** Where an added element's data comes from (a query, an entity, items); see the design. */
  source?: Record<string, unknown>;
}

/** A stored layout. */
export interface ViewLayout {
  version: typeof LAYOUT_VERSION;
  elements: LayoutElement[];
}

/** An element as the view shows it: the stored element plus whether the app declares it. */
export interface PlacedElement extends LayoutElement {
  /** One of the view's own (default) elements, which can be hidden but not removed. */
  isDefault: boolean;
}

const ID = /^[A-Za-z0-9][\w.:-]{0,127}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseElement(raw: unknown): LayoutElement | null {
  if (typeof raw === "string") return ID.test(raw) ? { id: raw } : null;
  if (!isRecord(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) return null;
  const element: LayoutElement = { id: raw.id };
  if (typeof raw.component === "string" && raw.component) element.component = raw.component;
  if (raw.hidden === true) element.hidden = true;
  if (typeof raw.title === "string" && raw.title.trim()) element.title = raw.title;
  if (isRecord(raw.props)) element.props = raw.props;
  if (isRecord(raw.source)) element.source = raw.source;
  return element;
}

/**
 * A stored layout as the current version, or null when it isn't one (then the view shows its
 * defaults). Elements that can't be read are dropped and repeated ids keep their first place; a
 * layout without a version, or a bare list of ids, is read as version 1.
 */
export function parseLayout(json: unknown): ViewLayout | null {
  let list: unknown;
  if (Array.isArray(json)) list = json;
  else if (isRecord(json)) {
    const version = json.version ?? 1;
    if (typeof version !== "number" || version < 1 || version > LAYOUT_VERSION) return null;
    list = json.elements;
  }
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const elements: LayoutElement[] = [];
  for (const raw of list) {
    const element = parseElement(raw);
    if (!element || seen.has(element.id)) continue;
    seen.add(element.id);
    elements.push(element);
  }
  return { version: LAYOUT_VERSION, elements };
}

/**
 * The view's elements in the order to show them: the layout's, with the view's default elements it
 * doesn't mention (one the app added after the user customized) put back after the default element
 * before them, or first. Elements the layout names that the view no longer has are dropped, unless
 * they are components the user added.
 */
export function mergeLayout(defaults: readonly string[], layout: ViewLayout | null | undefined): PlacedElement[] {
  const defaultSet = new Set(defaults);
  if (!layout) return defaults.map((id) => ({ id, isDefault: true }));
  const placed: PlacedElement[] = layout.elements
    .filter((element) => defaultSet.has(element.id) || !!element.component)
    .map((element) => {
      const isDefault = defaultSet.has(element.id);
      // The app's own elements are drawn by the app: a stray component name can't replace one.
      const { component, ...rest } = element;
      return isDefault ? { ...rest, isDefault } : { ...rest, component, isDefault };
    });
  defaults.forEach((id, index) => {
    if (placed.some((element) => element.id === id)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before--) {
      const found = placed.findIndex((element) => element.id === defaults[before]);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    placed.splice(at, 0, { id, isDefault: true });
  });
  return placed;
}

/** The elements with the one at `from` moved to `to` (indexes in the list as it is). */
export function moveElement<T>(elements: readonly T[], from: number, to: number): T[] {
  const next = [...elements];
  if (from < 0 || from >= next.length) return next;
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved);
  return next;
}

/** The elements with one hidden or shown again. */
export function setElementHidden(elements: readonly PlacedElement[], id: string, hidden: boolean): PlacedElement[] {
  return elements.map((element) => {
    if (element.id !== id) return element;
    const { hidden: _drop, ...rest } = element;
    return hidden ? { ...rest, hidden: true } : rest;
  });
}

/** Whether the elements are just the view's defaults, in order and all shown: nothing to store. */
export function isDefaultLayout(defaults: readonly string[], elements: readonly PlacedElement[]): boolean {
  return (
    elements.length === defaults.length &&
    elements.every((element, index) => element.isDefault && element.id === defaults[index] && !element.hidden && !element.title && !element.props)
  );
}

/** The layout to store for the elements as they stand. */
export function toLayout(elements: readonly PlacedElement[]): ViewLayout {
  return {
    version: LAYOUT_VERSION,
    elements: elements.map(({ isDefault: _isDefault, ...element }) => element),
  };
}

/** Where a view's layout is stored, most specific first; the first one with a layout wins. */
export const LAYOUT_SCOPES = ["user", "workspace", "site"] as const;
export type LayoutScope = (typeof LAYOUT_SCOPES)[number];

/** The layout in effect and where it comes from (`default`: none is stored). */
export function resolveLayout(
  stored: Partial<Record<LayoutScope, unknown>>,
): { layout: ViewLayout | null; scope: LayoutScope | "default" } {
  for (const scope of LAYOUT_SCOPES) {
    const layout = parseLayout(stored[scope]);
    if (layout) return { layout, scope };
  }
  return { layout: null, scope: "default" };
}

/**
 * A new element's id: the component's own id (after its app) with a number, unique in the view,
 * e.g. `playlist`, `playlist-2`.
 */
export function newElementId(component: string, elements: readonly { id: string }[]): string {
  const base = (component.split(".").pop() || "element").replace(/[^\w-]/g, "-").slice(0, 100) || "element";
  const taken = new Set(elements.map((element) => element.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The elements with a component added at `at` (default: last). */
export function addElement(
  elements: readonly PlacedElement[],
  component: string,
  { at, props, title, id }: { at?: number; props?: Record<string, unknown>; title?: string; id?: string } = {},
): PlacedElement[] {
  const element: PlacedElement = { id: id && ID.test(id) && !elements.some((e) => e.id === id) ? id : newElementId(component, elements), component, isDefault: false };
  if (props && Object.keys(props).length) element.props = props;
  if (title?.trim()) element.title = title.trim();
  const next = [...elements];
  next.splice(at === undefined ? next.length : Math.max(0, Math.min(at, next.length)), 0, element);
  return next;
}

/** The elements without an added one; the view's own elements can only be hidden. */
export function removeElement(elements: readonly PlacedElement[], id: string): PlacedElement[] {
  return elements.filter((element) => element.id !== id || element.isDefault);
}

/** The elements with one's heading and settings changed (empty ones are dropped). */
export function updateElement(
  elements: readonly PlacedElement[],
  id: string,
  { title, props }: { title?: string | null; props?: Record<string, unknown> | null },
): PlacedElement[] {
  return elements.map((element) => {
    if (element.id !== id) return element;
    const next: PlacedElement = { ...element };
    if (title !== undefined) {
      if (title && title.trim()) next.title = title.trim();
      else delete next.title;
    }
    if (props !== undefined) {
      const kept = props ? Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined && v !== null && v !== "")) : {};
      if (Object.keys(kept).length) next.props = kept;
      else delete next.props;
    }
    return next;
  });
}

/** `items` in the order `layout` gives them, without the hidden ones; items it doesn't name keep their place. */
export function applyLayoutOrder<T>(items: readonly T[], idOf: (item: T) => string, layout: ViewLayout | null | undefined): T[] {
  if (!layout) return [...items];
  const byId = new Map(items.map((item) => [idOf(item), item]));
  return mergeLayout(items.map(idOf), layout)
    .filter((element) => element.isDefault && !element.hidden)
    .flatMap((element) => {
      const item = byId.get(element.id);
      return item ? [item] : [];
    });
}

/** The page's view id: its first path segment, and `/*` below it (/ideas, /ideas/*). */
export function pageViewId(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (!segments.length) return "page:/";
  return `page:/${segments[0]}${segments.length > 1 ? "/*" : ""}`;
}
