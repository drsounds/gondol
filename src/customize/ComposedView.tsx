import { useMemo, type ReactNode } from "react";
import { getLocalizedText } from "../apps/types";
import { useI18n } from "../i18n/i18n";
import { CustomizableView, type ViewElement, type ViewLayoutStore } from "./CustomizableView";
import { componentName, useDeclaredViews, useViewComponents, type DeclaredView } from "./components";
import type { LayoutElement } from "./layout";

/**
 * A view made only of components (customize/components.ts): a view an app declares in its manifest's
 * `views`, or a user's own custom view, whose layout lives in its row (`store`). It is customized like
 * any view: elements are reordered, hidden, added and set up in place.
 */
export function ComposedView({
  view,
  title,
  elements = [],
  store,
  empty,
  className,
}: {
  view: string;
  title: string;
  /** Its default elements (a declared view's); a custom view has none, everything is in its layout. */
  elements?: (LayoutElement & { component: string; titleText?: DeclaredView["elements"][number]["titleText"] })[];
  store?: ViewLayoutStore;
  empty?: ReactNode;
  className?: string;
}) {
  const { locale } = useI18n();
  const components = useViewComponents();
  const own = useMemo<ViewElement[]>(
    () =>
      elements.map((element) => ({
        id: element.id,
        component: element.component,
        props: element.props,
        title: element.titleText
          ? getLocalizedText(element.titleText, locale)
          : componentName(components.find((c) => c.id === element.component), locale, element.id),
      })),
    [elements, components, locale],
  );
  return <CustomizableView view={view} title={title} elements={own} store={store} empty={empty} className={className} />;
}

/** A view an app declares (`<app>.<id>`), customizable and saved as overrides like any page; nothing while its app is off. */
export function DeclaredViewPage({ id, empty }: { id: string; empty?: ReactNode }) {
  const { locale } = useI18n();
  const declared = useDeclaredViews().find((view) => view.id === id);
  if (!declared) return null;
  return <ComposedView view={declared.id} title={getLocalizedText(declared.name, locale)} elements={declared.elements} empty={empty} />;
}
