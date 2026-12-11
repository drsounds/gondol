import { describe, expect, test } from "bun:test";
import { controlSizeValue, controlSizeVars } from "./controlSizes";
import { resolveSitePreference, sitePreferenceValue } from "../sites/preferences";

describe("control sizes", () => {
  test("defaults and out-of-range values", () => {
    expect(controlSizeValue("buttonTextSize", 13)).toBeUndefined();
    expect(controlSizeValue("buttonTextSize", 16)).toBe(16);
    expect(controlSizeValue("buttonPadding", 1000)).toBe(250);
    expect(controlSizeValue("fieldPadding", "big")).toBeUndefined();
  });

  test("CSS variables only for what differs from the design system", () => {
    expect(controlSizeVars({})).toEqual({});
    expect(controlSizeVars({ buttonTextSize: 16, buttonPadding: 150, fieldTextSize: 14, fieldPadding: 50 })).toEqual({
      "--button-font-size": "1rem",
      "--button-padding": "1.5",
      "--field-padding": "0.5",
    });
  });

  test("a site sets or locks them as numbers", () => {
    expect(sitePreferenceValue({ buttonTextSize: 18 }, "buttonTextSize")).toBe(18);
    expect(sitePreferenceValue({ buttonTextSize: "18" as unknown as number }, "buttonTextSize")).toBeUndefined();
    expect(resolveSitePreference({ buttonTextSize: 18 }, "buttonTextSize", 15)).toBe(15);
    expect(resolveSitePreference({ buttonTextSize: 18, locked: ["buttonTextSize"] }, "buttonTextSize", 15)).toBe(18);
    expect(resolveSitePreference({ buttonTextSize: 18 }, "buttonTextSize", undefined)).toBe(18);
  });
});
