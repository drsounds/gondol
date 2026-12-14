import { describe, expect, test } from "bun:test";
import { searchMenu } from "./menuSearch";
import type { DynamicMenuSection } from "../apps/types";

const item = (appId: string, featureId: string, name: string, path: string, description?: string) => ({
  id: `${appId}-${featureId}`,
  appId,
  featureId,
  name,
  path,
  iconName: "document" as const,
  description,
});

const sections: DynamicMenuSection[] = [
  { id: "planning", appId: "planning", title: "Planning", items: [item("planning", "calendar", "Calendar", "/calendar"), item("planning", "tasks", "Tasks", "/tasks")] },
  {
    id: "quests",
    appId: "quests",
    title: "Quests",
    items: [item("quests", "quests", "Quests", "/quests"), item("quests", "gears", "Gear", "/gears"), item("quests", "essences", "Essences", "/essences")],
  },
  { id: "dreams", appId: "dreams", title: "Drömmar", items: [item("dreams", "dreams", "Drömmar", "/dreams", "A dream journal")] },
  { id: "empty", appId: "empty", title: "Calendar widgets", items: [] },
];

describe("searchMenu", () => {
  test("finds a page by name", () => {
    const found = searchMenu(sections, "calendar");
    expect(found.map((m) => m.key)).toEqual(["feature:planning-calendar"]);
    expect(found[0].appName).toBe("Planning");
  });

  test("an app's own same-named page isn't listed twice, its other pages follow", () => {
    const found = searchMenu(sections, "quests");
    expect(found[0]).toMatchObject({ kind: "app", appId: "quests", path: "/quests" });
    expect(found.filter((m) => m.path === "/quests")).toHaveLength(1);
    expect(found.map((m) => m.key)).toContain("feature:quests-gears");
  });

  test("ignores case and diacritics, and every word must match", () => {
    expect(searchMenu(sections, "DROMMAR")[0].appId).toBe("dreams");
    expect(searchMenu(sections, "planning tasks").map((m) => m.key)).toEqual(["feature:planning-tasks"]);
    expect(searchMenu(sections, "planning zebra")).toEqual([]);
  });

  test("matches paths and descriptions too, below names", () => {
    expect(searchMenu(sections, "journal")[0].appId).toBe("dreams");
    expect(searchMenu(sections, "gears")[0].key).toBe("feature:quests-gears");
  });

  test("apps without pages and empty queries give nothing", () => {
    expect(searchMenu(sections, "widgets")).toEqual([]);
    expect(searchMenu(sections, "  ")).toEqual([]);
  });

  test("other names (the manifest's other locales) match too", () => {
    const found = searchMenu(sections, "kalender", {}, { "planning-calendar": ["Kalender"], planning: ["Planering"] });
    expect(found.map((m) => m.key)).toEqual(["feature:planning-calendar"]);
    expect(found[0].name).toBe("Calendar");
    expect(searchMenu(sections, "planering uppgifter", {}, { planning: ["Planering"], "planning-tasks": ["Uppgifter"] })[0].key).toBe("feature:planning-tasks");
  });

  test("an app opens its default page", () => {
    expect(searchMenu(sections, "planning", { planning: "/tasks" })[0]).toMatchObject({ kind: "app", path: "/tasks" });
  });
});
