import { useMemo } from "react";
import { createPortal } from "react-dom";
import { mediaHost } from "../media/host";
import {
  scifiBackgroundCss,
  scifiBackgroundDim,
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

/** The sci-fi engine's background: a fixed layer behind the app (see scifiTheme.ts), a built-in
 * one or the user's own image, dimmed, with an optional grid. */
export function SciFiBackdrop({ settings }: { settings: SciFiSettings }) {
  const customSrc = useCustomImageSrc(settings);
  if (typeof document === "undefined") return null;
  const bg = scifiBackgroundOf(settings);
  const { image, color } = scifiBackgroundCss(bg, scifiLight(settings));
  const style = customSrc
    ? { backgroundColor: "#02040b", backgroundImage: `url("${customSrc.replace(/"/g, "%22")}")`, backgroundPosition: "center", backgroundSize: "cover" }
    : { backgroundColor: color, backgroundImage: image };
  return createPortal(
    <div className="scifi-backdrop" aria-hidden="true" data-grid={settings.grid ? "" : undefined}>
      <div className="scifi-backdrop__image" style={style} />
      <div className="scifi-backdrop__dim" style={{ opacity: scifiBackgroundDim(settings) / 100 }} />
    </div>,
    document.body,
  );
}
