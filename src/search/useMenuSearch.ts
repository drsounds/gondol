import { useMemo } from "react";
import { useI18n } from "../i18n/i18n";
import { useActiveBundles } from "../apps/hooks";
import { useAppNavigation } from "../apps/navigation";
import { searchMenu } from "./menuSearch";

/**
 * The apps and pages of the menu that match the query, from the menu's own entries
 * (`useAppNavigation()`): only what the menu shows here, so apps that are off or that the site
 * leaves out, features it doesn't offer and pages kept out of the menu never show. Matching is
 * local, so these show at once while the entity results load.
 */
export function useMenuSearch(query: string) {
  const { intlLocale } = useI18n();
  const sections = useAppNavigation(intlLocale);
  const bundles = useActiveBundles();
  return useMemo(() => {
    // An app opens its default page, like its row in the apps menu.
    const defaultPaths: Record<string, string> = {};
    for (const bundle of bundles) {
      const feature = bundle.features.find((f) => f.id === bundle.defaultFeatureId);
      if (feature) defaultPaths[bundle.id] = feature.path.startsWith("/") ? feature.path : `/${feature.path}`;
    }
    // Only a default page the menu lists; otherwise the app's first listed page.
    for (const section of sections) {
      if (defaultPaths[section.appId] && !section.items.some((i) => i.path === defaultPaths[section.appId])) delete defaultPaths[section.appId];
    }
    return searchMenu(sections, query, defaultPaths);
  }, [sections, bundles, query]);
}

