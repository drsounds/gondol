import { useEffect, useId, useState } from "react";
import { Button } from "../../../design-system/bungalow-79d923";
import { useI18n } from "../../../i18n/i18n";
import { getLocalizedText } from "../../../apps/types";
import { getServices, useConsent } from "../models";
import { useCountryName } from "./countries";
import { ConsentChoices } from "./ConsentChoices";
import { useInAppLink } from "./links";

/**
 * The cookie notice: shown at the bottom until the user answers for the current policy. "Reject
 * all" and "Accept all" are equally prominent, and "Choose" lets them pick per category. The app
 * renders it in the shell (an overlay widget); a host renders it on screens outside the shell too
 * (sign-in, a public site), so the notice is there from the very first visit.
 */
export function ConsentBanner({ policyPath = "/privacy" }: { policyPath?: string }) {
  const { t, locale } = useI18n();
  const country = useCountryName();
  const consent = useConsent();
  const link = useInAppLink();
  const titleId = useId();
  const [mounted, setMounted] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [choice, setChoice] = useState<Record<string, boolean>>({});

  // The choice lives in localStorage: render nothing on the server and on the first client pass.
  useEffect(() => setMounted(true), []);
  if (!mounted || consent.decided) return null;

  return (
    <section className="consent-banner" role="dialog" aria-modal="false" aria-labelledby={titleId}>
      <div className="consent-banner__body">
        <h2 id={titleId} className="consent-banner__title">
          {t("consent.title")}
        </h2>
        <p className="consent-banner__text">
          {t("consent.body")}{" "}
          <a className="consent-banner__link" {...link(policyPath)}>
            {t("consent.readPolicy")}
          </a>
        </p>
        <details className="consent-banner__services">
          <summary>{t("consent.whoStores")}</summary>
          <p className="consent-banner__text">{t("consent.whoStoresIntro")}</p>
          <ul>
            {getServices().map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                {s.provider && s.provider !== s.name ? ` (${s.provider})` : ""}, {s.countries.map(country).join(", ")}:{" "}
                {getLocalizedText(s.purpose, locale)}
              </li>
            ))}
          </ul>
        </details>
        {choosing ? <ConsentChoices value={choice} onChange={setChoice} /> : null}
      </div>
      <div className="consent-banner__actions">
        {choosing ? (
          <Button type="button" variant="outline" size="sm" onClick={() => consent.set(choice)}>
            {t("consent.save")}
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={() => setChoosing(true)}>
            {t("consent.choose")}
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={consent.rejectAll}>
          {t("consent.rejectAll")}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={consent.acceptAll}>
          {t("consent.acceptAll")}
        </Button>
      </div>
    </section>
  );
}
