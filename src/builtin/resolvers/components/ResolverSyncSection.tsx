import { Alert, Button, Input, Select } from "../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../i18n/i18n";
import type { EntityResolverRow } from "../../../resolvers/data";
import { NO_SYNC_COUNTS } from "../../../resolvers/sync";
import { isActiveSync, useCancelResolverSync, useQueueResolverSync, useResolverSyncs, type ResolverSyncRow } from "../../../resolvers/syncRun";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

/** Ready-made schedules; the early hour keeps syncs out of the way. */
export const SYNC_SCHEDULES = [
  { cron: "0 3 * * *", key: "daily" },
  { cron: "0 3 * * 1", key: "weekly" },
  { cron: "0 3 1 * *", key: "monthly" },
] as const;

/** A five-field cron expression's shape (the database checks it fully). */
export const isSyncCron = (cron: string) => /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(cron.trim());

export const MAX_SYNC_LIMIT = 5000;

export interface ResolverSyncDraft {
  /** Empty = no schedule. */
  cron: string;
  custom: boolean;
  timeZone: string;
  limit: string;
}

function SyncRun({ sync, onCancel, cancelling }: { sync: ResolverSyncRow; onCancel: () => void; cancelling: boolean }) {
  const { t, locale } = useI18n();
  const counts = { ...NO_SYNC_COUNTS, ...sync.counts };
  return (
    <li className="stack">
      <div className="row-actions">
        <strong>{t(`resolvers.sync.status.${sync.status}` as MessageKey)}</strong>
        <span className="muted">
          {new Date(sync.finished_at ?? sync.started_at ?? sync.queued_at).toLocaleString(locale)} · {t(`resolvers.sync.trigger.${sync.trigger}` as MessageKey)}
        </span>
        {isActiveSync(sync) ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={cancelling}>
            {t("resolvers.sync.cancel")}
          </Button>
        ) : null}
      </div>
      <span className="muted">{t("resolvers.sync.counts", { ...counts })}</span>
      {sync.error ? <span className="bungalow-help bungalow-help--error">{sync.error}</span> : null}
    </li>
  );
}

/**
 * A resolver sheet's "Bulk sync": the schedule and limit (saved with the sheet), "Sync now" and the
 * latest runs. Offered only once conditions are set: `types` are those the sheet's draft would sync.
 */
export function ResolverSyncSection({
  row,
  types,
  typeName,
  draft,
  onChange,
  unsaved,
}: {
  row?: EntityResolverRow;
  types: string[];
  typeName: (type: string) => string;
  draft: ResolverSyncDraft;
  onChange: (draft: ResolverSyncDraft) => void;
  /** The sheet has changes a sync wouldn't see yet. */
  unsaved: boolean;
}) {
  const { t } = useI18n();
  const syncs = useResolverSyncs(row?.id);
  const queue = useQueueResolverSync();
  const cancel = useCancelResolverSync();
  const active = (syncs.data ?? []).some(isActiveSync);
  const preset = draft.custom ? undefined : SYNC_SCHEDULES.find((s) => s.cron === draft.cron);
  const schedule = !draft.cron && !draft.custom ? "off" : (preset?.cron ?? "custom");
  const set = (values: Partial<ResolverSyncDraft>) => onChange({ ...draft, ...values });

  return (
    <section className="stack">
      <p className="form-section-title">{t("resolvers.sync.title")}</p>
      <p className="muted">{t("resolvers.sync.hint")}</p>
      {!types.length ? (
        <Alert tone="info">{t("resolvers.sync.needsConstraints")}</Alert>
      ) : (
        <>
          <p className="muted">{t("resolvers.sync.types", { types: types.map(typeName).join(", ") })}</p>
          <Input
            label={t("resolvers.sync.limit")}
            hint={t("resolvers.sync.limitHint")}
            type="number"
            min={1}
            max={MAX_SYNC_LIMIT}
            value={draft.limit}
            onChange={(e) => set({ limit: e.target.value })}
          />
          <Select
            label={t("resolvers.sync.schedule")}
            value={schedule}
            onChange={(e) => {
              const value = e.target.value;
              if (value === "off") set({ cron: "", custom: false });
              else if (value === "custom") set({ cron: draft.cron || SYNC_SCHEDULES[0].cron, custom: true });
              else set({ cron: value, custom: false });
            }}
          >
            <option value="off">{t("resolvers.sync.schedule.off")}</option>
            {SYNC_SCHEDULES.map((s) => (
              <option key={s.key} value={s.cron}>
                {t(`resolvers.sync.schedule.${s.key}` as MessageKey)}
              </option>
            ))}
            <option value="custom">{t("resolvers.sync.schedule.custom")}</option>
          </Select>
          {schedule === "custom" ? (
            <Input
              label={t("resolvers.sync.cron")}
              hint={t("resolvers.sync.cronHint")}
              error={draft.cron.trim() && !isSyncCron(draft.cron) ? t("resolvers.sync.cronInvalid") : undefined}
              value={draft.cron}
              onChange={(e) => set({ cron: e.target.value, custom: true })}
              maxLength={200}
            />
          ) : null}
          {schedule !== "off" ? (
            <Input label={t("resolvers.sync.timeZone")} value={draft.timeZone} onChange={(e) => set({ timeZone: e.target.value })} maxLength={100} />
          ) : null}
        </>
      )}
      {row ? (
        <>
          {queue.error ? <Alert tone="danger">{errorText(queue.error)}</Alert> : null}
          {cancel.error ? <Alert tone="danger">{errorText(cancel.error)}</Alert> : null}
          {types.length ? (
            <div className="row-actions">
              <Button type="button" variant="outline" size="sm" onClick={() => queue.mutate(row.id)} disabled={unsaved || !row.enabled || active || queue.isPending}>
                {t("resolvers.sync.now")}
              </Button>
              {unsaved ? <span className="muted">{t("resolvers.sync.saveFirst")}</span> : null}
            </div>
          ) : null}
          {syncs.data?.length ? (
            <ul className="stack resolvers__syncs">
              {syncs.data.slice(0, 5).map((sync) => (
                <SyncRun key={sync.id} sync={sync} onCancel={() => cancel.mutate(sync.id)} cancelling={cancel.isPending} />
              ))}
            </ul>
          ) : null}
        </>
      ) : types.length ? (
        <p className="muted">{t("resolvers.sync.saveFirst")}</p>
      ) : null}
    </section>
  );
}
