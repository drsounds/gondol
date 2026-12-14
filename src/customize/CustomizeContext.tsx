import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Button, Icon, Select } from "../design-system/bungalow-79d923";
import { useRegisterActions } from "../apps/actions";
import type { AppAction } from "../apps/types";
import { useI18n } from "../i18n/i18n";
import { useSite } from "../sites/sites";
import type { LayoutScope } from "./layout";
import type { ViewComponent } from "./components";
import { AddElementSheet } from "./ElementSheets";

/**
 * The page's customize mode: views on screen register here (<CustomizableView/>), the Customize
 * button and palette action show while one is, and every view on the page enters edit mode at once.
 * AppShell provides it; the edit bar at the bottom (Done, Reset, where to save) lives here too.
 */

interface RegisteredView {
  id: string;
  title: string;
  reset: (scope: LayoutScope) => void;
  /** Whether the scope stores a layout for it (Reset is offered then). */
  customized: (scope: LayoutScope) => boolean;
  /** Adds a component at the end of the view (customize/components.ts). */
  add?: (component: ViewComponent) => void;
  /** False for views that aren't the page's own (the menu, the header): no phone entry button. */
  entry?: boolean;
}

interface CustomizeValue {
  editing: boolean;
  setEditing: (editing: boolean) => void;
  /** Where edits are saved: the user's own layout, or the site's default for everyone (its owner). */
  scope: LayoutScope;
  setScope: (scope: LayoutScope) => void;
  /** The ids of the views on screen, first registered first. */
  views: string[];
  /** The page's first own view, which draws the phones' "Customize this page" button. */
  entryView: string | null;
  register: (view: RegisteredView) => () => void;
}

const CustomizeContext = createContext<CustomizeValue | null>(null);

export function useCustomize(): CustomizeValue | null {
  return useContext(CustomizeContext);
}

export function CustomizeProvider({ children }: { children: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState<LayoutScope>("user");
  const [registered, setRegistered] = useState<RegisteredView[]>([]);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Leaving the page ends customizing; nothing is left half-saved since every change is saved at once.
  useEffect(() => setEditing(false), [pathname]);

  const register = useCallback((view: RegisteredView) => {
    setRegistered((list) => [...list.filter((v) => v.id !== view.id), view]);
    return () => setRegistered((list) => list.filter((v) => v !== view));
  }, []);
  useEffect(() => {
    if (!registered.length) setEditing(false);
  }, [registered.length]);

  // Desktop: holding AltGr (right Alt) customizes the page for as long as it is held.
  const available = registered.length > 0;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useEffect(() => {
    if (!available) return;
    let held = false;
    const isAltGr = (event: KeyboardEvent) => event.code === "AltRight" || event.key === "AltGraph";
    const down = (event: KeyboardEvent) => {
      if (!isAltGr(event) || event.repeat || held || editingRef.current) return;
      // AltGr types characters in fields (@, {, …): leave it alone there.
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
      held = true;
      setEditing(true);
    };
    const release = () => {
      if (!held) return;
      held = false;
      setEditing(false);
    };
    const up = (event: KeyboardEvent) => {
      if (isAltGr(event)) release();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
    };
  }, [available]);

  const value = useMemo<CustomizeValue>(
    () => ({
      editing,
      setEditing,
      scope,
      setScope,
      views: registered.map((v) => v.id),
      entryView: registered.find((v) => v.entry !== false)?.id ?? null,
      register,
    }),
    [editing, scope, registered, register],
  );
  return (
    <CustomizeContext.Provider value={value}>
      {children}
      <CustomizeActions available={registered.length > 0} editing={editing} setEditing={setEditing} />
      {editing ? <CustomizeBar views={registered} scope={scope} setScope={setScope} onDone={() => setEditing(false)} /> : null}
    </CustomizeContext.Provider>
  );
}

function CustomizeActions({ available, editing, setEditing }: { available: boolean; editing: boolean; setEditing: (v: boolean) => void }) {
  const { t } = useI18n();
  const actions = useMemo<AppAction[]>(
    () =>
      available
        ? [
            {
              id: "customize.page",
              title: editing ? t("customize.done") : t("customize.page"),
              category: t("customize.category"),
              iconName: "grid",
              keywords: ["customize", "layout", "reorder", "anpassa"],
              // Shown in the shortcuts help; held, not pressed, so the provider handles it.
              shortcut: "AltGr",
              local: true,
              aspects: ["organize"],
              perform: () => setEditing(!editing),
            },
          ]
        : [],
    [available, editing, setEditing, t],
  );
  useRegisterActions(actions);
  return null;
}

/** The header's Customize button; nothing while no view on the page can be customized. */
export function CustomizeButton() {
  const { t } = useI18n();
  const customize = useCustomize();
  if (!customize?.views.length) return null;
  return (
    <button
      type="button"
      className={customize.editing ? "chrome-nav-btn customize-button is-active" : "chrome-nav-btn customize-button"}
      aria-label={t("customize.page")}
      title={t("customize.page")}
      aria-pressed={customize.editing}
      data-tour="customize"
      onClick={() => customize.setEditing(!customize.editing)}
    >
      <Icon name="grid" />
    </button>
  );
}

function CustomizeBar({
  views,
  scope,
  setScope,
  onDone,
}: {
  views: RegisteredView[];
  scope: LayoutScope;
  setScope: (scope: LayoutScope) => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { site } = useSite();
  const canSaveForSite = !!site?.is_owner;
  // Someone who isn't the site's owner (any more) always edits their own layout.
  useEffect(() => {
    if (scope === "site" && !canSaveForSite) setScope("user");
  }, [scope, canSaveForSite, setScope]);
  const customized = views.some((view) => view.customized(scope));
  const [adding, setAdding] = useState(false);
  const targets = views.filter((view) => view.add);
  const reset = () => {
    if (!window.confirm(scope === "site" ? t("customize.resetSiteConfirm") : t("customize.resetConfirm"))) return;
    for (const view of views) view.reset(scope);
  };
  return (
    <>
    <div className="customize-bar" role="toolbar" aria-label={t("customize.page")}>
      <span className="customize-bar__title">
        <Icon name="grid" /> {t("customize.editing")}
      </span>
      {canSaveForSite ? (
        <Select aria-label={t("customize.saveFor")} value={scope} onChange={(event) => setScope(event.target.value as LayoutScope)}>
          <option value="user">{t("customize.scope.user")}</option>
          <option value="site">{t("customize.scope.site", { name: site?.name ?? "" })}</option>
        </Select>
      ) : null}
      <span className="customize-bar__spacer" />
      {targets.length ? (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-tour="customize-add">
          <Icon name="plus" /> {t("customize.add")}
        </Button>
      ) : null}
      <Button size="sm" variant="outline" onClick={reset} disabled={!customized}>
        {t("customize.reset")}
      </Button>
      <Button size="sm" tone="primary" onClick={onDone}>
        {t("customize.done")}
      </Button>
    </div>
      {adding ? (
        <AddElementSheet
          targets={targets.map((view) => ({ id: view.id, title: view.title }))}
          onClose={() => setAdding(false)}
          onAdd={(viewId, component) => {
            targets.find((view) => view.id === viewId)?.add?.(component);
            setAdding(false);
          }}
        />
      ) : null}
    </>
  );
}
