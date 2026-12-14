import { useMemo, type ComponentType } from "react";
import { answer, defineHook, useResolutions, type Resolution } from "../apps/contributions";
import { getLocalizedText } from "../apps/types";
import type { ManifestComponent, ManifestComponentProp, ManifestView } from "../apps/manifest";
import type { LayoutElement } from "./layout";

/**
 * View components (docs/guide/customize.md): parts of a page that users can place in customizable
 * views with "Add element" and that apps declare in their manifest's `components` (code in
 * defineApp's `components`). A component draws itself from its settings (`props`, as the manifest's
 * `props` describe them), so the same component can sit on Home, an entity's page or a custom view.
 * Apps also declare whole `views` made of components, which users customize like any view and
 * start their own custom views from.
 */

/** What a placed component gets. */
export interface ViewComponentProps {
  /** Its settings, with the manifest's defaults filled in. */
  props: Record<string, unknown>;
  /** The view it is placed in and its element id there. */
  viewId: string;
  elementId: string;
  /** Its heading: the user's own, or the component's name. */
  title: string;
  /** Where its data comes from, once rebound (phase 3 of the design). */
  source?: Record<string, unknown>;
}

export type ViewComponentProp = ManifestComponentProp;

/** A component as views place it. */
export interface ViewComponent {
  /** `<app>.<id>`: what layouts store in `component`. */
  id: string;
  appId: string;
  name: ManifestComponent["name"];
  description?: ManifestComponent["description"];
  iconName?: string;
  views?: string[];
  props: ViewComponentProp[];
  order?: number;
  Component: ComponentType<ViewComponentProps>;
}

/** A view declared in a manifest: `<app>.<id>`, with its elements' components as `<app>.<id>`. */
export interface DeclaredView {
  id: string;
  appId: string;
  name: ManifestView["name"];
  description?: ManifestView["description"];
  iconName?: string;
  elements: (LayoutElement & { component: string; titleText?: ManifestView["elements"][number]["title"] })[];
}

export const viewComponentsHook = defineHook<ViewComponent>("gondol.viewComponents");
export const declaredViewsHook = defineHook<DeclaredView>("gondol.declaredViews");

/** `id` of `appId` as layouts name it: `<app>.<id>`, unless it already names an app. */
export function qualifiedComponentId(appId: string, id: string): string {
  return id.includes(".") ? id : `${appId}.${id}`;
}

/**
 * Answers to the hooks for a manifest's `components` and `views`; defineApp calls it. Every
 * declared component needs its code, and code needs a declaration.
 */
export function viewComponentResolutions(
  appId: string,
  defaultFeatureId: string,
  components: readonly ManifestComponent[] | undefined,
  views: readonly ManifestView[] | undefined,
  code: Partial<Record<string, ComponentType<ViewComponentProps>>> = {},
): Resolution[] {
  const declared = new Set((components ?? []).map((component) => component.id));
  for (const id of Object.keys(code)) {
    if (!declared.has(id)) throw new Error(`app "${appId}": code for component "${id}", which its manifest's components doesn't declare`);
  }
  const resolutions: Resolution[] = [];
  for (const component of components ?? []) {
    const Component = code[component.id];
    if (!Component) throw new Error(`app "${appId}": component "${component.id}" has no code in defineApp's components`);
    resolutions.push(
      answer(
        viewComponentsHook,
        {
          id: `${appId}.${component.id}`,
          appId,
          name: component.name,
          description: component.description,
          iconName: component.iconName,
          views: component.views,
          props: component.props ?? [],
          order: component.order,
          Component,
        },
        { featureId: component.feature ?? defaultFeatureId },
      ),
    );
  }
  for (const view of views ?? []) {
    resolutions.push(
      answer(
        declaredViewsHook,
        {
          id: `${appId}.${view.id}`,
          appId,
          name: view.name,
          description: view.description,
          iconName: view.iconName,
          elements: view.elements.map((element) => ({
            id: element.id,
            component: qualifiedComponentId(appId, element.component),
            ...(element.props ? { props: element.props } : {}),
            ...(element.title ? { titleText: element.title } : {}),
          })),
        },
        { featureId: view.feature ?? defaultFeatureId },
      ),
    );
  }
  return resolutions;
}

/** Whether `component` may be placed in `viewId` (its `views`: ids, or prefixes ending in `*`). */
export function placeableIn(component: Pick<ViewComponent, "views">, viewId: string): boolean {
  if (!component.views?.length) return true;
  return component.views.some((pattern) => (pattern.endsWith("*") ? viewId.startsWith(pattern.slice(0, -1)) : pattern === viewId));
}

/** A component's settings with its defaults filled in. */
export function withDefaultProps(component: Pick<ViewComponent, "props"> | undefined, props: Record<string, unknown> | undefined): Record<string, unknown> {
  const filled: Record<string, unknown> = {};
  for (const prop of component?.props ?? []) if (prop.default !== undefined) filled[prop.key] = prop.default;
  return { ...filled, ...(props ?? {}) };
}

/** The settings a component still needs before it can draw (required ones that are empty). */
export function missingProps(component: Pick<ViewComponent, "props"> | undefined, props: Record<string, unknown>): ViewComponentProp[] {
  return (component?.props ?? []).filter((prop) => {
    if (!prop.required) return false;
    const value = props[prop.key];
    return value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);
  });
}

/** A component's or view's name in `locale`. */
export function componentName(component: Pick<ViewComponent, "name"> | undefined, locale: string, fallback = ""): string {
  return component ? getLocalizedText(component.name, locale) : fallback;
}

const byOrder = <T extends { order?: number }>(list: T[]) =>
  [...list].sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

/** The components of apps that are on and offered by the site, in picker order; with `viewId`, only those placeable there. */
export function useViewComponents(viewId?: string): ViewComponent[] {
  const answers = useResolutions(viewComponentsHook);
  return useMemo(() => {
    const seen = new Set<string>();
    const list: ViewComponent[] = [];
    for (const { value } of answers) {
      if (seen.has(value.id) || (viewId && !placeableIn(value, viewId))) continue;
      seen.add(value.id);
      list.push(value);
    }
    return byOrder(list);
  }, [answers, viewId]);
}

/** The views apps declare, of apps that are on and offered by the site. */
export function useDeclaredViews(): DeclaredView[] {
  const answers = useResolutions(declaredViewsHook);
  return useMemo(() => answers.map((a) => a.value), [answers]);
}
