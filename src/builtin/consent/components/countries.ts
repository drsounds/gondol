import { useI18n } from "../../../i18n/i18n";

/** "Sweden", "USA", "EU" in the user's language. */
export function useCountryName() {
  const { t, intlLocale } = useI18n();
  return (code: string) => {
    const key = `privacy.location.${code}` as Parameters<typeof t>[0];
    const label = t(key);
    if (label !== key) return label;
    try {
      return new Intl.DisplayNames([intlLocale], { type: "region" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
}
