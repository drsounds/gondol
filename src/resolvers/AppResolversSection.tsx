import { useMemo } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Badge, Button, Icon, type IconName } from "../design-system/bungalow-79d923";
import { useI18n } from "../i18n/i18n";
import { useActiveBundles } from "../apps/hooks";
import { getLocalizedText } from "../apps/types";
import { entityKey } from "../entities/slugs";
import { closeEditBackTo, useNavigateKeepingSearch } from "../navigation/useEntityModal";
import { missingSecrets, rowResolverKey, useEntityResolvers } from "./data";
import { presetNewResolver } from "./menu";
import { useResolverDefinitions } from "./registry";

/** Whether the resolvers app is on, so its pages (and sheets) exist. */
export function useResolversAppActive(): boolean {
  return useActiveBundles().some((bundle) => bundle.id === "resolvers");
}

/** Whether an app declares resolvers the user can set up (for AppSettingsPanel's list of apps). */
export function useAppsWithResolvers(): Set<string> {
  const definitions = useResolverDefinitions();
  const active = useResolversAppActive();
  return useMemo(() => new Set(active ? definitions.map((d) => d.appId) : []), [active, definitions]);
}

/**
 * The resolvers an app brings, in its settings (Account › App settings): each with the user's set-up
 * `entity_resolvers` of that kind (opening their routed edit sheet) and "Set up" (the create sheet,
 * starting with that kind). The sheets close back here.
 */
export function AppResolversSection({ appId }: { appId: string }) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = useResolversAppActive();
  const definitions = useResolverDefinitions().filter((d) => d.appId === appId);
  const rows = useEntityResolvers(active && definitions.length > 0);
  if (!active || !definitions.length) return null;

  const open = (path: string) => {
    closeEditBackTo(path, pathname);
    go(path);
  };

  return (
    <section className="app-settings__section">
      <p className="form-section-title">{t("resolvers.sectionTitle")}</p>
      <p className="muted">{t("resolvers.sectionIntro")}</p>
      <ul className="app-settings__menu">
        {definitions.map((definition) => {
          const own = (rows.data ?? []).filter((row) => rowResolverKey(row) === definition.key);
          return (
            <li key={definition.key} className="app-settings__resolver">
              <div className="app-settings__row app-settings__row--static">
                <Icon name={(definition.iconName ?? "magnet") as IconName} className="app-settings__row-icon" />
                <span className="app-settings__row-text">
                  <span className="app-settings__row-title">{definition.name}</span>
                  {definition.description ? <span className="app-settings__row-hint">{getLocalizedText(definition.description, locale)}</span> : null}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    presetNewResolver(definition.key);
                    open("/entity-resolvers/new");
                  }}
                >
                  {t("resolvers.setUp")}
                </Button>
              </div>
              {own.map((row) => {
                const missing = missingSecrets(definition, row);
                return (
                  <button key={row.id} type="button" className="app-settings__row app-settings__row--nested" onClick={() => open(`/entity-resolvers/${entityKey(row)}/edit`)}>
                    <span className="app-settings__row-text">
                      <span className="app-settings__row-title">{row.name}</span>
                    </span>
                    {!row.enabled ? <Badge>{t("resolvers.off")}</Badge> : missing.length ? <Badge tone="warning">{t("resolvers.needsKey")}</Badge> : <Badge tone="success">{t("resolvers.on")}</Badge>}
                    <span className="app-settings__chevron" aria-hidden="true">›</span>
                  </button>
                );
              })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
