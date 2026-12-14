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
    // The menu shows the apps' English names; their manifests' other locales ("Kalender") match too.
    const otherNames: Record<string, string[]> = {};
    const localeNames = (value: unknown) =>
      value && typeof value === "object" ? Object.values(value as Record<string, string | undefined>).filter((v): v is string => !!v) : [];
    for (const bundle of bundles) {
      if (!bundle.manifest) continue;
      otherNames[bundle.id] = localeNames(bundle.manifest.name);
      for (const feature of bundle.manifest.features ?? []) otherNames[`${bundle.id}-${feature.id}`] = localeNames(feature.name);
    }
    return searchMenu(sections, query, defaultPaths, otherNames);
  }, [sections, bundles, query]);
}

