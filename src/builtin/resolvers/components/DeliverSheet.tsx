import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button } from "../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../i18n/i18n";
import { EntitySheet } from "../../../entities/EntitySheet";
import { entityExtensions } from "../../../entities/extensions";
import { canonicalEntityUri } from "../../../entities/lookup";
import { parseEntityUri } from "../../../entities/uri";
import { useNavigateKeepingSearch } from "../../../navigation/useEntityModal";
import { getLocalizedText } from "../../../apps/types";
import type { ManifestResolverEndpoint } from "../../../apps/manifest";
import { rowResolverKey, type EntityResolverRow } from "../../../resolvers/data";
import {
  collectPackage,
  deliveryDestinations,
  deliveryEndpointUrl,
  liveDeliveries,
  packageHash,
  useCreateDeliveryKey,
  useDeleteEntityDelivery,
  useEntityDeliveries,
  useEntityDeliveryEndpoints,
  useRunEntityDelivery,
  useSetDeliveryEndpoint,
  useWithdrawEntityDelivery,
  type DeliveredFileStatus,
  type EntityDeliveryEndpointRow,
  type EntityDeliveryRow,
} from "../../../resolvers/delivery";
import { closeDeliverSheet, useApplicableDeliverers, useDeliverSheetEntity, type ResolveSheetEntity } from "../../../resolvers/menu";
import { resolverDefinitionFor } from "../../../resolvers/registry";
import type { ResolverDefinition, ResolverEntity, ResolverExternalRefs } from "../../../resolvers/types";
import { formatResolvedValue } from "./ResolveSheet";
import { useEntityTypeName } from "./ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

const EMPTY_REFS: ResolverExternalRefs = { ids: [], uris: [] };

/** The status of a delivery as a badge. */
export function DeliveryStatusBadge({ status }: { status: EntityDeliveryRow["status"] }) {
  const { t } = useI18n();
  const tone = status === "delivered" ? "success" : status === "failed" ? "danger" : status === "delivering" ? "info" : "default";
  return <Badge tone={tone}>{t(`resolvers.delivery.status.${status}` as MessageKey)}</Badge>;
}

const FILE_TONES: Record<DeliveredFileStatus, "success" | "info" | "default" | "danger"> = {
  pending: "default",
  sent: "success",
  published: "info",
  skipped: "default",
  failed: "danger",
};

const fileSize = (bytes: number | undefined) =>
  bytes === undefined ? null : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;

/** Where a delivery went: the endpoint's name, or "Sent to the source". */
export function useDestinationName(): (definition: ResolverDefinition | null, endpoint: string) => string {
  const { t, locale } = useI18n();
  return (definition, endpoint) => {
    if (!endpoint) return t("resolvers.delivery.toSource");
    const found = definition?.endpoints?.find((e) => e.id === endpoint);
    return found ? getLocalizedText(found.name, locale) : endpoint;
  };
}

