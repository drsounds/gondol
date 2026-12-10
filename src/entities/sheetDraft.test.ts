import { describe, expect, test } from "bun:test";
import { sameState, sheetModeForPath, stableJson } from "./sheetDraft";

describe("sheetModeForPath", () => {
  test("edit and create sheets by path segment", () => {
    expect(sheetModeForPath("/suppliers/acme/edit")).toBe("edit");
    expect(sheetModeForPath("/suppliers/new")).toBe("create");
    expect(sheetModeForPath("/quests/q1/new")).toBe("create");
    expect(sheetModeForPath("/boards/b/cards/c/edit")).toBe("edit");
    expect(sheetModeForPath("/suppliers")).toBeNull();
    expect(sheetModeForPath("/news/edits")).toBeNull();
  });
});

describe("stableJson / sameState", () => {
  test("ignores key order in custom values", () => {
    expect(stableJson({ b: 1, a: { d: 2, c: 3 } })).toBe(stableJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(sameState({ fields: [{ k: "#name", v: "A" }], custom: { x: ["1"], y: null } }, { fields: [{ k: "#name", v: "A" }], custom: { y: null, x: ["1"] } })).toBe(true);
    expect(sameState({ fields: [{ k: "#name", v: "A" }], custom: {} }, { fields: [{ k: "#name", v: "B" }], custom: {} })).toBe(false);
  });
});
