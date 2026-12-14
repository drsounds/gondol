import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useRouterState } from "@tanstack/react-router";
import { Icon } from "../design-system/bungalow-79d923";
import { useI18n } from "../i18n/i18n";
import { useCustomize } from "./CustomizeContext";
import { isDefaultLayout, mergeLayout, pageViewId, moveElement, parseLayout, setElementHidden, toLayout, type PlacedElement } from "./layout";
import { useSaveViewLayout, useViewLayout } from "./viewLayouts";

/**
 * Any page can be customized, also one whose app never wrapped its parts in <CustomizableView/>:
 * the parts of the page (the children of its first element with more than one child: the list
 * header, filters, the list, …) are reordered and hidden without touching the app's DOM, through
 * CSS `order` on a flex column, and saved like any view (`page:<feature path>`). Pages that use
 * <CustomizableView/> themselves are left to it. A part is known by its `data-customize-id`, else
 * by its tag and classes (and how many came before it with the same), so give a part that moves
 * around an id of its own.
 */

const ROOT = "#app-content";

interface Part {
  id: string;
  title: string;
  node: HTMLElement;
}

/** The element whose children are the page's parts: down through wrappers with a single child. */
function findPageRoot(content: Element): HTMLElement | null {
  let node: Element | null = content;
  for (let depth = 0; node && depth < 8; depth++) {
    const children: Element[] = Array.from(node.children).filter((child) => !(child instanceof HTMLTemplateElement));
    if (children.length > 1) return node as HTMLElement;
    node = children[0] ?? null;
  }
  return null;
}

function partTitle(node: HTMLElement): string {
  const label = node.getAttribute("data-customize-title") ?? node.getAttribute("aria-label");
  if (label) return label;
  const heading = node.querySelector("h1, h2, h3, .panel-title, legend");
  const text = heading?.textContent?.trim();
  if (text) return text.slice(0, 60);
  const own = (node.innerText || node.textContent || "").split("\n").map((line) => line.trim()).find(Boolean);
  return own ? own.slice(0, 40) : node.className.split(" ")[0] || node.tagName.toLowerCase();
}

function readParts(root: HTMLElement): Part[] {
  const seen = new Map<string, number>();
  const parts: Part[] = [];
  for (const child of Array.from(root.children)) {
    if (!(child instanceof HTMLElement) || child.dataset.customizeLayer !== undefined) continue;
    const own = child.dataset.customizeId;
    const base = own ?? [child.tagName.toLowerCase(), ...Array.from(child.classList).filter((c) => !c.startsWith("is-")).slice(0, 3)].join(".");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    parts.push({ id: (n ? `${base}~${n}` : base).slice(0, 120).replace(/[^\w.:~-]/g, "-"), title: partTitle(child), node: child });
  }
  return parts;
}

