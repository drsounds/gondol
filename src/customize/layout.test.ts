import { describe, expect, test } from "bun:test";
import { isDefaultLayout, mergeLayout, moveElement, parseLayout, resolveLayout, setElementHidden, toLayout } from "./layout";

const defaults = ["a", "b", "c"];

describe("parseLayout", () => {
  test("reads version 1 and bare lists", () => {
    expect(parseLayout({ version: 1, elements: [{ id: "b" }, "a"] })?.elements).toEqual([{ id: "b" }, { id: "a" }]);
    expect(parseLayout(["c", "a"])?.elements).toEqual([{ id: "c" }, { id: "a" }]);
    expect(parseLayout({ elements: ["a"] })?.version).toBe(1);
  });
  test("rejects unknown versions and junk", () => {
    expect(parseLayout({ version: 99, elements: [] })).toBeNull();
    expect(parseLayout("nope")).toBeNull();
    expect(parseLayout(null)).toBeNull();
  });
  test("drops bad and repeated elements", () => {
    expect(parseLayout([{ id: "a" }, { id: "a", hidden: true }, { id: "" }, 3, { id: "x y" }])?.elements).toEqual([{ id: "a" }]);
  });
});

describe("mergeLayout", () => {
  test("defaults without a layout", () => {
    expect(mergeLayout(defaults, null).map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
  test("keeps the layout's order and hidden elements", () => {
    const merged = mergeLayout(defaults, parseLayout([{ id: "c" }, { id: "a", hidden: true }, { id: "b" }]));
    expect(merged.map((e) => e.id)).toEqual(["c", "a", "b"]);
    expect(merged[1].hidden).toBe(true);
  });
  test("puts new default elements after their default neighbour", () => {
    expect(mergeLayout(["a", "b", "new", "c"], parseLayout(["c", "b", "a"])).map((e) => e.id)).toEqual(["c", "b", "new", "a"]);
    expect(mergeLayout(["first", "a"], parseLayout(["a"])).map((e) => e.id)).toEqual(["first", "a"]);
  });
  test("drops elements the view no longer has, keeps added components", () => {
    const merged = mergeLayout(defaults, parseLayout([{ id: "gone" }, { id: "x1", component: "customize.text" }, "a", "b", "c"]));
    expect(merged.map((e) => [e.id, e.isDefault])).toEqual([["x1", false], ["a", true], ["b", true], ["c", true]]);
  });
  test("an app's own element can't be swapped for a component", () => {
    expect(mergeLayout(defaults, parseLayout([{ id: "a", component: "evil" }]))[0].component).toBeUndefined();
  });
});

describe("editing", () => {
  test("move, hide, store", () => {
    let elements = mergeLayout(defaults, null);
    expect(isDefaultLayout(defaults, elements)).toBe(true);
    elements = moveElement(elements, 0, 2);
    expect(elements.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(isDefaultLayout(defaults, elements)).toBe(false);
    elements = setElementHidden(elements, "c", true);
    expect(toLayout(elements)).toEqual({ version: 1, elements: [{ id: "b" }, { id: "c", hidden: true }, { id: "a" }] });
    elements = setElementHidden(moveElement(elements, 2, 0), "c", false);
    expect(isDefaultLayout(defaults, elements)).toBe(true);
  });
  test("moving out of range clamps", () => {
    expect(moveElement(["a", "b"], 0, 9)).toEqual(["b", "a"]);
    expect(moveElement(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
});

test("resolveLayout picks the most specific scope", () => {
  expect(resolveLayout({ site: ["b"], user: ["c"] })).toEqual({ layout: { version: 1, elements: [{ id: "c" }] }, scope: "user" });
  expect(resolveLayout({ site: ["b"], user: "broken" }).scope).toBe("site");
  expect(resolveLayout({}).scope).toBe("default");
});