/** What was delivered and what changed, for a sheet's preview pane. */
export function DeliveryPreview({ delivery, kindLabel }: { delivery: EntityDeliveryRow | undefined; kindLabel: string }) {
  const { t, locale } = useI18n();
  if (!delivery) {
    return (
      <div className="entity-preview">
        <span className="entity-preview__kind">{kindLabel}</span>
        <span className="entity-preview__label">{t("resolvers.delivery.notYet")}</span>
      </div>
    );
  }
  const entries = Object.entries(delivery.data ?? {});
  const changed = Object.keys(delivery.changes ?? {});
  const externals = [...(delivery.external_uris ?? []).map((u) => [u.type, u.value] as const), ...(delivery.external_ids ?? []).map((i) => [i.label || i.type.toUpperCase(), i.value] as const)];
  return (
    <div className="entity-preview">
      <span className="entity-preview__kind">{kindLabel}</span>
      <span className="entity-preview__label">{delivery.title || t("resolvers.untitled")}</span>
      <p className="muted">{t("resolvers.revisionOn", { revision: delivery.revision, date: new Date(delivery.delivered_at ?? delivery.started_at).toLocaleString(locale) })}</p>
      {delivery.error ? <p className="muted">{delivery.error}</p> : null}
      {delivery.external_uri ? <p className="muted resolvers__mono">{delivery.external_uri}</p> : null}
      {changed.length && delivery.revision > 1 ? <p className="muted">{`${t("resolvers.changes")}: ${changed.join(", ")}`}</p> : null}
      {externals.length ? (
        <dl className="entity-preview__meta">
          {externals.map(([label, value]) => (
            <div key={`${label}:${value}`}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {delivery.files.length ? (
        <>
          <p className="form-section-title">{t("resolvers.delivery.files")}</p>
          <ul className="resolvers__related" data-row-list="off">
            {delivery.files.map((file) => (
              <li key={file.key} className="resolvers__related-item">
                <span className="resolvers__target-text">
                  <span className="resolvers__target-title">{file.name}</span>
                  <span className="muted">{[file.role, fileSize(file.bytes ?? file.sizeBytes), file.externalId, file.httpStatus].filter(Boolean).join(" · ")}</span>
                  {file.error ? <span className="muted resolvers__mono">{file.error}</span> : null}
                </span>
                <Badge tone={FILE_TONES[file.status] ?? "default"}>{t(`resolvers.delivery.file.${file.status}` as MessageKey)}</Badge>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {entries.length ? (
        <>
          <p className="form-section-title">{t("resolvers.delivery.data")}</p>
          <dl className="entity-preview__meta">
            {entries.slice(0, 24).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{formatResolvedValue(value)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
    </div>
  );
}

/** One of the entity's endpoint addresses: copy it, switch it off, and make its access key. */
function EndpointCard({ row, name }: { row: EntityDeliveryEndpointRow; name: string }) {
  const { t, locale } = useI18n();
  const set = useSetDeliveryEndpoint();
  const createKey = useCreateDeliveryKey();
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const url = deliveryEndpointUrl(row.token);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => setCopied(text));

  async function newKey() {
    if (row.key_created_at && !window.confirm(t("resolvers.delivery.confirmNewKey"))) return;
    try {
      setKey(await createKey.mutateAsync(row.id));
    } catch {
      // Shown below.
    }
  }

  return (
    <li className="stack">
      <div className="row-actions">
        <strong>{name}</strong>
        <Badge tone={row.access === "public" ? "info" : "warning"}>{t(`resolvers.delivery.access.${row.access}` as MessageKey)}</Badge>
        {row.enabled ? null : <Badge tone="default">{t("resolvers.delivery.off")}</Badge>}
      </div>
      <span className="muted resolvers__mono">{url}</span>
      <span className="muted">
        {row.last_fetched_at
          ? t("resolvers.delivery.fetched", { count: row.fetch_count, date: new Date(row.last_fetched_at).toLocaleString(locale) })
          : t("resolvers.delivery.neverFetched")}
      </span>
      {row.access === "protected" && !row.key_created_at ? <span className="muted">{t("resolvers.delivery.needsKey")}</span> : null}
      {key ? (
        <Alert tone="success">
          {t("resolvers.delivery.keyOnce")} <span className="resolvers__mono">{key}</span>
        </Alert>
      ) : null}
      {set.error || createKey.error ? <Alert tone="danger">{errorText(set.error ?? createKey.error)}</Alert> : null}
      <div className="row-actions">
        <Button type="button" size="sm" variant="outline" onClick={() => copy(url)}>
          {copied === url ? t("resolvers.delivery.copied") : t("resolvers.delivery.copyAddress")}
        </Button>
        {row.access === "protected" ? (
          <Button type="button" size="sm" variant="outline" onClick={() => void newKey()} disabled={createKey.isPending}>
            {row.key_created_at ? t("resolvers.delivery.replaceKey") : t("resolvers.delivery.createKey")}
          </Button>
        ) : null}
        {key ? (
          <Button type="button" size="sm" variant="outline" onClick={() => copy(key)}>
            {copied === key ? t("resolvers.delivery.copied") : t("resolvers.delivery.copyKey")}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={() => set.mutate({ id: row.id, enabled: !row.enabled })} disabled={set.isPending}>
          {row.enabled ? t("resolvers.turnOff") : t("resolvers.turnOn")}
        </Button>
      </div>
    </li>
  );
}

interface Choice {
  row: EntityResolverRow;
  definition: ResolverDefinition;
  endpoint: ManifestResolverEndpoint | null;
  key: string;
}

/** The "Deliver…" sheet, drawn over every page (the resolvers app's overlay widget). */
export function DeliverSheetHost() {
  const entity = useDeliverSheetEntity();
  return entity ? <DeliverSheet key={entity.uri} entity={entity} onClose={closeDeliverSheet} /> : null;
}

/**
 * Delivers an entity upstream with the user's resolvers that take its type: one row per resolver
 * and destination (the source, or one of its endpoints), the addresses it is published at, and the
 * history of deliveries with what each sent. A transient action sheet, like "Resolve…"; the history
 * has its own page at /entity-deliveries.
 */
export function DeliverSheet({ entity, onClose }: { entity: ResolveSheetEntity; onClose: () => void }) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const typeName = useEntityTypeName();
  const destinationName = useDestinationName();
  const canonical = useQuery({ queryKey: ["gondol", "resolvers", "canonical", entity.uri], queryFn: () => canonicalEntityUri(entity.uri), staleTime: Infinity });
  const parsed = canonical.data ? parseEntityUri(canonical.data) : null;
  const type = parsed?.entityType ?? parseEntityUri(entity.uri)?.entityType ?? null;
  const deliveryEntity: ResolverEntity | null = parsed && canonical.data ? { uri: canonical.data, type: parsed.entityType, id: parsed.entityId, name: entity.name } : null;
  const refsQuery = entityExtensions().useExternalRefs(canonical.data ?? undefined);
  const refs = refsQuery.data ?? EMPTY_REFS;
  const applicable = useApplicableDeliverers(type);
  const history = useEntityDeliveries({ entityType: type ?? undefined, entityId: parsed?.entityId, limit: 100 }, !!parsed);
  const endpoints = useEntityDeliveryEndpoints(parsed?.entityType, parsed?.entityId);
  // What would be delivered now, to say what goes and whether it changed.
  const pack = useQuery({
    queryKey: ["gondol", "resolvers", "package", canonical.data ?? null],
    enabled: !!deliveryEntity,
    staleTime: 0,
    meta: { persist: false },
    queryFn: async () => {
      const collected = await collectPackage(deliveryEntity!);
      return { collected, hash: await packageHash(collected) };
    },
  });
  const run = useRunEntityDelivery();
  const withdraw = useWithdrawEntityDelivery();
  const remove = useDeleteEntityDelivery();
  const [running, setRunning] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const rows = history.data ?? [];
  const live = liveDeliveries(rows);
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0];
  const choices: Choice[] = applicable.flatMap(({ row, definition }) =>
    deliveryDestinations(definition).map((endpoint) => ({ row, definition, endpoint, key: `${row.id}|${endpoint?.id ?? ""}` })),
  );
  const definitionOf = (delivery: { app_id: string; resolver: string }) => resolverDefinitionFor(`${delivery.app_id}.${delivery.resolver}`);
  const resolverName = (delivery: EntityDeliveryRow) => definitionOf(delivery)?.name ?? delivery.resolver;
  const liveFor = (choice: Choice) => live.find((d) => d.app_id === choice.row.app_id && d.resolver === choice.row.resolver && d.endpoint === (choice.endpoint?.id ?? ""));

  const knownUris = new Set(refs.uris.map((u) => u.value.trim().toLowerCase()));
  const knownIds = new Set(refs.ids.map((i) => `${i.type}:${i.label}:${i.value}`.toLowerCase()));
  const given: ResolverExternalRefs = {
    uris: (selected?.external_uris ?? []).filter((u) => !knownUris.has(u.value.trim().toLowerCase())),
    ids: (selected?.external_ids ?? []).map((i) => ({ ...i, label: i.label ?? "" })).filter((i) => !knownIds.has(`${i.type}:${i.label}:${i.value}`.toLowerCase())),
  };

  async function deliver(choice: Choice) {
    if (!deliveryEntity) return;
    setRunning(choice.key);
    try {
      const saved = await run.mutateAsync({ row: choice.row, entity: deliveryEntity, endpoint: choice.endpoint?.id ?? null });
      setSelectedId(saved.id);
    } catch {
      // Shown above the destinations.
    }
    setRunning(null);
    void pack.refetch();
  }

  async function addGiven() {
    setAddError(null);
    try {
      await refsQuery.add?.(given);
    } catch (error) {
      setAddError(errorText(error));
    }
  }

  const failure = run.error ?? withdraw.error ?? remove.error ?? pack.error;

  return (
    <EntitySheet
      title={t("resolvers.delivery.title", { name: entity.name })}
      subtitle={type ? typeName(type) : undefined}
      onClose={onClose}
      closeLabel={t("resolvers.close")}
      ariaLabel={t("resolvers.delivery.title", { name: entity.name })}
      preview={<DeliveryPreview delivery={selected} kindLabel={selected ? resolverName(selected) : t("resolvers.delivery.one")} />}
      footer={
        <div className="form-actions">
          <div className="form-actions__secondary">
            <Button type="button" variant="outline" tone="default" onClick={onClose}>
              {t("resolvers.close")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                onClose();
                go("/entity-resolvers");
              }}
            >
              {t("resolvers.manage")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="stack">
        {failure ? <Alert tone="danger">{errorText(failure)}</Alert> : null}
        <section className="stack">
          <p className="form-section-title">{t("resolvers.delivery.destinations")}</p>
          {pack.data ? (
            <p className="muted">{t("resolvers.delivery.contents", { fields: Object.keys(pack.data.collected.data).length, files: pack.data.collected.files.length })}</p>
          ) : null}
          {!choices.length ? <p className="muted">{t("resolvers.delivery.noResolvers")}</p> : null}
          <ul className="resolvers__targets" data-row-list="off">
            {choices.map((choice) => {
              const sent = liveFor(choice);
              const upToDate = !!sent && sent.package_hash === pack.data?.hash;
              return (
                <li key={choice.key} className="resolvers__target">
                  <span className="resolvers__target-text">
                    <span className="resolvers__target-title">{choice.row.name}</span>
                    <span className="muted">{destinationName(choice.definition, choice.endpoint?.id ?? "")}</span>
                    <span className="muted">
                      {sent
                        ? t("resolvers.delivery.last", { revision: sent.revision, date: new Date(sent.delivered_at!).toLocaleString(locale) })
                        : t("resolvers.delivery.never")}
                    </span>
                  </span>
                  {sent && pack.data ? (
                    <Badge tone={upToDate ? "success" : "warning"}>{upToDate ? t("resolvers.delivery.upToDate") : t("resolvers.delivery.outOfDate")}</Badge>
                  ) : null}
                  <Button type="button" size="sm" variant="outline" disabled={!!running || !pack.data} onClick={() => void deliver(choice)}>
                    {running === choice.key
                      ? t("resolvers.delivery.delivering")
                      : choice.endpoint
                        ? t("resolvers.delivery.publish")
                        : t("resolvers.delivery.send")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>

        {endpoints.data?.length ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.delivery.endpoints")}</p>
            <ul className="resolvers__syncs" data-row-list="off">
              {endpoints.data.map((endpoint) => {
                const owner = applicable.find((a) => a.row.id === endpoint.resolver_id);
                return (
                  <EndpointCard
                    key={endpoint.id}
                    row={endpoint}
                    name={[owner?.row.name, destinationName(owner?.definition ?? null, endpoint.endpoint)].filter(Boolean).join(" · ")}
                  />
                );
              })}
            </ul>
          </section>
        ) : null}

        {given.ids.length + given.uris.length > 0 ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.delivery.given")}</p>
            <ul className="resolvers__discovered">
              {given.uris.map((u) => (
                <li key={`u:${u.value}`}>
                  <span className="muted">{u.type}</span> <span className="resolvers__mono">{u.value}</span>
                </li>
              ))}
              {given.ids.map((i) => (
                <li key={`i:${i.type}:${i.value}`}>
                  <span className="muted">{i.type === "custom" ? i.label : i.type.toUpperCase()}</span> <span className="resolvers__mono">{i.value}</span>
                </li>
              ))}
            </ul>
            {addError ? <Alert tone="danger">{addError}</Alert> : null}
            {refsQuery.add ? (
              <div>
                <Button type="button" size="sm" variant="outline" onClick={() => void addGiven()}>
                  {t("resolvers.addDiscovered")}
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="stack">
          <p className="form-section-title">{t("resolvers.history")}</p>
          {!rows.length ? (
            <p className="muted">{t("resolvers.delivery.noHistory")}</p>
          ) : (
            <table className="data-table resolvers__history">
              <thead>
                <tr>
                  <th>{t("resolvers.delivery.startedAt")}</th>
                  <th>{t("resolvers.kind")}</th>
                  <th>{t("resolvers.delivery.destination")}</th>
                  <th>{t("resolvers.revision")}</th>
                  <th>{t("resolvers.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((delivery) => (
                  <tr key={delivery.id} className="clickable-row" aria-selected={delivery.id === selected?.id} onClick={() => setSelectedId(delivery.id)}>
                    <td>{new Date(delivery.started_at).toLocaleString(locale)}</td>
                    <td className="muted">{resolverName(delivery)}</td>
                    <td className="muted">{destinationName(definitionOf(delivery), delivery.endpoint)}</td>
                    <td>{delivery.revision || "—"}</td>
                    <td>
                      <DeliveryStatusBadge status={delivery.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {selected ? (
            <div className="row-actions">
              {selected.status === "delivered" && selected.resolver_id && applicable.some((a) => rowResolverKey(a.row) === `${selected.app_id}.${selected.resolver}`) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={withdraw.isPending}
                  onClick={() => {
                    if (window.confirm(t("resolvers.delivery.confirmWithdraw"))) withdraw.mutate(selected);
                  }}
                >
                  {t("resolvers.delivery.withdraw")}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(t("resolvers.delivery.confirmDelete"))) remove.mutate(selected.id);
                }}
              >
                {t("resolvers.delete")}
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </EntitySheet>
  );
}
