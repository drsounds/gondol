import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Input, Select } from "../../../design-system/bungalow-79d923";
import { useI18n, type MessageKey } from "../../../i18n/i18n";
import { EntitySheet } from "../../../entities/EntitySheet";
import { FormActions } from "../../../entities/FormActions";
import { toEntityUri } from "../../../entities/uri";
import { isKnownEntityType } from "../../../entities/lookup";
import { useRegisteredBundles } from "../../../apps/hooks";
import { getLocalizedText } from "../../../apps/types";
import type { AppSetting, AppSettingValue } from "../../../settings/schema";
import { settingValueProblem } from "../../../settings/settings";
import {
  rowResolverKey,
  setEntityResolverSecret,
  testEntityResolver,
  useSaveEntityResolver,
  type EntityResolverRow,
} from "../../../resolvers/data";
import { entityResolversKey } from "../../../resolvers/data";
import { constraintsFor } from "../../../resolvers/constraints";
import { useSyncUpstream } from "../../../resolvers/delivery";
import { syncableTypes } from "../../../resolvers/sync";
import { MAX_SYNC_LIMIT, ResolverSyncSection, isSyncCron, type ResolverSyncDraft } from "./ResolverSyncSection";
import type { ResolverConstraintValues, ResolverDefinition, ResolverRange } from "../../../resolvers/types";
import type { ManifestResolverConstraint } from "../../../apps/manifest";
import { useQueryClient } from "@tanstack/react-query";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

/** An entity type's name ("Creator"), or the type itself for one the host doesn't know. */
export function useEntityTypeName(): (type: string) => string {
  const { t } = useI18n();
  return (type) => (isKnownEntityType(type) ? t(`entity.${type}` as MessageKey) : type);
}

/** The name of the app a resolver belongs to. */
export function useAppName(): (appId: string) => string {
  const bundles = useRegisteredBundles();
  const { locale } = useI18n();
  return (appId) => {
    const app = bundles.find((b) => b.id === appId);
    return app ? getLocalizedText(app.manifest.name, locale) || app.name : appId;
  };
}

/** One API field of a resolver, edited in the sheet's own state (saved with the sheet). */
function FieldInput({ field, value, onChange }: { field: AppSetting; value: AppSettingValue | undefined; onChange: (value: AppSettingValue | undefined) => void }) {
  const { t, locale } = useI18n();
  const label = getLocalizedText(field.label, locale);
  const hint = field.description ? getLocalizedText(field.description, locale) : undefined;
  const problem = settingValueProblem(field, value);
  const error = problem
    ? t(problem as MessageKey, {
        min: field.type === "number" ? (field.min ?? "−∞") : "",
        max: field.type === "number" ? (field.max ?? "∞") : "",
        max_length: field.type === "string" || field.type === "text" ? (field.maxLength ?? "") : "",
      })
    : undefined;
  switch (field.type) {
    case "checkbox":
      return <Checkbox label={label} checked={(value ?? field.default) === true} onChange={(e) => onChange(e.target.checked)} />;
    case "checkboxes": {
      const selected = Array.isArray(value) ? value : (field.default ?? []);
      return (
        <div className="bungalow-field" role="group" aria-label={label}>
          <span className="bungalow-label">{label}</span>
          <div className="app-settings__options">
            {field.options.map((option) => (
              <Checkbox
                key={option.value}
                label={getLocalizedText(option.label, locale)}
                checked={selected.includes(option.value)}
                onChange={(e) => onChange(e.target.checked ? [...selected.filter((v) => v !== option.value), option.value] : selected.filter((v) => v !== option.value))}
              />
            ))}
          </div>
          {hint ? <span className="bungalow-help">{hint}</span> : null}
        </div>
      );
    }
    case "select":
      return (
        <Select label={label} hint={hint} value={typeof value === "string" ? value : (field.default ?? "")} onChange={(e) => onChange(e.target.value || undefined)}>
          {field.default ? null : <option value="">{t("settings.notSet")}</option>}
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {getLocalizedText(option.label, locale)}
            </option>
          ))}
        </Select>
      );
    case "text":
      return (
        <div className="bungalow-field">
          <label className="bungalow-label" htmlFor={`resolver-field-${field.key}`}>
            {label}
          </label>
          <textarea
            id={`resolver-field-${field.key}`}
            className="bungalow-input form-textarea"
            rows={field.rows ?? 4}
            maxLength={field.maxLength}
            placeholder={field.placeholder ?? field.default}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value || undefined)}
          />
          {error || hint ? <span className={`bungalow-help${error ? " bungalow-help--error" : ""}`}>{error ?? hint}</span> : null}
        </div>
      );
    case "string":
    case "number":
      return (
        <Input
          label={field.type === "number" && field.unit ? `${label} (${field.unit})` : label}
          hint={hint}
          error={error}
          type={field.type === "number" ? "number" : field.format === "url" ? "url" : field.format === "email" ? "email" : field.format === "password" ? "password" : "text"}
          min={field.type === "number" ? field.min : undefined}
          max={field.type === "number" ? field.max : undefined}
          step={field.type === "number" ? (field.step ?? (field.integer ? 1 : "any")) : undefined}
          maxLength={field.type === "string" ? field.maxLength : undefined}
          placeholder={field.placeholder ?? (field.default === undefined ? undefined : String(field.default))}
          autoComplete="off"
          value={value === undefined ? "" : String(value)}
          onChange={(e) => {
            const text = e.target.value;
            onChange(text.trim() === "" ? undefined : field.type === "number" ? Number(text.replace(",", ".")) : text);
          }}
        />
      );
  }
}

