import { useState } from "react";
import { Alert, Select } from "../../../../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../../../../i18n/i18n";
import { ActionMenu } from "../../../../../../entities/ActionMenu";
import { entityViewPath, toEntityUri } from "../../../../../../entities/uri";
import { labelFor, useEntityLabels } from "../../../../../../entities/lookup";
import { useNavigateKeepingSearch } from "../../../../../../navigation/useEntityModal";
import { EmptyState } from "../../../../../../shell/EmptyState";
import { SkeletonTable } from "../../../../../../shell/Skeleton";
import type { AppFeaturePageProps } from "../../../../../../apps/types";
import type { EntityType } from "../../../../../../register";
import { DELIVERY_STATUSES, useDeleteEntityDelivery, useEntityDeliveries, useWithdrawEntityDelivery, type EntityDeliveryRow } from "../../../../../../resolvers/delivery";
import { openDeliverSheet } from "../../../../../../resolvers/menu";
import { resolverDefinitionFor } from "../../../../../../resolvers/registry";
import { DeliveryStatusBadge, useDestinationName } from "../../../../components/DeliverSheet";
import { useEntityTypeName } from "../../../../components/ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

const entityUriOf = (row: EntityDeliveryRow) => toEntityUri(row.entity_type as EntityType, row.entity_id);

/**
 * Everything the user has delivered upstream (`/entity-deliveries`), newest first: with which
 * resolver, where to, how many files and the revision. Opening a row opens the entity's "Deliver…"
 * sheet with its whole history.
 */
export function EntityDeliveriesPage(_props: AppFeaturePageProps) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const typeName = useEntityTypeName();
  const destinationName = useDestinationName();
  const [status, setStatus] = useState("");
  const history = useEntityDeliveries({ limit: 500 });
  const remove = useDeleteEntityDelivery();
  const withdraw = useWithdrawEntityDelivery();
  const all = history.data ?? [];
  const rows = all.filter((r) => !status || r.status === status);
  const labels = useEntityLabels(all.map(entityUriOf));

  const nameOf = (row: EntityDeliveryRow) => labelFor(labels.data, entityUriOf(row)) ?? row.title ?? typeName(row.entity_type);
  const definitionOf = (row: EntityDeliveryRow) => resolverDefinitionFor(`${row.app_id}.${row.resolver}`);
  const failure = history.error ?? remove.error ?? withdraw.error;

  return (
    <div className="stack resolvers">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{t("resolvers.delivery.pageTitle")}</h2>
          <p className="muted">{t("resolvers.delivery.pageIntro")}</p>
        </div>
      </div>
      <div className="row-actions resolvers__filters">
        <Select label={t("resolvers.status")} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t("resolvers.allStatuses")}</option>
          {DELIVERY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`resolvers.delivery.status.${s}` as MessageKey)}
            </option>
          ))}
        </Select>
      </div>

      {failure ? <Alert tone="danger">{errorText(failure)}</Alert> : null}

      {history.isLoading ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState items={t("resolvers.delivery.items")} description={all.length ? t("resolvers.delivery.noneMatch") : t("resolvers.delivery.noneYet")} />
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("resolvers.entity")}</th>
              <th>{t("resolvers.kind")}</th>
              <th>{t("resolvers.delivery.destination")}</th>
              <th>{t("resolvers.revision")}</th>
              <th>{t("resolvers.status")}</th>
              <th>{t("resolvers.delivery.files")}</th>
              <th>{t("resolvers.delivery.startedAt")}</th>
              <th className="action-row-cell" aria-label={t("resolvers.actions")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const name = nameOf(row);
              const definition = definitionOf(row);
              const resolver = definition?.name ?? row.resolver;
              return (
                <tr key={row.id} className="action-row" onClick={() => openDeliverSheet({ uri: entityUriOf(row), name })}>
                  <td>{name}</td>
                  <td className="muted">{resolver}</td>
                  <td className="muted">{destinationName(definition, row.endpoint)}</td>
                  <td>{row.revision || "—"}</td>
                  <td>
                    <DeliveryStatusBadge status={row.status} />
                  </td>
                  <td className="muted">{row.files.length}</td>
                  <td className="muted">{new Date(row.started_at).toLocaleString(locale)}</td>
                  <td className="action-row-cell">
                    <ActionMenu
                      name={`${name} · ${resolver}`}
                      uri={toEntityUri("entity_delivery", row.id)}
                      actions={[
                        { key: "open", label: t("resolvers.openEntity"), onSelect: () => go(entityViewPath(row.entity_type as EntityType, row.entity_id)) },
                        { key: "deliver", label: t("resolvers.delivery.action"), onSelect: () => openDeliverSheet({ uri: entityUriOf(row), name }) },
                        ...(row.status === "delivered" && row.resolver_id
                          ? [
                              {
                                key: "withdraw",
                                label: t("resolvers.delivery.withdraw"),
                                tone: "danger" as const,
                                onSelect: () => {
                                  if (window.confirm(t("resolvers.delivery.confirmWithdraw"))) withdraw.mutate(row);
                                },
                              },
                            ]
                          : []),
                        {
                          key: "delete",
                          label: t("resolvers.delete"),
                          tone: "danger",
                          onSelect: () => {
                            if (window.confirm(t("resolvers.delivery.confirmDelete"))) remove.mutate(row.id);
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
