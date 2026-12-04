import { useState } from "react";
import { Alert, Checkbox, Select } from "../../../../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../../../../i18n/i18n";
import { ActionMenu } from "../../../../../../entities/ActionMenu";
import { entityViewPath, toEntityUri } from "../../../../../../entities/uri";
import { labelFor, useEntityLabels } from "../../../../../../entities/lookup";
import { useNavigateKeepingSearch } from "../../../../../../navigation/useEntityModal";
import { EmptyState } from "../../../../../../shell/EmptyState";
import { SkeletonTable } from "../../../../../../shell/Skeleton";
import type { AppFeaturePageProps } from "../../../../../../apps/types";
import type { EntityType } from "../../../../../../register";
import { RESOLUTION_STATUSES } from "../../../../../../resolvers/types";
import { useDeleteEntityResolution, useEntityResolutions, type EntityResolutionRow } from "../../../../../../resolvers/data";
import { openResolveSheet } from "../../../../../../resolvers/menu";
import { resolverDefinitionFor } from "../../../../../../resolvers/registry";
import { ResolutionStatusBadge } from "../../../../components/ResolveSheet";
import { useEntityTypeName } from "../../../../components/ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

const entityUriOf = (row: EntityResolutionRow) => toEntityUri(row.entity_type as EntityType, row.entity_id);

/** What a run looked up: its external URI or id. */
function targetText(row: EntityResolutionRow): string {
  if (row.external_id) return `${row.external_id_type === "custom" ? row.external_id_label : row.external_id_type?.toUpperCase()} ${row.external_id}`;
  return row.external_uri ?? "—";
}

/**
 * Every time one of the user's entities was resolved (`/entity-resolutions`), newest first: what
 * it was looked up by, the revision and what changed since the previous one. Opening a row opens
 * the entity's "Resolve…" sheet with its whole history.
 */
export function EntityResolutionsPage(_props: AppFeaturePageProps) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const typeName = useEntityTypeName();
  const [status, setStatus] = useState("");
  const [onlyChanges, setOnlyChanges] = useState(false);
  const history = useEntityResolutions({ limit: 500 });
  const remove = useDeleteEntityResolution();
  const all = history.data ?? [];
  const rows = all.filter((r) => (!status || r.status === status) && (!onlyChanges || r.changed));
  const labels = useEntityLabels(all.map(entityUriOf));

  const nameOf = (row: EntityResolutionRow) => labelFor(labels.data, entityUriOf(row)) ?? typeName(row.entity_type);
  const resolverName = (row: EntityResolutionRow) => resolverDefinitionFor(`${row.app_id}.${row.resolver}`)?.name ?? row.resolver;

  return (
    <div className="stack resolvers">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{t("resolvers.historyTitle")}</h2>
          <p className="muted">{t("resolvers.historyIntro")}</p>
        </div>
      </div>
      <div className="row-actions resolvers__filters">
        <Select label={t("resolvers.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t("resolvers.allStatuses")}</option>
          {RESOLUTION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`resolvers.status.${s}` as MessageKey)}
            </option>
          ))}
        </Select>
        <Checkbox label={t("resolvers.onlyChanges")} checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} />
      </div>

      {history.error ? <Alert tone="danger">{errorText(history.error)}</Alert> : null}
      {remove.error ? <Alert tone="danger">{errorText(remove.error)}</Alert> : null}

      {history.isLoading ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState items={t("resolvers.resolutionItems")} description={all.length ? t("resolvers.noneMatch") : t("resolvers.noHistoryYet")} />
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("resolvers.entity")}</th>
              <th>{t("resolvers.kind")}</th>
              <th>{t("resolvers.revision")}</th>
              <th>{t("resolvers.status")}</th>
              <th>{t("resolvers.changes")}</th>
              <th>{t("resolvers.target")}</th>
              <th>{t("resolvers.resolvedAt")}</th>
              <th className="action-row-cell" aria-label={t("resolvers.actions")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const name = nameOf(row);
              return (
                <tr key={row.id} className="action-row" onClick={() => openResolveSheet({ uri: entityUriOf(row), name })}>
                  <td>{name}</td>
                  <td className="muted">{resolverName(row)}</td>
                  <td>{row.revision}</td>
                  <td>
                    <ResolutionStatusBadge status={row.status} />
                  </td>
                  <td className="muted">{row.changed ? Object.keys(row.changes ?? {}).join(", ") || "—" : t("resolvers.unchanged")}</td>
                  <td className="muted resolvers__mono">{targetText(row)}</td>
                  <td className="muted">{new Date(row.resolved_at).toLocaleString(locale)}</td>
                  <td className="action-row-cell">
                    <ActionMenu
                      name={`${name} · ${resolverName(row)} r${row.revision}`}
                      uri={toEntityUri("entity_resolution", row.id)}
                      actions={[
                        { key: "open", label: t("resolvers.openEntity"), onSelect: () => go(entityViewPath(row.entity_type as EntityType, row.entity_id)) },
                        { key: "resolve", label: t("resolvers.resolveAgain"), onSelect: () => openResolveSheet({ uri: entityUriOf(row), name }) },
                        {
                          key: "delete",
                          label: t("resolvers.delete"),
                          tone: "danger",
                          onSelect: () => {
                            if (window.confirm(t("resolvers.confirmDeleteResolution"))) remove.mutate(row.id);
                          },
                        },
                      ]}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
