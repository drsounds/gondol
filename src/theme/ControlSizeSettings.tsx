import { Button } from "../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../i18n/i18n";
import { SiteLockHint } from "../sites/SiteLockHint";
import { useSitePreferenceLock } from "../sites/preferences";
import { CONTROL_SIZE_KEYS, CONTROL_SIZE_RANGES, controlSizeValue, useUserTheme, type ControlSizeKey } from "./userTheme";

const LABELS: Record<ControlSizeKey, MessageKey> = {
  buttonTextSize: "appearance.buttonTextSize",
  buttonPadding: "appearance.buttonPadding",
  fieldTextSize: "appearance.fieldTextSize",
  fieldPadding: "appearance.fieldPadding",
};

/**
 * Account › Appearance: text size and padding of buttons and of fields (text inputs, selects, text
 * areas), for every theme engine. Stored with the shell preferences (UserTheme.shell, so a device with
 * its own appearance keeps its own), a site can set or lock each one (sites/preferences.ts); the
 * sliders show the value in effect. Applied by controlSizeVars() and "Control sizes" in styles/base.css.
 */
export function ControlSizeSettings() {
  const { t } = useI18n();
  const { userTheme, updateUserTheme, preferences } = useUserTheme();
  const shell = userTheme.shell ?? {};
  const locked: Record<ControlSizeKey, boolean> = {
    buttonTextSize: !!useSitePreferenceLock("buttonTextSize"),
    buttonPadding: !!useSitePreferenceLock("buttonPadding"),
    fieldTextSize: !!useSitePreferenceLock("fieldTextSize"),
    fieldPadding: !!useSitePreferenceLock("fieldPadding"),
  };
  const set = (key: ControlSizeKey, value: number | undefined) => updateUserTheme({ shell: { ...shell, [key]: value } });
  const anyOwn = CONTROL_SIZE_KEYS.some((key) => shell[key] !== undefined && !locked[key]);
  const reset = () => {
    const next = { ...shell };
    for (const key of CONTROL_SIZE_KEYS) if (!locked[key]) delete next[key];
    updateUserTheme({ shell: next });
  };

  const slider = (key: ControlSizeKey, unit: string) => {
    const range = CONTROL_SIZE_RANGES[key];
    const value = controlSizeValue(key, preferences[key]) ?? range.default;
    return (
      <div key={key}>
        <label className="bungalow-field">
          <span className="bungalow-label">
            {t(LABELS[key])}: {value}
            {unit}
          </span>
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={range.step}
            value={value}
            disabled={locked[key]}
            data-sheet-draft="off"
            onChange={(e) => set(key, Number(e.target.value))}
          />
        </label>
        <SiteLockHint preference={key} />
      </div>
    );
  };

  return (
    <div className="bungalow-field control-size-settings">
      <span className="bungalow-label">{t("appearance.controlSizes")}</span>
      <p className="bungalow-help">{t("appearance.controlSizesHelp")}</p>
      {slider("buttonTextSize", " px")}
      {slider("buttonPadding", " %")}
      {slider("fieldTextSize", " px")}
      {slider("fieldPadding", " %")}
      <div className="control-size-settings__preview" aria-hidden="true">
        <Button type="button" size="sm" variant="outline" tabIndex={-1}>
          {t("appearance.controlSizesSample")}
        </Button>
        <Button type="button" tone="primary" tabIndex={-1}>
          {t("appearance.controlSizesSample")}
        </Button>
        <input className="bungalow-input" readOnly tabIndex={-1} value={t("appearance.controlSizesSample")} data-sheet-draft="off" />
      </div>
      {anyOwn ? (
        <div>
          <Button type="button" size="sm" variant="ghost" onClick={reset}>
            {t("appearance.controlSizesReset")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
