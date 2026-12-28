import { hexToHslTriplet, type CustomPalette, type UserTheme } from "./userTheme";

/**
 * Sci-fi theme engine: the app as the interface of a starship. A dark screen over a background of
 * one's own (a built-in one painted in CSS, or any image), panels and buttons drawn as thin neon
 * lines with chamfered, curved or round edges (`edges`), and one customisable "light" (the accent) that the
 * lines, text and focus glow with.
 *
 * Settings live on UserTheme.scifi, so they sync with the rest of the appearance settings.
 * scifiUserTheme() turns them into an ordinary UserTheme (palette) plus `engine: "scifi"`, which
 * makes userTheme.tsx set data-theme-engine="scifi" and the --scifi-* variables from scifiVars()
 * that src/styles/scifi.css keys off. <SciFiBackdrop/> paints the background.
 */

/** A built-in background: CSS gradient layers, painted over `base`. */
export interface SciFiBackground {
  id: string;
  label: string;
  base: string;
  /** CSS background-image layers, top first. `{light}` is replaced by the light colour. */
  layers: string[];
}

export const SCIFI_BACKGROUNDS: SciFiBackground[] = [
  {
    id: "deepspace",
    label: "Deep space",
    base: "#02040b",
    layers: [
      "radial-gradient(ellipse at 20% 15%, rgb(60 90 255 / 0.28), transparent 55%)",
      "radial-gradient(ellipse at 85% 80%, rgb(180 60 255 / 0.22), transparent 50%)",
      "radial-gradient(1px 1px at 12% 22%, #fff, transparent), radial-gradient(1px 1px at 64% 38%, #cfe, transparent), radial-gradient(1.5px 1.5px at 82% 12%, #fff, transparent), radial-gradient(1px 1px at 38% 74%, #def, transparent), radial-gradient(1px 1px at 91% 66%, #fff, transparent), radial-gradient(1.5px 1.5px at 24% 88%, #fff, transparent)",
    ],
  },
  {
    id: "gridhorizon",
    label: "Grid horizon",
    base: "#05010f",
    layers: [
      "linear-gradient(to bottom, transparent 52%, color-mix(in srgb, {light} 22%, transparent) 100%)",
      "repeating-linear-gradient(to right, color-mix(in srgb, {light} 30%, transparent) 0 1px, transparent 1px 64px)",
      "repeating-linear-gradient(to bottom, color-mix(in srgb, {light} 30%, transparent) 0 1px, transparent 1px 64px)",
      "radial-gradient(ellipse at 50% 100%, color-mix(in srgb, {light} 35%, transparent), transparent 60%)",
    ],
  },
  {
    id: "nebula",
    label: "Nebula",
    base: "#07020f",
    layers: [
      "radial-gradient(circle at 25% 30%, rgb(255 60 160 / 0.35), transparent 45%)",
      "radial-gradient(circle at 75% 25%, rgb(40 200 255 / 0.3), transparent 45%)",
      "radial-gradient(circle at 55% 85%, rgb(120 70 255 / 0.4), transparent 50%)",
    ],
  },
  {
    id: "hangar",
    label: "Hangar",
    base: "#080b0f",
    layers: [
      "repeating-linear-gradient(135deg, rgb(255 255 255 / 0.035) 0 2px, transparent 2px 14px)",
      "linear-gradient(to bottom, color-mix(in srgb, {light} 14%, transparent), transparent 40%)",
      "radial-gradient(ellipse at 50% 0%, color-mix(in srgb, {light} 25%, transparent), transparent 65%)",
    ],
  },
];

export const DEFAULT_SCIFI_BACKGROUND = SCIFI_BACKGROUNDS[0];

export type SciFiEdges = "chamfer" | "curved" | "round";
export const SCIFI_EDGES: SciFiEdges[] = ["chamfer", "curved", "round"];

