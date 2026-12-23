import { describe, expect, test } from "bun:test";
import { liquidVars } from "./liquidTheme";
import { SCIFI_LIGHT, scifiBackgroundCss, scifiBackgroundOf, scifiEdge, scifiGlow, scifiLight, scifiVars } from "./scifiTheme";

describe("sci-fi engine", () => {
  test("defaults and clamping", () => {
    expect(scifiLight({})).toBe(SCIFI_LIGHT);
    expect(scifiLight({ light: "nope" })).toBe(SCIFI_LIGHT);
    expect(scifiGlow({ glow: 900 })).toBe(200);
    expect(scifiEdge({ edge: -3 })).toBe(0);
    expect(scifiVars({ light: "#ff2bd6", glow: 150 })).toMatchObject({ "--scifi-light": "#ff2bd6", "--scifi-light-2": "#ff2bd6", "--scifi-glow": "1.50" });
  });
  test("backgrounds take the light", () => {
    const css = scifiBackgroundCss(scifiBackgroundOf({ background: "gridhorizon" }), "#00ff00");
    expect(css.image).toContain("#00ff00");
    expect(css.image).not.toContain("{light}");
  });
});

describe("liquid neon", () => {
  test("only set when on", () => {
    expect(liquidVars({})["--liquid-neon-rgb"]).toBeUndefined();
    expect(liquidVars({ neon: true, neonColor: "#ff0080", neonAmount: 80 })).toMatchObject({
      "--liquid-neon": "#ff0080",
      "--liquid-neon-rgb": "255 0 128",
      "--liquid-neon-k": "0.80",
    });
    expect(liquidVars({ neon: true, tint: "#00ff00" })["--liquid-neon"]).toBe("#00ff00");
  });
});
