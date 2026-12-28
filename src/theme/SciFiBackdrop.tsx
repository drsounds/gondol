import { useEffect, useMemo } from "react";
import { mediaHost } from "../media/host";
import {
  scifiBackgroundCss,
  scifiBackgroundOf,
  scifiLight,
  scifiUsesCustomBackground,
  type SciFiSettings,
} from "./scifiTheme";

/** The image a custom background shows: a media library image's address, else the typed address. */
function useCustomImageSrc(settings: SciFiSettings): string | null {
  const host = useMemo(() => mediaHost(), []);
  const images = host.useImages();
  if (!scifiUsesCustomBackground(settings)) return null;
  if (settings.backgroundMediaId) {
    const found = images.data?.find((image) => image.id === settings.backgroundMediaId);
    if (found?.src) return found.src;
  }
  return settings.backgroundUrl || null;
}

/** The sci-fi engine's background (see scifiTheme.ts): a built-in one or the user's own image.
 * It is painted on the page's root element by scifi.css from two variables set here, never by a
 * layer of its own, so no panel, stacking context or overflow can hide it. Renders nothing. */
export function SciFiBackdrop({ settings }: { settings: SciFiSettings }) {
  const customSrc = useCustomImageSrc(settings);
  const bg = scifiBackgroundOf(settings);
  const { image, color } = scifiBackgroundCss(bg, scifiLight(settings));
  const imageValue = customSrc ? `url("${customSrc.replace(/["\\\n]/g, (c) => encodeURIComponent(c))}")` : image;
  const colorValue = customSrc ? "#02040b" : color;
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--scifi-bg-image", imageValue);
    root.style.setProperty("--scifi-bg-color", colorValue);
    return () => {
      root.style.removeProperty("--scifi-bg-image");
      root.style.removeProperty("--scifi-bg-color");
    };
  }, [imageValue, colorValue]);
  return null;
}