export interface SciFiSettings {
  /** A SCIFI_BACKGROUNDS id, or "custom" for `backgroundUrl` / `backgroundMediaId`. */
  background?: string;
  /** An http(s) image address (custom background). */
  backgroundUrl?: string | null;
  /** An image of the host's media library (custom background); wins over backgroundUrl while it resolves. */
  backgroundMediaId?: string | null;
  /** How much the background is dimmed, 0–90. Default 35. */
  backgroundDim?: number;
  /** "#rrggbb": the sci-fi light, the accent of lines, text glow and focus. Default cyan. */
  light?: string | null;
  /** A second light for the opposite corners of frames and the secondary glow; unset = the light. */
  secondLight?: string | null;
  /** How brightly lines and text glow, 0–200. Default 100. */
  glow?: number;
  /** The shape of panels, buttons and fields: "chamfer" (sci-fi diagonal corners, the default),
   * "curved" (softly rounded) or "round" (pills and generously rounded panels). */
  edges?: SciFiEdges;
  /** Size of the diagonal cut on chamfered corners in px, 4–40. Default 14. */
  edge?: number;
  /** A faint grid over the background. Default off. */
  grid?: boolean;
  /** CRT-style scanlines. Default off. */
  scanlines?: boolean;
}

export const SCIFI_DEFAULTS = { backgroundDim: 35, glow: 100, edge: 14 } as const;
export const SCIFI_LIGHT = "#19e3ff";

const num = (value: number | null | undefined, fallback: number, max: number) =>
  Math.max(0, Math.min(max, typeof value === "number" && Number.isFinite(value) ? value : fallback));

export const scifiBackgroundDim = (s: SciFiSettings | null | undefined) => num(s?.backgroundDim, SCIFI_DEFAULTS.backgroundDim, 90);
export const scifiGlow = (s: SciFiSettings | null | undefined) => num(s?.glow, SCIFI_DEFAULTS.glow, 200);
export const scifiEdge = (s: SciFiSettings | null | undefined) => Math.max(4, num(s?.edge, SCIFI_DEFAULTS.edge, 40));
export const scifiEdges = (s: SciFiSettings | null | undefined): SciFiEdges =>
  SCIFI_EDGES.find((e) => e === s?.edges) ?? "chamfer";
export const scifiLight = (s: SciFiSettings | null | undefined) => (s?.light && /^#[0-9a-f]{6}$/i.test(s.light) ? s.light : SCIFI_LIGHT);
export const scifiSecondLight = (s: SciFiSettings | null | undefined) =>
  s?.secondLight && /^#[0-9a-f]{6}$/i.test(s.secondLight) ? s.secondLight : scifiLight(s);

export function scifiBackgroundOf(settings: SciFiSettings | null | undefined): SciFiBackground {
  return SCIFI_BACKGROUNDS.find((b) => b.id === settings?.background) ?? DEFAULT_SCIFI_BACKGROUND;
}

export function scifiUsesCustomBackground(settings: SciFiSettings | null | undefined): boolean {
  return settings?.background === "custom" && !!(settings.backgroundUrl || settings.backgroundMediaId);
}

/** The CSS `background` shorthand pieces of a built-in background for a light colour. */
export function scifiBackgroundCss(bg: SciFiBackground, light: string): { image: string; color: string } {
  return { image: bg.layers.map((layer) => layer.replaceAll("{light}", light)).join(", "), color: bg.base };
}

/** Always dark: a starship has no day mode. The light is the accent, in both colour schemes. */
function scifiPalette(light: string): CustomPalette {
  const accent = hexToHslTriplet(light);
  const dark = {
    navBg: "225 45% 5%",
    navFg: "200 40% 92%",
    bg: "225 45% 5%",
    fg: "200 40% 94%",
  };
  return {
    accent,
    secondaryAccent: accent,
    tertiaryAccent: accent,
    ...dark,
    darkAccent: accent,
    darkSecondaryAccent: accent,
    darkTertiaryAccent: accent,
    darkNavBg: dark.navBg,
    darkNavFg: dark.navFg,
    darkBg: dark.bg,
    darkFg: dark.fg,
  };
}

export function scifiUserTheme(settings: SciFiSettings | null | undefined): UserTheme {
  return { engine: "scifi", scifi: settings ?? {}, palette: scifiPalette(scifiLight(settings)) };
}

/** The --scifi-* variables scifi.css reads. */
export function scifiVars(settings: SciFiSettings | null | undefined): Record<string, string> {
  return {
    "--scifi-light": scifiLight(settings),
    "--scifi-light-2": scifiSecondLight(settings),
    "--scifi-glow": (scifiGlow(settings) / 100).toFixed(2),
    "--scifi-edge": `${scifiEdge(settings)}px`,
    "--scifi-dim": (scifiBackgroundDim(settings) / 100).toFixed(2),
  };
}