/** One constraint: texts one per line (any of them), or a from–to range. */
function ConstraintInput({ constraint, value, onChange }: { constraint: ManifestResolverConstraint; value: string[] | ResolverRange | undefined; onChange: (value: string[] | ResolverRange) => void }) {
  const { t, locale } = useI18n();
  const label = getLocalizedText(constraint.label, locale);
  const hint = constraint.description ? getLocalizedText(constraint.description, locale) : undefined;
  if (constraint.type === "range") {
    const range = value && !Array.isArray(value) ? value : {};
    const set = (end: "min" | "max", text: string) => onChange({ ...range, [end]: text.trim() === "" ? undefined : Number(text) });
    return (
      <div className="bungalow-field" role="group" aria-label={label}>
        <span className="bungalow-label">{label}</span>
        <div className="resolvers__range">
          <Input label={t("resolvers.from")} type="number" value={range.min ?? ""} onChange={(e) => set("min", e.target.value)} />
          <Input label={t("resolvers.to")} type="number" value={range.max ?? ""} onChange={(e) => set("max", e.target.value)} />
        </div>
        {hint ? <span className="bungalow-help">{hint}</span> : null}
      </div>
    );
  }
  const id = `resolver-constraint-${constraint.key}`;
  return (
    <div className="bungalow-field">
      <label className="bungalow-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        className="bungalow-input form-textarea"
        rows={2}
        maxLength={4000}
        value={Array.isArray(value) ? value.join("\n") : ""}
        onChange={(e) => onChange(e.target.value.split("\n"))}
      />
      <span className="bungalow-help">{[hint, t("resolvers.constraintTextHint")].filter(Boolean).join(" ")}</span>
    </div>
  );
}

type Probe = { state: "idle" } | { state: "testing" } | { state: "ok" } | { state: "failed"; error: string };