export function PageCustomizer() {
  const { t } = useI18n();
  const customize = useCustomize();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const view = pageViewId(pathname);
  const state = useViewLayout(view);
  const save = useSaveViewLayout(view);
  const [parts, setParts] = useState<Part[]>([]);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [own, setOwn] = useState(false);

  // Find the page's parts again whenever the content changes (navigation, data arriving).
  useEffect(() => {
    const content = document.querySelector(ROOT);
    if (!content) return;
    let frame = 0;
    const scan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const hasOwn = !!content.querySelector("[data-customize-view]");
        setOwn(hasOwn);
        const next = hasOwn ? null : findPageRoot(content);
        setRoot(next);
        setParts((prev) => {
          const list = next ? readParts(next) : [];
          return list.length === prev.length && list.every((p, i) => p.id === prev[i].id && p.node === prev[i].node) ? prev : list;
        });
      });
    };
    scan();
    const observer = new MutationObserver(scan);
    observer.observe(content, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pathname]);

  const defaults = useMemo(() => parts.map((p) => p.id), [parts]);
  const scope = customize?.scope ?? "user";
  const layout = useMemo(() => {
    if (customize?.editing) {
      for (const s of ["user", "workspace", "site"] as const) {
        if (["user", "workspace", "site"].indexOf(s) < ["user", "workspace", "site"].indexOf(scope)) continue;
        const parsed = parseLayout(state.stored[s]);
        if (parsed) return parsed;
      }
      return null;
    }
    return state.layout;
  }, [customize?.editing, scope, state.layout, state.stored]);
  const placed = useMemo(() => mergeLayout(defaults, layout), [defaults, layout]);
  const [draft, setDraft] = useState<PlacedElement[] | null>(null);
  const order = draft ?? placed;
  const editing = !!customize?.editing && parts.length > 1 && !own;

  // Apply the order and what's hidden to the page's own elements.
  useLayoutEffect(() => {
    if (!root || own) return;
    const customized = !!layout || editing;
    const byId = new Map(parts.map((p) => [p.id, p.node]));
    if (customized) {
      root.style.display = "flex";
      root.style.flexDirection = "column";
    }
    order.forEach((element, index) => {
      const node = byId.get(element.id);
      if (!node) return;
      node.style.order = customized ? String(index) : "";
      node.style.display = element.hidden && !editing ? "none" : "";
      node.classList.toggle("customize-part", editing);
      node.classList.toggle("customize-part--hidden", editing && !!element.hidden);
    });
    return () => {
      root.style.display = "";
      root.style.flexDirection = "";
      for (const part of parts) {
        part.node.style.order = "";
        part.node.style.display = "";
        part.node.classList.remove("customize-part", "customize-part--hidden");
      }
    };
  }, [root, parts, order, layout, editing, own]);

  const persist = useCallback(
    (next: PlacedElement[]) => {
      const scopeId = state.scopeIds[scope];
      if (!scopeId) return;
      save.mutate({ scope, scopeId, layout: isDefaultLayout(defaults, next) ? null : toLayout(next) });
    },
    [defaults, save, scope, state.scopeIds],
  );

  // Registered as the page's view, so Customize shows on every page that has parts.
  const register = customize?.register;
  const stateRef = useRef(state);
  stateRef.current = state;
  const saveRef = useRef(save);
  saveRef.current = save;
  const storedKey = JSON.stringify(state.stored);
  useEffect(() => {
    if (!register || own || parts.length < 2) return;
    return register({
      id: view,
      title: t("customize.thisPage"),
      customized: (s) => !!parseLayout(stateRef.current.stored[s]),
      reset: (s) => {
        const scopeId = stateRef.current.scopeIds[s];
        if (scopeId) saveRef.current.mutate({ scope: s, scopeId, layout: null });
      },
    });
  }, [register, view, own, parts.length, storedKey, t]);

  // Dragging a part by its handle in the overlay; the page follows live through `order`.
  const drag = useRef<{ id: string; pointerId: number } | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onHandleDown = (event: ReactPointerEvent, id: string) => {
    event.preventDefault();
    drag.current = { id, pointerId: event.pointerId };
    setDraft(order);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== drag.current?.pointerId) return;
      e.preventDefault();
      setDraft((list) => {
        const base = list ?? order;
        const from = base.findIndex((el) => el.id === id);
        const byId = new Map(parts.map((p) => [p.id, p.node]));
        let to = 0;
        for (const el of base) {
          if (el.id === id) continue;
          const rect = byId.get(el.id)?.getBoundingClientRect();
          if (rect && e.clientY > rect.top + rect.height / 2) to++;
        }
        return from < 0 || from === to ? base : moveElement(base, from, to);
      });
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== drag.current?.pointerId) return;
      drag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const next = draftRef.current;
      setDraft(null);
      if (e.type === "pointerup" && next) persist(next);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // The overlay follows the parts' boxes while customizing.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!editing) return;
    let frame = 0;
    const loop = () => {
      setTick((n) => (n + 1) % 1_000_000);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  if (!editing) return null;
  const byId = new Map(parts.map((p) => [p.id, p]));
  return createPortal(
    <div className="customize-layer" data-customize-layer="">
      {order.map((element, index) => {
        const part = byId.get(element.id);
        if (!part) return null;
        const rect = part.node.getBoundingClientRect();
        if (!rect.width && !rect.height) return null;
        const name = part.title;
        return (
          <div
            key={element.id}
            className={["customize-part-frame", element.hidden ? "is-hidden" : "", drag.current?.id === element.id ? "is-dragging" : ""].filter(Boolean).join(" ")}
            style={{ top: rect.top, left: rect.left, width: rect.width, height: Math.max(rect.height, 32) }}
          >
            <div className="customize-part-frame__bar">
              <button
                type="button"
                className="customize-element__handle"
                aria-label={t("customize.move", { name })}
                title={t("customize.moveHint")}
                onPointerDown={(event) => onHandleDown(event, element.id)}
                onKeyDown={(event) => {
                  const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                  if (!delta) return;
                  event.preventDefault();
                  const to = index + delta;
                  if (to >= 0 && to < order.length) persist(moveElement(order, index, to));
                }}
              >
                ⠿
              </button>
              <span className="customize-part-frame__name">{name}</span>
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
            </div>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
