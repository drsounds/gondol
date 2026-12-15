import { useEffect, useId, useRef } from "react";
import { useI18n } from "../i18n/i18n";
import { SiteLockHint } from "../sites/SiteLockHint";
import { useSitePreferenceLock, useSiteThemeLock } from "../sites/preferences";
import { ACCENT_HISTORY_LIMIT, DEFAULT_ACCENT_COLOR, useAccentColor } from "./accentColor";
import { useUserTheme } from "./userTheme";

/** An accent choice: the theme's own accent, the foreground (text) colour, or a colour (#rrggbb). */
export type AccentChoice = "theme" | "foreground" | string;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * The user's accent colours, newest first, kept on the account's theme (UserTheme.shell.accentHistory,
 * so it follows them across devices and every theme engine). `remember()` waits until the picker
 * rests, so dragging through the colour wheel doesn't fill it.
 */
export function useAccentHistory() {
  const { userTheme, updateUserTheme } = useUserTheme();
  const shellRef = useRef(userTheme.shell);
  shellRef.current = userTheme.shell;
  const timer = useRef<number | undefined>(undefined);
  const updateRef = useRef(updateUserTheme);
  updateRef.current = updateUserTheme;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const history = (userTheme.shell?.accentHistory ?? []).filter((c) => HEX_COLOR.test(c));
  const remember = (color: string) => {
    if (!HEX_COLOR.test(color)) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const shell = shellRef.current ?? {};
      const key = color.toLowerCase();
      const next = [key, ...(shell.accentHistory ?? []).filter((c) => c.toLowerCase() !== key)].slice(0, ACCENT_HISTORY_LIMIT);
      updateRef.current({ shell: { ...shell, accentHistory: next } });
    }, 600);
  };
  return { history, remember };
}

/** Round swatches of earlier accent colours; pressing one goes back to it. */
export function AccentHistory({
  history,
  value,
  onPick,
  disabled,
}: {
  history: string[];
  value?: string | null;
  onPick: (color: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  if (history.length === 0) return null;
  return (
    <div className="accent-history" role="group" aria-label={t("accent.history")}>
      {history.map((color) => (
        <button
          key={color}
          type="button"
          className="accent-history__swatch"
          style={{ background: color }}
          title={color}
          aria-label={`${t("accent.history")}: ${color}`}
          aria-pressed={value?.toLowerCase() === color.toLowerCase()}
          disabled={disabled}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}

/**
 * Picks an accent: the theme's own, the foreground colour (accented things read as plain ink on
 * the background), or a colour of one's own. Used by Account and by the site sheet.
 */
export function AccentColorField({
  value,
  onChange,
  disabled,
  label,
  history,
}: {
  value: AccentChoice;
  onChange: (value: AccentChoice) => void;
  disabled?: boolean;
  label?: string;
  /** Earlier colours to go back to, and a way to record a newly picked one (Account only). */
  history?: { colors: string[]; remember: (color: string) => void };
}) {
  const { t } = useI18n();
  const id = useId();
  const custom = HEX_COLOR.test(value) ? value : null;
  return (
    <div className="bungalow-field">
      <span className="bungalow-label" id={`${id}-label`}>
        {label ?? t("accent.label")}
      </span>
      <div className="accent-choice" role="radiogroup" aria-labelledby={`${id}-label`}>
        <label className="bungalow-check">
          <input type="radio" name={id} checked={value === "theme"} disabled={disabled} onChange={() => onChange("theme")} />
          <span>{t("accent.theme")}</span>
        </label>
        <label className="bungalow-check">
          <input type="radio" name={id} checked={value === "foreground"} disabled={disabled} onChange={() => onChange("foreground")} />
          <span>{t("accent.foreground")}</span>
        </label>
        <div className="accent-choice__custom">
          <label className="bungalow-check">
            <input
              type="radio"
              name={id}
              checked={custom != null}
              disabled={disabled}
              onChange={() => onChange(custom ?? DEFAULT_ACCENT_COLOR)}
            />
            <span>{t("accent.custom")}</span>
          </label>
          <input
            type="color"
            className="accent-color-picker__swatch"
            aria-label={t("accent.custom")}
            value={custom ?? DEFAULT_ACCENT_COLOR}
            disabled={disabled}
            onChange={(e) => {
              onChange(e.target.value);
              history?.remember(e.target.value);
            }}
          />
        </div>
        {history ? (
          <AccentHistory
            history={history.colors}
            value={custom}
            disabled={disabled}
            onPick={(color) => {
              onChange(color);
              history.remember(color);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * Account's accent and contrast settings: the accent (AccentColorField; the foreground choice is
 * stored in UserTheme.shell.accentForeground, a colour in accentColor.tsx) and high contrast, where
 * every shade is only the foreground or the background colour. Each shows the value in effect, and
 * what the site served here locks is disabled.
 */
export function AccentColorSettings() {
  const { t } = useI18n();
  const { setAccentColor } = useAccentColor();
  const { userTheme, updateUserTheme, applied, preferences } = useUserTheme();
  const shell = userTheme.shell ?? {};
  const accentLocked = !!useSiteThemeLock("accentColor");
  const contrastLocked = !!useSitePreferenceLock("highContrast");
  const value: AccentChoice = applied.accent ?? "theme";
  const { history, remember } = useAccentHistory();

  const setAccent = (next: AccentChoice) => {
    if (next === "foreground") {
      // The colour stays stored, so picking "custom" again brings it back.
      updateUserTheme({ shell: { ...shell, accentForeground: true } });
      return;
    }
    if (shell.accentForeground) updateUserTheme({ shell: { ...shell, accentForeground: false } });
    setAccentColor(next === "theme" ? null : next);
  };

  return (
    <div className="stack">
      <AccentColorField value={value} onChange={setAccent} disabled={accentLocked} history={{ colors: history, remember }} />
      <SiteLockHint themePart="accentColor" />
      <div className="bungalow-field">
        <label className="bungalow-check">
          <input
            type="checkbox"
            checked={!!preferences.highContrast}
            disabled={contrastLocked}
            onChange={(e) => updateUserTheme({ shell: { ...shell, highContrast: e.target.checked } })}
          />
          <span>{t("appearance.highContrast")}</span>
        </label>
        <span className="bungalow-help">{t("appearance.highContrast.hint")}</span>
        <SiteLockHint preference="highContrast" />
      </div>
    </div>
  );
}
