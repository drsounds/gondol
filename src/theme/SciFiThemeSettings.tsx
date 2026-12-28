import type { CSSProperties } from "react";
import { Button, Input } from "../design-system/bungalow-79d923";
import { RangeField } from "./AppearanceSettings";
import { useI18n } from "../i18n/i18n";
import { MediaPickerDialog } from "../media/MediaPickerDialog";
import {
  SCIFI_BACKGROUNDS,
  scifiBackgroundCss,
  scifiBackgroundDim,
  scifiEdge,
  scifiEdges,
  SCIFI_EDGES,
  scifiGlow,
  scifiLight,
  scifiSecondLight,
  type SciFiBackground,
  type SciFiSettings,
} from "./scifiTheme";
import { useThemeEditor } from "./userTheme";

const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value.trim());

function swatch(bg: SciFiBackground, light: string): CSSProperties {
  const { image, color } = scifiBackgroundCss(bg, light);
  return { backgroundColor: color, backgroundImage: image };
}

/** Background, the sci-fi light (accent), second light, glow, edge style, grid and scanlines. */
export function SciFiThemeSettings() {
  const { t } = useI18n();
  const { userTheme, updateUserTheme } = useThemeEditor();
  const scifi = userTheme.scifi ?? {};
  const update = (partial: Partial<SciFiSettings>) => updateUserTheme({ scifi: { ...scifi, ...partial } });
  const background = scifi.background ?? SCIFI_BACKGROUNDS[0].id;
  const custom = background === "custom";
  const light = scifiLight(scifi);

  return (
    <div className="stack">
      <div className="bungalow-field">
        <span className="bungalow-label">{t("appearance.scifi.background")}</span>
        <div className="palette-grid">
          {SCIFI_BACKGROUNDS.map((bg) => (
            <button key={bg.id} type="button" className="palette-grid__item" aria-pressed={background === bg.id} onClick={() => update({ background: bg.id })}>
              <span className="liquid-swatch" style={swatch(bg, light)} aria-hidden />
              <span className="palette-grid__label">{bg.label}</span>
            </button>
          ))}
          <button type="button" className="palette-grid__item" aria-pressed={custom} onClick={() => update({ background: "custom" })}>
            <span
              className="liquid-swatch liquid-swatch--custom"
              style={scifi.backgroundUrl && isHttpUrl(scifi.backgroundUrl) ? { backgroundImage: `url("${scifi.backgroundUrl}")` } : undefined}
              aria-hidden
            />
            <span className="palette-grid__label">{t("appearance.scifi.customBackground")}</span>
          </button>
        </div>
      </div>
      {custom ? (
        <div className="stack">
          <MediaPickerDialog
            imageOnly
            label={t("appearance.scifi.pickImage")}
            value={scifi.backgroundMediaId ?? null}
            onChange={(backgroundMediaId) => update({ backgroundMediaId })}
          />
          <label className="bungalow-field">
            <span className="bungalow-label">{t("appearance.scifi.imageUrl")}</span>
            <Input
              type="url"
              placeholder="https://…"
              value={scifi.backgroundUrl ?? ""}
              onChange={(event) => {
                const value = event.target.value;
                update({ backgroundUrl: value || null, backgroundMediaId: value ? null : scifi.backgroundMediaId });
              }}
            />
          </label>
        </div>
      ) : null}
      <RangeField label={t("appearance.scifi.backgroundDim")} min={0} max={90} value={scifiBackgroundDim(scifi)} onChange={(backgroundDim) => update({ backgroundDim })} />
      <div className="bungalow-field">
        <span className="bungalow-label">{t("appearance.scifi.light")}</span>
        <div className="accent-color-picker">
          <input
            type="color"
            aria-label={t("appearance.scifi.light")}
            className="accent-color-picker__swatch"
            value={light}
            onChange={(event) => update({ light: event.target.value })}
          />
          <input
            type="color"
            aria-label={t("appearance.scifi.secondLight")}
            title={t("appearance.scifi.secondLight")}
            className="accent-color-picker__swatch"
            value={scifiSecondLight(scifi)}
            onChange={(event) => update({ secondLight: event.target.value })}
          />
          <span className="bungalow-label">{t("appearance.scifi.secondLight")}</span>
          {scifi.light || scifi.secondLight ? (
            <Button type="button" size="sm" variant="outline" onClick={() => update({ light: null, secondLight: null })}>
              {t("appearance.scifi.resetLight")}
            </Button>
          ) : null}
        </div>
        <div className="palette-grid">
          {["#19e3ff", "#ff2bd6", "#39ff88", "#ffb000", "#ff3b3b", "#8f6bff"].map((color) => (
            <button
              key={color}
              type="button"
              className="palette-grid__item"
              aria-pressed={light.toLowerCase() === color}
              aria-label={color}
              onClick={() => update({ light: color })}
            >
              <span className="liquid-swatch" style={{ background: color, boxShadow: `0 0 10px ${color}` }} aria-hidden />
            </button>
          ))}
        </div>
      </div>
      <RangeField label={t("appearance.scifi.glow")} min={0} max={200} value={scifiGlow(scifi)} onChange={(glow) => update({ glow })} />
      <div className="bungalow-field">
        <span className="bungalow-label">{t("appearance.scifi.edges")}</span>
        <div className="palette-grid">
          {SCIFI_EDGES.map((edges) => (
            <button key={edges} type="button" className="palette-grid__item" aria-pressed={scifiEdges(scifi) === edges} onClick={() => update({ edges })}>
              <span className="scifi-edge-swatch" data-edges={edges} aria-hidden />
              <span className="palette-grid__label">{t(`appearance.scifi.edges.${edges}`)}</span>
            </button>
          ))}
        </div>
      </div>
      {scifiEdges(scifi) === "chamfer" ? (
        <RangeField label={t("appearance.scifi.edge")} min={4} max={40} value={scifiEdge(scifi)} onChange={(edge) => update({ edge })} />
      ) : null}
      <label className="bungalow-check">
        <input type="checkbox" checked={!!scifi.grid} onChange={(e) => update({ grid: e.target.checked })} />
        <span>{t("appearance.scifi.grid")}</span>
      </label>
      <label className="bungalow-check">
        <input type="checkbox" checked={!!scifi.scanlines} onChange={(e) => update({ scanlines: e.target.checked })} />
        <span>{t("appearance.scifi.scanlines")}</span>
      </label>
    </div>
  );
}