/** "Sync upstream": delivers again what changed since this resolver delivered it. */
function UpstreamSection({ row }: { row: EntityResolverRow }) {
  const { t } = useI18n();
  const sync = useSyncUpstream();
  return (
    <section className="stack">
      <p className="form-section-title">{t("resolvers.delivery.syncTitle")}</p>
      <p className="muted">{t("resolvers.delivery.syncHint")}</p>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => sync.mutate(row)} disabled={sync.isPending || !row.enabled}>
          {sync.isPending ? t("resolvers.delivery.delivering") : t("resolvers.delivery.syncNow")}
        </Button>
      </div>
      {sync.data ? <p className="muted">{t("resolvers.delivery.syncCounts", { ...sync.data })}</p> : null}
      {sync.error ? <Alert tone="danger">{errorText(sync.error)}</Alert> : null}
    </section>
  );
}

/** The declared constraints with something in them, as they are saved. */
function storedConstraints(definition: ResolverDefinition, values: ResolverConstraintValues): ResolverConstraintValues {
  // Every constraint whatever types it applies to: only empty values go.
  const every = (definition.constraints ?? []).map((constraint) => ({ ...constraint, entityTypes: undefined }));
  return constraintsFor({ constraints: every }, values, "");
}

/** The sheet's bulk sync fields as a row has them (a new one: no schedule, this device's time zone). */
function syncDraft(row: EntityResolverRow | undefined): ResolverSyncDraft {
  const cron = row?.sync_cron ?? "";
  return {
    cron,
    custom: false,
    timeZone: row?.sync_cron ? row.sync_time_zone : Intl.DateTimeFormat().resolvedOptions().timeZone,
    limit: String(row?.sync_limit ?? 100),
  };
}

/** What of a resolver decides what a bulk sync imports, for telling whether the sheet changed it. */
const syncScope = (types: string[] | null, constraints: ResolverConstraintValues) =>
  JSON.stringify([[...(types ?? [])].sort(), Object.entries(constraints).sort(([a], [b]) => a.localeCompare(b))]);

/**
 * The routed sheet of one of the user's entity resolvers (`/entity-resolvers/new` and
 * `/entity-resolvers/<key>/edit`): which resolver it is (any app's manifest `resolvers`), a name,
 * on/off, the entity types it runs on, its API fields and its API keys, which are only ever
 * written (set_entity_resolver_secret()) and shown as set or not.
 */
