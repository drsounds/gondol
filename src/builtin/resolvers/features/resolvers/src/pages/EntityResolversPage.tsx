import { useState } from "react";
import { Alert, Button } from "../../../../../../design-system/bungalow-79d923";
import { useI18n } from "../../../../../../i18n/i18n";
import { ActionMenu } from "../../../../../../entities/ActionMenu";
import { toEntityUri } from "../../../../../../entities/uri";
import { entityKey, findByEntityKey } from "../../../../../../entities/slugs";
import { useEntityModal, useNavigateKeepingSearch } from "../../../../../../navigation/useEntityModal";
import { EmptyState } from "../../../../../../shell/EmptyState";
import { SkeletonTable } from "../../../../../../shell/Skeleton";
import type { AppFeaturePageProps } from "../../../../../../apps/types";
import { missingSecrets, rowResolverKey, useDeleteEntityResolver, useEntityResolvers, useSaveEntityResolver, type EntityResolverRow } from "../../../../../../resolvers/data";
import { useResolverDefinitions } from "../../../../../../resolvers/registry";
import { takePresetResolver } from "../../../../../../resolvers/menu";
import { syncableTypes } from "../../../../../../resolvers/sync";
import { useQueueResolverSync } from "../../../../../../resolvers/syncRun";
import { ResolverSheet, useAppName, useEntityTypeName } from "../../../../components/ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

/**
 * The user's entity resolvers (`/entity-resolvers`): each a resolver some app brings, set up with
 * a name, its API fields and its API keys. `/entity-resolvers/new` and `/entity-resolvers/<key>/edit`
 * are the routed sheets.
 */
export function EntityResolversPage(_props: AppFeaturePageProps) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const definitions = useResolverDefinitions();
  const resolvers = useEntityResolvers();
  const rows = resolvers.data ?? [];
  const modal = useEntityModal("/entity-resolvers");
  const editing = modal.mode === "edit" ? findByEntityKey(rows, modal.id) : undefined;
  const save = useSaveEntityResolver();
  const remove = useDeleteEntityResolver();
  const queueSync = useQueueResolverSync();
  const appName = useAppName();
  const typeName = useEntityTypeName();
  // The kind an app's settings asked for ("Set up"), read once when the create sheet opens.
  const [preset] = useState(() => (modal.mode === "new" ? takePresetResolver() : null));
  const byKey = new Map(definitions.map((d) => [d.key, d]));

  function deleteResolver(row: EntityResolverRow) {
    if (!window.confirm(t("resolvers.confirmDelete", { name: row.name }))) return;
    remove.mutate(row.id, { onSuccess: () => (modal.mode === "edit" ? modal.close() : undefined) });
  }

  return (
    <div className="stack resolvers">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{t("resolvers.title")}</h2>
          <p className="muted">{t("resolvers.intro")}</p>
        </div>
        <div className="row-actions">
          <Button size="sm" variant="outline" onClick={() => go("/entity-resolutions")}>
            {t("resolvers.history")}
          </Button>
          <Button size="sm" tone="primary" onClick={modal.openNew} disabled={!definitions.length}>
            {t("resolvers.add")}
          </Button>
        </div>
      </div>

      {resolvers.error ? <Alert tone="danger">{errorText(resolvers.error)}</Alert> : null}
      {remove.error ? <Alert tone="danger">{errorText(remove.error)}</Alert> : null}
      {queueSync.error ? <Alert tone="danger">{errorText(queueSync.error)}</Alert> : null}
      {queueSync.isSuccess ? <Alert tone="success">{t("resolvers.sync.queued")}</Alert> : null}

      {resolvers.isLoading ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState
          items={t("resolvers.items")}
          description={definitions.length ? undefined : t("resolvers.noneDeclared")}
          actionLabel={definitions.length ? t("resolvers.add") : undefined}
          onAction={definitions.length ? modal.openNew : undefined}
        />
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("resolvers.name")}</th>
              <th>{t("resolvers.kind")}</th>
              <th>{t("resolvers.entityTypes")}</th>
              <th>{t("resolvers.status")}</th>
              <th>{t("resolvers.lastResolved")}</th>
              <th className="action-row-cell" aria-label={t("resolvers.actions")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const definition = byKey.get(rowResolverKey(row));
              const missing = definition ? missingSecrets(definition, row) : [];
              const status = !definition
                ? t("resolvers.unavailable")
                : !row.enabled
                  ? t("resolvers.off")
                  : missing.length
                    ? t("resolvers.needsKey")
                    : t("resolvers.on");
              return (
                <tr key={row.id} className="action-row" onClick={() => modal.openEdit(entityKey(row))}>
                  <td>{row.name}</td>
                  <td className="muted">{definition ? `${appName(definition.appId)} · ${definition.name}` : rowResolverKey(row)}</td>
                  <td className="muted">{(row.entity_types?.length ? row.entity_types : (definition?.entityTypes ?? [])).map(typeName).join(", ") || t("resolvers.allTypes")}</td>
                  <td className="muted">{status}</td>
                  <td className="muted">{row.last_resolved_at ? new Date(row.last_resolved_at).toLocaleString(locale) : "—"}</td>
                  <td className="action-row-cell">
                    <ActionMenu
                      name={row.name}
                      uri={toEntityUri("entity_resolver", row.id)}
                      actions={[
                        { key: "edit", label: t("resolvers.edit"), onSelect: () => modal.openEdit(entityKey(row)) },
                        ...(definition && row.enabled && syncableTypes(row, definition).length
                          ? [{ key: "bulk-sync", label: t("resolvers.sync.now"), aspects: ["configure" as const], onSelect: () => queueSync.mutate(row.id) }]
                          : []),
                        {
                          key: "toggle",
                          label: row.enabled ? t("resolvers.turnOff") : t("resolvers.turnOn"),
                          aspects: ["configure"],
                          onSelect: () => save.mutate({ id: row.id, enabled: !row.enabled }),
                        },
                        { key: "delete", label: t("resolvers.delete"), tone: "danger", onSelect: () => deleteResolver(row) },
                      ]}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {modal.mode === "new" ? <ResolverSheet definitions={definitions} presetKey={preset} onClose={modal.close} /> : null}
      {modal.mode === "edit" && editing ? (
        <ResolverSheet
          row={editing}
          definitions={definitions}
          onClose={modal.close}
          onDelete={() => deleteResolver(editing)}
          deleting={remove.isPending}
        />
      ) : null}
    </div>
  );
}
