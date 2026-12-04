import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button } from "../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../i18n/i18n";
import { EntitySheet } from "../../../entities/EntitySheet";
import { entityExtensions } from "../../../entities/extensions";
import { canonicalEntityUri } from "../../../entities/lookup";
import { entityViewPath, parseEntityUri } from "../../../entities/uri";
import type { EntityType } from "../../../register";
import { useNavigateKeepingSearch } from "../../../navigation/useEntityModal";
import {
  rowResolverKey,
  useEntityResolutions,
  useRunEntityResolution,
  useSyncEntityResolution,
  type EntityResolutionRow,
  type EntityResolverRow,
} from "../../../resolvers/data";
import { closeResolveSheet, useApplicableResolvers, useResolveSheetEntity, type ResolveSheetEntity } from "../../../resolvers/menu";
import { resolverService } from "../../../resolvers/registry";
import {
  targetKey,
  type RelatedSyncAction,
  type ResolutionTarget,
  type ResolverRelated,
  type ResolverSyncedItem,
  type ResolverDefinition,
  type ResolverEntity,
  type ResolverExternalRefs,
} from "../../../resolvers/types";
import { useAppName, useEntityTypeName } from "./ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

const EMPTY_REFS: ResolverExternalRefs = { ids: [], uris: [] };

/** A value of a resolution's data, short enough for one line. */
export function formatResolvedValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v === "string" || typeof v === "number")) return value.join(", ");
  const text = JSON.stringify(value);
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/** The status of a run as a badge. */
export function ResolutionStatusBadge({ status }: { status: EntityResolutionRow["status"] }) {
  const { t } = useI18n();
  const tone = status === "resolved" ? "success" : status === "not_found" ? "warning" : "danger";
  return <Badge tone={tone}>{t(`resolvers.status.${status}` as MessageKey)}</Badge>;
}

/** "4 related · 2 created · 2 linked" for a run. */
function relatedSummary(resolution: EntityResolutionRow, t: ReturnType<typeof useI18n>["t"]): string {
  const counts = new Map<RelatedSyncAction, number>();
  for (const item of resolution.synced ?? []) counts.set(item.action, (counts.get(item.action) ?? 0) + 1);
  const parts = [`${resolution.related?.length ?? 0} ${t("resolvers.related").toLowerCase()}`];
  if (!resolution.synced) parts.push(t("resolvers.notSynced").toLowerCase());
  for (const [action, count] of counts) parts.push(`${count} ${t(`resolvers.sync.${action}` as MessageKey).toLowerCase()}`);
  return parts.join(" · ");
}