export function ResolverSheet({
  row,
  definitions,
  presetKey,
  onClose,
  onDelete,
  deleting,
}: {
  row?: EntityResolverRow;
  definitions: ResolverDefinition[];
  presetKey?: string | null;
  onClose: () => void;
  onDelete?: () => void;
  deleting?: boolean;
}) {
  const { t, locale } = useI18n();
  const typeName = useEntityTypeName();
  const appName = useAppName();
  const queryClient = useQueryClient();
  const save = useSaveEntityResolver();
  const [kind, setKind] = useState(row ? rowResolverKey(row) : (presetKey ?? definitions[0]?.key ?? ""));
  const definition = definitions.find((d) => d.key === kind);
  const [name, setName] = useState(row?.name ?? definition?.name ?? "");
  const [nameTouched, setNameTouched] = useState(!!row);
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [settings, setSettings] = useState<Record<string, AppSettingValue | undefined>>(row?.settings ?? {});
  const [types, setTypes] = useState<string[] | null>(row?.entity_types ?? null);
  const [syncRelated, setSyncRelated] = useState(row?.sync_related ?? true);
  const [searchEnabled, setSearchEnabled] = useState(row?.search_enabled ?? true);
  const [constraints, setConstraints] = useState<ResolverConstraintValues>(row?.constraints ?? {});
  const [sync, setSync] = useState(() => syncDraft(row));
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<string[]>([]);
  const [secretError, setSecretError] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe>({ state: "idle" });

  useEffect(() => {
    if (!row) return;
    setKind(rowResolverKey(row));
    setName(row.name);
    setEnabled(row.enabled);
    setSettings(row.settings ?? {});
    setTypes(row.entity_types ?? null);
    setSyncRelated(row.sync_related ?? true);
    setSearchEnabled(row.search_enabled ?? true);
    setConstraints(row.constraints ?? {});
    setSync(syncDraft(row));
  }, [row]);

  // A new resolver is named after its kind until the user names it.
  useEffect(() => {
    if (!nameTouched && definition) setName(definition.name);
  }, [definition, nameTouched]);

  const syncTypes = definition ? syncableTypes({ entity_types: types, constraints: storedConstraints(definition, constraints) }, definition) : [];
  const syncLimit = Math.min(MAX_SYNC_LIMIT, Math.max(1, Math.round(Number(sync.limit)) || 100));
  // A schedule only goes with conditions: without them there is nothing to sync.
  const syncCron = syncTypes.length && sync.cron.trim() ? sync.cron.trim().replace(/\s+/g, " ") : null;
  const syncUnsaved =
    !!row &&
    !!definition &&
    (syncLimit !== row.sync_limit ||
      syncScope(types, storedConstraints(definition, constraints)) !== syncScope(row.entity_types, storedConstraints(definition, row.constraints ?? {})));

  const invalid = useMemo(
    () => (definition?.fields ?? []).some((field) => !!settingValueProblem(field, settings[field.key])),
    [definition, settings],
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!definition || invalid || (syncCron && !isSyncCron(syncCron))) return;
    setSecretError(null);
    const fieldKeys = new Set(definition.fields.map((f) => f.key));
    const stored: Record<string, AppSettingValue> = {};
    for (const [key, value] of Object.entries(settings)) if (fieldKeys.has(key) && value !== undefined) stored[key] = value;
    const saved = await save.mutateAsync({
      ...(row ? { id: row.id } : { app_id: definition.appId, resolver: definition.id }),
      name: name.trim() || definition.name,
      enabled,
      settings: stored,
      entity_types: types && types.length ? types : null,
      sync_related: syncRelated,
      search_enabled: searchEnabled,
      constraints: storedConstraints(definition, constraints),
      ...(definition.syncTypes?.length ? { sync_cron: syncCron, sync_time_zone: sync.timeZone.trim() || "UTC", sync_limit: syncLimit } : {}),
    });
    try {
      for (const key of removed) await setEntityResolverSecret(saved.id, key, null);
      for (const [key, value] of Object.entries(secrets)) if (value.trim()) await setEntityResolverSecret(saved.id, key, value.trim());
    } catch (error) {
      setSecretError(errorText(error));
      void queryClient.invalidateQueries({ queryKey: entityResolversKey });
      return;
    }
    void queryClient.invalidateQueries({ queryKey: entityResolversKey });
    onClose();
  }

  async function test() {
    if (!row) return;
    setProbe({ state: "testing" });
    try {
      await testEntityResolver(row);
      setProbe({ state: "ok" });
    } catch (error) {
      setProbe({ state: "failed", error: errorText(error) });
    }
  }

  const declaredTypes = definition?.entityTypes ?? [];
  const setSecretKeys = (row?.secret_keys ?? []).filter((k) => !removed.includes(k));

  return (
    <EntitySheet
      title={row ? t("resolvers.editResolver") : t("resolvers.newResolver")}
      subtitle={definition ? `${appName(definition.appId)} · ${definition.name}` : t("resolvers.sheetSubtitle")}
      onClose={onClose}
      closeLabel={t("resolvers.close")}
      uri={row ? toEntityUri("entity_resolver", row.id) : undefined}
      entityName={row?.name}
      onSubmit={(e) => void submit(e).catch(() => undefined)}
      preview={
        <div className="entity-preview">
          <span className="entity-preview__kind">{t("entity.entity_resolver" as MessageKey)}</span>
          <span className="entity-preview__label">{name || definition?.name || t("resolvers.untitled")}</span>
          <dl className="entity-preview__meta">
            <div>
              <dt>{t("resolvers.kind")}</dt>
              <dd>{definition ? `${appName(definition.appId)} · ${definition.name}` : "—"}</dd>
            </div>
            <div>
              <dt>{t("resolvers.entityTypes")}</dt>
              <dd>{(types?.length ? types : declaredTypes).map(typeName).join(", ") || t("resolvers.allTypes")}</dd>
            </div>
            <div>
              <dt>{t("resolvers.reads")}</dt>
              <dd>{[...(definition?.uriTypes ?? []), ...(definition?.uriPrefixes ?? []), ...(definition?.idTypes ?? []).map((id) => id.toUpperCase())].join(", ") || "—"}</dd>
            </div>
            <div>
              <dt>{t("resolvers.hosts")}</dt>
              <dd className="resolvers__mono">{definition?.hosts.join(", ") ?? "—"}</dd>
            </div>
            <div>
              <dt>{t("resolvers.apiKeys")}</dt>
              <dd>
                {definition?.secrets.length
                  ? definition.secrets
                      .map((s) => `${getLocalizedText(s.label, locale)}: ${secrets[s.key]?.trim() || setSecretKeys.includes(s.key) ? t("resolvers.keySet") : t("resolvers.keyMissing")}`)
                      .join(" · ")
                  : t("resolvers.noKeys")}
              </dd>
            </div>
            {definition?.constraints?.length ? (
              <div>
                <dt>{t("resolvers.constraints")}</dt>
                <dd>
                  {Object.entries(storedConstraints(definition, constraints))
                    .map(([key, value]) => {
                      const constraint = definition.constraints?.find((c) => c.key === key);
                      const text = Array.isArray(value) ? value.join(", ") : `${value.min ?? "…"}–${value.max ?? "…"}`;
                      return `${constraint ? getLocalizedText(constraint.label, locale) : key}: ${text}`;
                    })
                    .join(" · ") || t("resolvers.noConstraints")}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>{t("resolvers.status")}</dt>
              <dd>{enabled ? t("resolvers.on") : t("resolvers.off")}</dd>
            </div>
          </dl>
        </div>
      }
      footer={
        <FormActions
          onCancel={onClose}
          cancelLabel={t("resolvers.cancel")}
          onDelete={onDelete}
          deleteLabel={t("resolvers.delete")}
          deleting={deleting}
          submitLabel={row ? t("resolvers.save") : t("resolvers.add")}
          saving={save.isPending}
        />
      }
    >
      <div className="stack">
        {save.error ? <Alert tone="danger">{errorText(save.error)}</Alert> : null}
        {secretError ? <Alert tone="danger">{t("resolvers.secretFailed", { error: secretError })}</Alert> : null}
        {!definitions.length ? <Alert tone="warning">{t("resolvers.noneDeclared")}</Alert> : null}
        {row && !definition ? <Alert tone="warning">{t("resolvers.unavailableHint", { resolver: rowResolverKey(row) })}</Alert> : null}
        <Select label={t("resolvers.kind")} value={kind} disabled={!!row} onChange={(e) => setKind(e.target.value)} required>
          {row && !definition ? <option value={kind}>{kind}</option> : null}
          {definitions.map((d) => (
            <option key={d.key} value={d.key}>
              {appName(d.appId)} · {d.name}
            </option>
          ))}
        </Select>
        {definition?.description ? <p className="muted">{getLocalizedText(definition.description, locale)}</p> : null}
        <Input
          label={t("resolvers.name")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameTouched(true);
          }}
          required
          maxLength={200}
        />
        <Checkbox label={t("resolvers.enabled")} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {definition?.related?.length ? (
          <div className="stack">
            <Checkbox label={t("resolvers.syncRelated")} checked={syncRelated} onChange={(e) => setSyncRelated(e.target.checked)} />
            <p className="muted">{t("resolvers.syncRelatedHint")}</p>
          </div>
        ) : null}
        {definition?.searchTypes?.length ? (
          <div className="stack">
            <Checkbox label={t("resolvers.searchEnabled")} checked={searchEnabled} onChange={(e) => setSearchEnabled(e.target.checked)} />
            <p className="muted">{t("resolvers.searchEnabledHint")}</p>
          </div>
        ) : null}
        {declaredTypes.length > 1 ? (
          <div className="bungalow-field" role="group" aria-label={t("resolvers.entityTypes")}>
            <span className="bungalow-label">{t("resolvers.entityTypes")}</span>
            <div className="app-settings__options">
              {declaredTypes.map((type) => {
                const checked = !types?.length || types.includes(type);
                return (
                  <Checkbox
                    key={type}
                    label={typeName(type)}
                    checked={checked}
                    onChange={(e) => {
                      const current = types?.length ? types : declaredTypes;
                      const next = e.target.checked ? [...current.filter((t) => t !== type), type] : current.filter((t) => t !== type);
                      setTypes(next.length === declaredTypes.length ? null : next);
                    }}
                  />
                );
              })}
            </div>
            <span className="bungalow-help">{t("resolvers.entityTypesHint")}</span>
          </div>
        ) : null}

        {definition?.fields.length ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.apiFields")}</p>
            {definition.fields.map((field) => (
              <FieldInput key={field.key} field={field} value={settings[field.key]} onChange={(value) => setSettings((s) => ({ ...s, [field.key]: value }))} />
            ))}
          </section>
        ) : null}

        {definition?.constraints?.length ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.constraints")}</p>
            <p className="muted">{t("resolvers.constraintsHint")}</p>
            {definition.constraints.map((constraint) => (
              <ConstraintInput
                key={constraint.key}
                constraint={constraint}
                value={constraints[constraint.key]}
                onChange={(value) => setConstraints((c) => ({ ...c, [constraint.key]: value }))}
              />
            ))}
          </section>
        ) : null}

        {definition?.syncTypes?.length ? (
          <ResolverSyncSection row={row} types={syncTypes} typeName={typeName} draft={sync} onChange={setSync} unsaved={syncUnsaved} />
        ) : null}

        {row && definition?.deliveryTypes?.length ? <UpstreamSection row={row} /> : null}

        {definition?.secrets.length ? (
          <section className="stack">
            <p className="form-section-title">{t("resolvers.apiKeys")}</p>
            <p className="muted">{t("resolvers.apiKeysHint")}</p>
            {definition.secrets.map((secret) => {
              const isSet = setSecretKeys.includes(secret.key);
              return (
                <div key={secret.key} className="resolvers__secret">
                  <Input
                    label={`${getLocalizedText(secret.label, locale)}${secret.required ? " *" : ""}`}
                    hint={secret.description ? getLocalizedText(secret.description, locale) : undefined}
                    type="password"
                    autoComplete="new-password"
                    placeholder={isSet ? t("resolvers.keyPlaceholderSet") : t("resolvers.keyPlaceholder")}
                    value={secrets[secret.key] ?? ""}
                    onChange={(e) => setSecrets((s) => ({ ...s, [secret.key]: e.target.value }))}
                    maxLength={4000}
                  />
                  {isSet ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setRemoved((r) => [...r, secret.key])}>
                      {t("resolvers.removeKey")}
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </section>
        ) : null}

        {row ? (
          <div className="row-actions">
            <Button type="button" variant="outline" size="sm" onClick={() => void test()} disabled={probe.state === "testing"}>
              {t("resolvers.test")}
            </Button>
            {probe.state === "testing" ? <span className="muted">{t("resolvers.testing")}</span> : null}
          </div>
        ) : null}
        {probe.state === "ok" ? <Alert tone="success">{t("resolvers.testOk")}</Alert> : null}
        {probe.state === "failed" ? <Alert tone="warning">{t("resolvers.testFailed", { error: probe.error })}</Alert> : null}
      </div>
    </EntitySheet>
  );
}
