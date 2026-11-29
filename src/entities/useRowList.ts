import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NO_ROW_SELECTION, rowListFor, type RowList, type RowListHandlers, type RowSelection } from "./rowList";

const noSubscribe = () => () => {};
const noSelection = () => NO_ROW_SELECTION;

/**
 * Gives a list (its `ref` goes on the `<ol>`/`<ul>`/`<tbody>`) handlers of its own on top of the
 * behaviour every list shares (rowList.ts): what Enter, a double-click or a tap does, cutting,
 * pasting, moving, deleting several rows, … and returns the selection, which rows carry by their
 * `data-row-key`.
 */
export function useRowList(handlers: RowListHandlers): { ref: (element: HTMLElement | null) => void; list: RowList | null; selection: RowSelection } {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [list, setList] = useState<RowList | null>(null);
  useEffect(() => {
    if (!element) {
      setList(null);
      return;
    }
    // Whatever its markup, the element is a list now (rowList.ts finds lists by `data-row-list`).
    if (!element.hasAttribute("data-row-list")) element.setAttribute("data-row-list", "");
    const next = rowListFor(element);
    // Always the handlers of the latest render; the ones this render leaves out fall back to defaults.
    next.handlers = new Proxy({} as RowListHandlers, { get: (_, key) => latest.current[key as keyof RowListHandlers] });
    setList(next);
    return () => {
      next.handlers = {};
    };
  }, [element]);
  const selection = useSyncExternalStore(list?.subscribe ?? noSubscribe, list?.getSelection ?? noSelection, noSelection);
  return { ref: setElement, list, selection };
}
