import { Button } from "../design-system/bungalow-79d923";
import { useI18n } from "../i18n/i18n";
import { contrastRatio, pickContrastColor } from "./accentColor";
import { SIMPLE_DEFAULT_COLORS, useThemeEditor, type SimpleColors } from "./userTheme";

const SCHEMES = ["light", "dark"] as const;
const PARTS = ["foreground", "background"] as const;

/**
 * The simple engine's own text and background colours, one pair for light mode and one for dark.
 * Each shows the design system's colour until it is changed, and resets back to it.
 */
export function SimpleThemeSettings({ field = "simple" }: { field?: "simple" | "colors" } = {}) {
  const { t } = useI18n();
  const { userTheme, updateUserTheme } = useThemeEditor();
  const simple = userTheme[field] ?? {};
  const setColors = (scheme: (typeof SCHEMES)[number], colors: SimpleColors | null) =>
    updateUserTheme({ [field]: { ...simple, [scheme]: colors } });

  return (
    <div className="stack">
      {SCHEMES.map((scheme) => {
        const own = simple[scheme] ?? {};
        const changed = !!(own.foreground || own.background);
        const defaults = SIMPLE_DEFAULT_COLORS[scheme];
        // Without a text colour of its own, a custom background in the advanced engine gets black or white.
        const autoText = field === "colors" && own.background && !own.foreground ? pickContrastColor(own.background) : null;
        const shownForeground = own.foreground ?? autoText ?? defaults.foreground;
        const ratio = contrastRatio(shownForeground, own.background ?? defaults.background);
        return (
          <div key={scheme} className="bungalow-field">
            <span className="bungalow-label">{t(scheme === "light" ? "appearance.simple.light" : "appearance.simple.dark")}</span>
            <div className="simple-color-grid">
              {PARTS.map((part) => (
                <label key={part} className="simple-color-grid__item">
                  <input
                    type="color"
                    className="accent-color-picker__swatch"
                    value={part === "foreground" ? shownForeground : (own[part] ?? defaults[part])}
                    onChange={(event) => setColors(scheme, { ...own, [part]: event.target.value })}
                  />
                  <span>{t(part === "foreground" ? "appearance.simple.foreground" : "appearance.simple.background")}</span>
                </label>
              ))}
              {changed ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setColors(scheme, null)}>
                  {t("appearance.simple.reset")}
                </Button>
              ) : null}
            </div>
            {changed && ratio < 4.5 ? (
              <span className="bungalow-help" role="alert">
                {t("appearance.simple.lowContrast").replace("{ratio}", ratio.toFixed(1))}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
