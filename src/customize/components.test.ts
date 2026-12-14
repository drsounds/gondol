import { describe, expect, test } from "bun:test";
import { missingProps, placeableIn, qualifiedComponentId, withDefaultProps } from "./components";
import { applyLayoutOrder, pageViewId } from "./layout";

describe("view components", () => {
  test("qualifies ids with their app", () => {
    expect(qualifiedComponentId("views", "note")).toBe("views.note");
    expect(qualifiedComponentId("views", "library.items")).toBe("library.items");
  });
  test("places by view patterns", () => {
    expect(placeableIn({}, "home")).toBe(true);
    expect(placeableIn({ views: ["entity:*"] }, "entity:creator")).toBe(true);
    expect(placeableIn({ views: ["entity:*"] }, "home")).toBe(false);
    expect(placeableIn({ views: ["home"] }, "home")).toBe(true);
  });
  const component = {
    props: [
      { key: "limit", type: "number" as const, label: { en: "How many" }, default: 8 },
      { key: "playlist", type: "entity" as const, label: { en: "Playlist" }, required: true },
    ],
  };
  test("fills defaults and finds missing settings", () => {
    expect(withDefaultProps(component, { limit: 3 })).toEqual({ limit: 3 });
    expect(withDefaultProps(component, undefined)).toEqual({ limit: 8 });
    expect(missingProps(component, { limit: 8 }).map((p) => p.key)).toEqual(["playlist"]);
    expect(missingProps(component, { playlist: "spacify:playlist:x" })).toEqual([]);
  });
});

describe("ordering lists", () => {
  test("orders and hides by a layout", () => {
    const items = ["a", "b", "c"];
    const layout = { version: 1 as const, elements: [{ id: "c" }, { id: "a", hidden: true }] };
    expect(applyLayoutOrder(items, (x) => x, layout)).toEqual(["c", "b"]);
    expect(applyLayoutOrder(items, (x) => x, null)).toEqual(items);
  });
  test("names pages by their feature path", () => {
    expect(pageViewId("/")).toBe("page:/");
    expect(pageViewId("/ideas")).toBe("page:/ideas");
    expect(pageViewId("/ideas/abc/edit")).toBe("page:/ideas/*");
  });
});
