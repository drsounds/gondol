import type { DynamicMenuSection } from "../apps/types";
import type { IconName } from "../design-system/bungalow-79d923";

/**
 * Searching the menu: the apps and their pages exactly as the menu lists them
 * (`useAppNavigation()`, so apps that are off, features the site doesn't offer and pages kept
 * out of the menu never match), for the Search page's "Apps and pages" results.
 */
export interface MenuMatch {
  /** `app:<id>` or `feature:<app>-<feature>`. */
  key: string;
  kind: "app" | "feature";
  appId: string;
  name: string;
  /** The app's name, for a page (shown under it). */
  appName?: string;
  description?: string;
  path: string;
  iconName: IconName;
}

/** Lower-cased, without diacritics, so "kalender" finds "Kalender" and "e" finds "é". */
export function foldText(text: string) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * How well a text matches every word of the query: 4 the whole text, 3 its start, 2 the start of
 * a word, 1 anywhere; 0 when a word is missing.
 */
function score(text: string, words: string[]) {
  const folded = foldText(text);
  if (!words.length || !folded) return 0;
  let worst = 4;
  for (const word of words) {
    let s = 0;
    if (folded === word) s = 4;
    else if (folded.startsWith(word)) s = 3;
    else if (new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u").test(folded)) s = 2;
    else if (folded.includes(word)) s = 1;
    if (s === 0) return 0;
    worst = Math.min(worst, s);
  }
  return worst;
}

/**
 * The apps and pages in `sections` whose name (or, weaker, path and description) matches `query`,
 * best first: apps before their own pages at the same score. `otherNames` match like the names. A page that is just its app (same
 * name and path as the app's row) isn't listed twice.
 */
export function searchMenu(
  sections: DynamicMenuSection[],
  query: string,
  defaultPaths: Record<string, string> = {},
  /** Other names of an app (by app id) or page (by menu item id), e.g. the manifest's other locales. */
  otherNames: Record<string, string[]> = {},
): MenuMatch[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: { match: MenuMatch; score: number; order: number }[] = [];
  let order = 0;
  for (const section of sections) {
    if (!section.items.length) continue;
    const appPath = defaultPaths[section.appId] ?? section.items[0].path;
    const appNames = [section.title, ...(otherNames[section.appId] ?? [])];
    const appScore = Math.max(...appNames.map((name) => score(name, words))) * 10;
    if (appScore > 0) {
      scored.push({
        score: appScore + 1,
        order: order++,
        match: {
          key: `app:${section.appId}`,
          kind: "app",
          appId: section.appId,
          name: section.title,
          path: appPath,
          iconName: (section.iconName ?? section.items[0].iconName) as IconName,
        },
      });
    }
    for (const item of section.items) {
      const sameAsApp = item.path === appPath && foldText(item.name) === foldText(section.title);
      if (sameAsApp && appScore > 0) continue;
      const itemNames = [item.name, ...(otherNames[item.id] ?? [])];
      const itemScore = Math.max(
        ...itemNames.map((name) => score(name, words) * 10),
        // The app's name with the page's ("Planning tasks"), the path ("/tasks") and the description count for less.
        ...itemNames.flatMap((name) => appNames.map((appName) => score(`${appName} ${name}`, words) * 5)),
        score(item.path.replace(/[/-]+/g, " "), words) * 3,
        item.description ? score(item.description, words) : 0,
      );
      if (itemScore > 0) {
        scored.push({
          score: itemScore,
          order: order++,
          match: {
            key: `feature:${item.id}`,
            kind: "feature",
            appId: section.appId,
            name: item.name,
            appName: section.title,
            description: item.description,
            path: item.path,
            iconName: item.iconName,
          },
        });
      }
    }
  }
  // A path reachable both as an app and as a page shows once (the app).
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((s) => s.match)
    .filter((m) => {
      const key = `${m.path}\u0000${foldText(m.name)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** A steady hue per app for its art tile, like the entity types' own hues. */
export function menuHue(appId: string) {
  let h = 0;
  for (let i = 0; i < appId.length; i++) h = (h * 31 + appId.charCodeAt(i)) % 360;
  return h;
}
