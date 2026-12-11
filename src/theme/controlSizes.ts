/**
 * Text size and padding of controls: buttons (`.bungalow-button`) and fields (text inputs, selects
 * and text areas). Sizes are px at a 16px root (so they follow the font size setting), padding is a
 * percentage of the design system's. Unset is the design system's own: 13px buttons, 14px fields, 100 %.
 */
export type ControlSizeKey = "buttonTextSize" | "buttonPadding" | "fieldTextSize" | "fieldPadding";
export const CONTROL_SIZE_KEYS: readonly ControlSizeKey[] = ["buttonTextSize", "buttonPadding", "fieldTextSize", "fieldPadding"];
export const CONTROL_SIZE_RANGES: Record<ControlSizeKey, { min: number; max: number; step: number; default: number }> = {
  buttonTextSize: { min: 10, max: 24, step: 1, default: 13 },
  buttonPadding: { min: 25, max: 250, step: 5, default: 100 },
  fieldTextSize: { min: 10, max: 24, step: 1, default: 14 },
  fieldPadding: { min: 25, max: 250, step: 5, default: 100 },
};

/** A control size within its range, or undefined when it isn't one (or is the default). */
export function controlSizeValue(key: ControlSizeKey, value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const range = CONTROL_SIZE_RANGES[key];
  const clamped = Math.min(range.max, Math.max(range.min, value));
  return clamped === range.default ? undefined : clamped;
}

/** The CSS variables for the control sizes in effect (see "Control sizes" in styles/base.css). */
export function controlSizeVars(shell: Partial<Record<ControlSizeKey, number | undefined>> | null | undefined): Record<string, string> {
  const vars: Record<string, string> = {};
  const buttonSize = controlSizeValue("buttonTextSize", shell?.buttonTextSize);
  const buttonPadding = controlSizeValue("buttonPadding", shell?.buttonPadding);
  const fieldSize = controlSizeValue("fieldTextSize", shell?.fieldTextSize);
  const fieldPadding = controlSizeValue("fieldPadding", shell?.fieldPadding);
  if (buttonSize !== undefined) vars["--button-font-size"] = `${buttonSize / 16}rem`;
  if (buttonPadding !== undefined) vars["--button-padding"] = String(buttonPadding / 100);
  if (fieldSize !== undefined) vars["--field-font-size"] = `${fieldSize / 16}rem`;
  if (fieldPadding !== undefined) vars["--field-padding"] = String(fieldPadding / 100);
  return vars;
}
