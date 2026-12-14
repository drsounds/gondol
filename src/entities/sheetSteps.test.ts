import { describe, expect, it } from "bun:test";
import { sheetStepPath, splitSheetStep } from "./sheetSteps";

describe("splitSheetStep", () => {
  it("finds the step after new or edit", () => {
    expect(splitSheetStep("/suppliers/new/contact")).toEqual({ base: "/suppliers/new", step: "contact" });
    expect(splitSheetStep("/suppliers/acme/edit/payment")).toEqual({ base: "/suppliers/acme/edit", step: "payment" });
    expect(splitSheetStep("/boards/b/cards/c/edit/details/")).toEqual({ base: "/boards/b/cards/c/edit", step: "details" });
  });
  it("leaves other paths alone", () => {
    expect(splitSheetStep("/suppliers/acme/edit")).toEqual({ base: "/suppliers/acme/edit", step: null });
    expect(splitSheetStep("/suppliers/new")).toEqual({ base: "/suppliers/new", step: null });
    expect(splitSheetStep("/quests/q1/new")).toEqual({ base: "/quests/q1/new", step: null });
    expect(splitSheetStep("/news/edits")).toEqual({ base: "/news/edits", step: null });
    expect(splitSheetStep("/x/new/edit")).toEqual({ base: "/x/new/edit", step: null });
  });
  it("builds step paths", () => {
    expect(sheetStepPath("/suppliers/new", "contact")).toBe("/suppliers/new/contact");
    expect(sheetStepPath("/suppliers/new", null)).toBe("/suppliers/new");
  });
});
