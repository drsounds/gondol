import { Children, Fragment, isValidElement, useMemo, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { CustomizableView, type CustomizableViewProps, type ViewElement } from "./CustomizableView";

/**
 * Makes a row or list of the host's own nodes customizable (the header's buttons, the main menu's
 * items): every child with a `key` is an element, named by its `data-customize-title`, else its
 * `aria-label`, else its key. Fragments are looked into; children without a key stay where they
 * are, before the customizable ones. Give each child a stable key: layouts store it.
 */
export function CustomizableChildren({
  children,
  ...view
}: Omit<CustomizableViewProps, "elements"> & { children: ReactNode }) {
  const { fixed, elements } = useMemo(() => split(children), [children]);
  return (
    <>
      {fixed}
      <CustomizableView entry={false} compact {...view} elements={elements} />
    </>
  );
}

function flatten(children: ReactNode, out: ReactElement[] = [], loose: ReactNode[] = []) {
  Children.forEach(children, (child) => {
    if (isValidElement(child) && child.type === Fragment) {
      flatten((child.props as { children?: ReactNode }).children, out, loose);
    } else if (isValidElement(child) && child.key != null) {
      out.push(child);
    } else if (child != null && child !== false && child !== true) {
      loose.push(child);
    }
  });
  return { out, loose };
}

function split(children: ReactNode): { fixed: ReactNode[]; elements: ViewElement[] } {
  const { out, loose } = flatten(children);
  const elements = out.map((child) => {
    const props = child.props as Record<string, unknown>;
    const id = String(child.key).replace(/^\.\$/, "");
    const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);
    const title = text(props["data-customize-title"]) ?? text(props.label) ?? text(props["aria-label"]) ?? id;
    return { id, title, node: child };
  });
  return { fixed: loose, elements };
}

const NARROW = "(max-width: 40rem)";

/** Whether the screen is phone-sized (below 40rem), following resizes. */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => (typeof window !== "undefined" && !!window.matchMedia ? window.matchMedia(NARROW).matches : false),
    () => false,
  );
}