/** The resolution's data and what changed, for a sheet's preview pane. */
export function ResolutionPreview({ resolution, kindLabel }: { resolution: EntityResolutionRow | undefined; kindLabel: string }) {
  const { t, locale } = useI18n();
  if (!resolution) {
    return (
      <div className="entity-preview">
        <span className="entity-preview__kind">{kindLabel}</span>
        <span className="entity-preview__label">{t("resolvers.notResolvedYet")}</span>
      </div>
    );
  }
  const entries = Object.entries(resolution.data ?? {});
  const changes = Object.entries(resolution.changes ?? {});
  return (
    <div className="entity-preview">
      <span className="entity-preview__kind">{kindLabel}</span>
      <span className="entity-preview__label">{resolution.title || resolution.external_uri || t("resolvers.untitled")}</span>
      <p className="muted">
        {t("resolvers.revisionOn", { revision: resolution.revision, date: new Date(resolution.resolved_at).toLocaleString(locale) })}
      </p>
      {resolution.error ? <p className="muted">{resolution.error}</p> : null}
      {resolution.related?.length ? <p className="muted">{relatedSummary(resolution, t)}</p> : null}
      {entries.length ? (
        <dl className="entity-preview__meta">
          {entries.slice(0, 24).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{formatResolvedValue(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {changes.length ? (
        <>
          <p className="form-section-title">{t("resolvers.changes")}</p>
          <dl className="entity-preview__meta">
            {changes.slice(0, 24).map(([key, change]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>
                  {"from" in change ? <s>{formatResolvedValue(change.from)}</s> : null} {"to" in change ? formatResolvedValue(change.to) : t("resolvers.removed")}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
    </div>
  );
}

/** The external ids and URIs a run found that the entity doesn't have yet. */
function newDiscoveries(resolution: EntityResolutionRow | undefined, refs: ResolverExternalRefs): ResolverExternalRefs {
  const found = resolution?.discovered;
  if (!found) return EMPTY_REFS;
  const uris = new Set(refs.uris.map((u) => u.value.trim().toLowerCase()));
  const ids = new Set(refs.ids.map((i) => `${i.type}:${i.label}:${i.value}`.toLowerCase()));
  return {
    uris: (found.uris ?? []).filter((u) => u?.value && !uris.has(u.value.trim().toLowerCase())),
    ids: (found.ids ?? []).filter((i) => i?.value && !ids.has(`${i.type}:${i.label ?? ""}:${i.value}`.toLowerCase())).map((i) => ({ ...i, label: i.label ?? "" })),
  };
}

const SYNC_TONES: Record<RelatedSyncAction, "success" | "info" | "default" | "warning" | "danger"> = {
  created: "success",
  linked: "info",
  kept: "default",
  skipped: "warning",
  failed: "danger",
};

/** A run's related entities with what syncing them did (or nothing yet). */
function relatedRows(resolution: EntityResolutionRow | undefined): { item: ResolverRelated; synced?: ResolverSyncedItem }[] {
  const related = resolution?.related ?? [];
  return related.map((item, index) => ({
    item,
    synced: resolution?.synced?.[index],
  }));
}

/** What syncing a run's related entities did: the role and name, a badge per item and its entity. */
export function RelatedSyncList({ resolution, onOpen }: { resolution: EntityResolutionRow; onOpen?: (uri: string) => void }) {
  const { t } = useI18n();
  const rows = relatedRows(resolution);
  if (!rows.length) return null;
  return (
    <ul className="resolvers__related" data-row-list="off">
      {rows.map(({ item, synced }, index) => {
        const uri = synced?.uri;
        return (
          <li key={`${index}:${item.name}`} className="resolvers__related-item">
            <span className="resolvers__target-text">
              {uri && onOpen ? (
                <button type="button" className="resolvers__link" onClick={() => onOpen(uri)}>
                  {item.name}
                </button>
              ) : (
                <span className="resolvers__target-title">{item.name}</span>
              )}
              <span className="muted">{[item.role, item.kind, ...(item.uris ?? []).map((u) => u.type)].filter(Boolean).join(" · ")}</span>
              {synced?.message ? <span className="muted resolvers__mono">{synced.message}</span> : null}
            </span>
            {synced ? (
              <Badge tone={SYNC_TONES[synced.action] ?? "default"}>{t(`resolvers.sync.${synced.action}` as MessageKey)}</Badge>
            ) : (
              <Badge tone="default">{t("resolvers.notSynced")}</Badge>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface TargetRow {
  row: EntityResolverRow;
  definition: ResolverDefinition;
  target: ResolutionTarget;
  key: string;
}

/** The "Resolve…" sheet, drawn over every page (the resolvers app's overlay widget). */
export function ResolveSheetHost() {
  const entity = useResolveSheetEntity();
  return entity ? <ResolveSheet key={entity.uri} entity={entity} onClose={closeResolveSheet} /> : null;
}

/**
 * Looks an entity up with the user's resolvers that run on its type, through its external URIs
 * and ids: one row per resolver and target, with the last run's status, and the entity's history
 * of runs (newest first) with what each found and changed. A transient action sheet (no route),
 * like "Add to playlist…"; the history has its own page at /entity-resolutions.
 */
export function ResolveSheet({ entity, onClose }: { entity: ResolveSheetEntity; onClose: () => void }) {
  const { t, locale } = useI18n();
  const go = useNavigateKeepingSearch();
  const appName = useAppName();
  const typeName = useEntityTypeName();
  const canonical = useQuery({ queryKey: ["gondol", "resolvers", "canonical", entity.uri], queryFn: () => canonicalEntityUri(entity.uri), staleTime: Infinity });
  const parsed = parseEntityUri(canonical.data ?? entity.uri);
  const type = parsed?.entityType ?? null;
  const refsQuery = entityExtensions().useExternalRefs(canonical.data ?? undefined);
  const refs = refsQuery.data ?? EMPTY_REFS;
  const applicable = useApplicableResolvers(type);
  const history = useEntityResolutions({ entityType: type ?? undefined, entityId: parsed?.entityId, limit: 100 }, !!parsed && !!canonical.data);
  const run = useRunEntityResolution();
  const sync = useSyncEntityResolution();
  const [running, setRunning] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const resolverEntity: ResolverEntity | null = parsed && canonical.data ? { uri: canonical.data, type: parsed.entityType, id: parsed.entityId, name: entity.name } : null;

  const targets: TargetRow[] = useMemo(() => {
    if (!resolverEntity) return [];
    return applicable.flatMap(({ row, definition }) => {
      const service = resolverService(definition.key);
      return (service?.targets(resolverEntity, refs) ?? []).map((target) => ({ row, definition, target, key: `${row.id}|${targetKey(target)}` }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicable, refs, resolverEntity?.uri]);

  const rows = history.data ?? [];
  const latestFor = (target: TargetRow) =>
    rows.find((r) => r.app_id === target.row.app_id && r.resolver === target.row.resolver && r.target_key === targetKey(target.target));
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0];
  const discoveries = newDiscoveries(selected, refs);
  const definitionName = (r: EntityResolutionRow) => applicable.find((a) => rowResolverKey(a.row) === `${r.app_id}.${r.resolver}`)?.definition.name ?? r.resolver;

  async function resolve(list: TargetRow[]) {
    if (!resolverEntity) return;
    for (const target of list) {
      setRunning(target.key);
      try {
        const saved = await run.mutateAsync({ row: target.row, entity: resolverEntity, target: target.target, refs });
        setSelectedId(saved.id);
      } catch {
        // The error shows under the targets; carry on with the next one.
      }
    }
    setRunning(null);
  }

  async function syncSelected() {
    if (!resolverEntity || !selected) return;
    try {
      await sync.mutateAsync({ resolution: selected, entity: resolverEntity });
    } catch {
      // Shown under the related entities.
    }
  }

  function openUri(uri: string) {
    const target = parseEntityUri(uri);
    if (!target) return;
    onClose();
    go(entityViewPath(target.entityType as EntityType, target.entityId));
  }

  async function addDiscoveries() {
    if (!refsQuery.add) return;
    setAdding(true);
    setAddError(null);
    try {
      await refsQuery.add(discoveries);
    } catch (error) {
      setAddError(errorText(error));
    } finally {
      setAdding(false);
    }
  }

  return (
    <EntitySheet
      title={t("resolvers.resolveTitle", { name: entity.name })}
      subtitle={type ? typeName(type) : undefined}
      onClose={onClose}
      closeLabel={t("resolvers.close")}
      ariaLabel={t("resolvers.resolveTitle", { name: entity.name })}
      preview={<ResolutionPreview resolution={selected} kindLabel={selected ? definitionName(selected) : t("resolvers.resolution")} />}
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
          <Button type="button" tone="primary" disabled={!targets.length || !!running} onClick={() => void resolve(targets)}>
            {running ? t("resolvers.resolving") : t("resolvers.resolveAll")}
          </Button>
        </div>
      }
    >
      <div className="stack">
        {run.error ? <Alert tone="danger">{errorText(run.error)}</Alert> : null}
        <section className="stack">
          <p className="form-section-title">{t("resolvers.targets")}</p>
          {refsQuery.isLoading || canonical.isLoading ? (
            <p className="muted">…</p>
          ) : !targets.length ? (
            <p className="muted">{t("resolvers.noTargets")}</p>
          ) : (
            <ul className="resolvers__targets" data-row-list="off">
              {targets.map((target) => {
                const latest = latestFor(target);
                return (
                  <li key={target.key} className="resolvers__target">
                    <span className="resolvers__target-text">
                      <span className="resolvers__target-title">{target.row.name}</span>
                      <span className="muted resolvers__mono">{target.target.label}</span>
                      <span className="muted">
                        {latest
                          ? t("resolvers.lastRun", { revision: latest.revision, date: new Date(latest.resolved_at).toLocaleString(locale) })
                          : t("resolvers.neverRun")}
                      </span>
                    </span>
                    {latest ? <ResolutionStatusBadge status={latest.status} /> : null}
                    <Button type="button" size="sm" variant="outline" disabled={!!running} onClick={() => void resolve([target])}>
                      {running === target.key ? t("resolvers.resolving") : t("resolvers.resolve")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {applicable.length === 0 ? <p className="muted">{t("resolvers.noResolvers")}</p> : null}
        </section>

        {discoveries.ids.length + discoveries.uris.length > 0 ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.discovered")}</p>
            <ul className="resolvers__discovered">
              {discoveries.uris.map((u) => (
                <li key={`u:${u.value}`}>
                  <span className="muted">{u.type}</span> <span className="resolvers__mono">{u.value}</span>
                </li>
              ))}
              {discoveries.ids.map((i) => (
                <li key={`i:${i.type}:${i.value}`}>
                  <span className="muted">{i.type === "custom" ? i.label : i.type.toUpperCase()}</span> <span className="resolvers__mono">{i.value}</span>
                </li>
              ))}
            </ul>
            {addError ? <Alert tone="danger">{addError}</Alert> : null}
            {refsQuery.add ? (
              <div>
                <Button type="button" size="sm" variant="outline" disabled={adding} onClick={() => void addDiscoveries()}>
                  {t("resolvers.addDiscovered")}
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}

        {selected?.related?.length ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.related")}</p>
            <p className="muted">
              {selected.synced_at
                ? t("resolvers.syncedOn", {
                    date: new Date(selected.synced_at).toLocaleString(locale),
                  })
                : t("resolvers.relatedNotSynced")}
            </p>
            <RelatedSyncList resolution={selected} onOpen={openUri} />
            {sync.error ? <Alert tone="danger">{errorText(sync.error)}</Alert> : null}
            <div>
              <Button type="button" size="sm" variant="outline" disabled={sync.isPending || !resolverEntity} onClick={() => void syncSelected()}>
                {sync.isPending ? t("resolvers.syncing") : selected.synced_at ? t("resolvers.syncAgain") : t("resolvers.syncNow")}
              </Button>
            </div>
          </section>
        ) : null}

        <section className="stack">
          <p className="form-section-title">{t("resolvers.history")}</p>
          {!rows.length ? (
            <p className="muted">{t("resolvers.noHistory")}</p>
          ) : (
            <table className="data-table resolvers__history">
              <thead>
                <tr>
                  <th>{t("resolvers.resolvedAt")}</th>
                  <th>{t("resolvers.kind")}</th>
                  <th>{t("resolvers.revision")}</th>
                  <th>{t("resolvers.status")}</th>
                  <th>{t("resolvers.changes")}</th>
                </tr>
              </thead>
              <tbody data-row-list="off">
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className={r.id === selected?.id ? "resolvers__history-row is-selected" : "resolvers__history-row"}
                    tabIndex={0}
                    aria-selected={r.id === selected?.id}
                    onClick={() => setSelectedId(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(r.id);
                      }
                    }}
                  >
                    <td>{new Date(r.resolved_at).toLocaleString(locale)}</td>
                    <td className="muted">
                      {definitionName(r)} · {appName(r.app_id)}
                    </td>
                    <td>{r.revision}</td>
                    <td>
                      <ResolutionStatusBadge status={r.status} />
                    </td>
                    <td className="muted">{r.changed ? Object.keys(r.changes ?? {}).length : t("resolvers.unchanged")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </EntitySheet>
  );
}
