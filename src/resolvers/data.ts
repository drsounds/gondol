import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "../supabase/client";
import { sessionUserId } from "../supabase/session";
import type { AppSettingValue } from "../settings/schema";
import { resolverService } from "./registry";
import { constraintsFor, failedConstraints } from "./constraints";
import { syncRelatedEntities } from "./related";
import { completeFromJsonLd } from "./linkedData";
import {
  targetKey,
  type PreviousResolution,
  type ResolutionStatus,
  type ResolutionTarget,
  type ResolveResult,
  type ResolverConstraintValues,
  type ResolverDefinition,
  type ResolverEntity,
  type ResolverExternalRefs,
  type ResolverFetchInit,
  type ResolverRelated,
  type ResolverSyncedItem,
} from "./types";

/** A user's set-up resolver (`entity_resolvers`). */
export type EntityResolverRow = {
  id: string;
  user_id: string;
  app_id: string;
  resolver: string;
  name: string;
  enabled: boolean;
  /** The API fields, by the manifest's field keys. */
  settings: Record<string, AppSettingValue>;
  /** Narrows the entity types it runs on (NULL = every type its manifest declares). */
  entity_types: string[] | null;
  /** The secrets that are set (kept by set_entity_resolver_secret(); the values stay on the server). */
  secret_keys: string[];
  last_resolved_at: string | null;
  /** What its results are narrowed to, by the manifest's constraint keys. */
  constraints: ResolverConstraintValues;
  /** Whether its source is searched from the search page. */
  search_enabled: boolean;
  /** Whether runs sync the related entities they find (creators credited on a release, …). */
  sync_related: boolean;
  /** When a bulk sync of everything within the constraints is queued: five-field cron, or null. */
  sync_cron: string | null;
  /** The time zone the cron expression is read in. */
  sync_time_zone: string;
  /** At most this many entities per type are added or looked up by one bulk sync. */
  sync_limit: number;
  identifier: string | null;
  slug: string | null;
  created_at: string;
  updated_at: string;
};

export type EntityResolverWrite = Partial<
  Pick<
    EntityResolverRow,
    "app_id" | "resolver" | "name" | "enabled" | "settings" | "entity_types" | "sync_related" | "constraints" | "search_enabled" | "sync_cron" | "sync_time_zone" | "sync_limit"
  >
>;

/** One run of a resolver on one target of one entity (`entity_resolutions`). */
export type EntityResolutionRow = {
  id: string;
  user_id: string;
  resolver_id: string | null;
  app_id: string;
  resolver: string;
  entity_type: string;
  entity_id: string;
  target_key: string;
  external_uri: string | null;
  external_uri_type: string | null;
  external_id_type: string | null;
  external_id_label: string | null;
  external_id: string | null;
  status: ResolutionStatus;
  /** Goes up by one each time a successful run's `data` differs from the previous one's. */
  revision: number;
  title: string | null;
  data: Record<string, unknown>;
  /** What changed since the previous successful run, by key: `{ from, to }` (set by the database). */
  changes: Record<string, { from?: unknown; to?: unknown }>;
  changed: boolean;
  discovered: Partial<ResolverExternalRefs> | null;
  /** The entities the source relates to this one (a release's artists, …). */
  related: ResolverRelated[] | null;
  /** What syncing them did, one answer per related entity; null while they haven't been synced. */
  synced: ResolverSyncedItem[] | null;
  synced_at: string | null;
  error: string | null;
  duration_ms: number | null;
  resolved_at: string;
  identifier: string | null;
  slug: string | null;
};

type Row = Record<string, unknown>;
type ResolversDatabase = {
  public: {
    Tables: {
      entity_resolvers: {
        Row: EntityResolverRow;
        Insert: Row;
        Update: Row;
        Relationships: [];
      };
      entity_resolutions: {
        Row: EntityResolutionRow;
        Insert: Row;
        Update: Row;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      set_entity_resolver_secret: {
        Args: { p_resolver_id: string; p_key: string; p_value: string | null };
        Returns: string[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

/** The app's client, or the one given (a bulk sync's, on the server). */
const db = (client?: SupabaseClient) => (client as unknown as SupabaseClient<ResolversDatabase> | undefined) ?? getSupabaseClient<ResolversDatabase>();

export const entityResolversKey = ["gondol", "resolvers", "rows"] as const;
export const entityResolutionsKey = ["gondol", "resolvers", "resolutions"] as const;

export const RESOLVER_COLUMNS = "id,user_id,app_id,resolver,name,enabled,settings,entity_types,secret_keys,last_resolved_at,sync_related,constraints,search_enabled,sync_cron,sync_time_zone,sync_limit,identifier,slug,created_at,updated_at";
const RESOLUTION_COLUMNS =
  "id,user_id,resolver_id,app_id,resolver,entity_type,entity_id,target_key,external_uri,external_uri_type,external_id_type,external_id_label,external_id,status,revision,title,data,changes,changed,discovered,related,synced,synced_at,error,duration_ms,resolved_at,identifier,slug";

/** `<app>.<resolver>` of a row, the key of its definition. */
export const rowResolverKey = (row: Pick<EntityResolverRow, "app_id" | "resolver">) => `${row.app_id}.${row.resolver}`;

/** The user's resolvers (enabled or not), by name. `enabled` false skips the query. */
export function useEntityResolvers(enabled = true) {
  return useQuery({
    queryKey: entityResolversKey,
    enabled,
    queryFn: async () => {
      const userId = await sessionUserId();
      const { data, error } = await db().from("entity_resolvers").select(RESOLVER_COLUMNS).eq("user_id", userId).order("name");
      if (error) throw error;
      return (data ?? []) as EntityResolverRow[];
    },
  });
}

/** Adds a resolver (`id` absent) or changes one; resolves to the saved row. */
export function useSaveEntityResolver() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...values }: EntityResolverWrite & { id?: string }): Promise<EntityResolverRow> => {
      const query = id ? db().from("entity_resolvers").update(values).eq("id", id) : db().from("entity_resolvers").insert(values);
      const { data, error } = await query.select(RESOLVER_COLUMNS).single();
      if (error) throw error;
      return data as EntityResolverRow;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: entityResolversKey }),
  });
}

export function useDeleteEntityResolver() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().from("entity_resolvers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: entityResolversKey }),
  });
}

/** Sets (or, with null or "", removes) one secret of a resolver; it is never read back. */
export async function setEntityResolverSecret(resolverId: string, key: string, value: string | null): Promise<string[]> {
  const { data, error } = await db().rpc("set_entity_resolver_secret", { p_resolver_id: resolverId, p_key: key, p_value: value });
  if (error) throw error;
  return (data ?? []) as string[];
}

/** The user's resolution history: of one entity (`spacify:<type>:<id>`'s parts), or all of it. */
export function useEntityResolutions(filter: { entityType?: string; entityId?: string; limit?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: [...entityResolutionsKey, filter.entityType ?? null, filter.entityId ?? null, filter.limit ?? 200],
    enabled,
    queryFn: async () => {
      const userId = await sessionUserId();
      let query = db().from("entity_resolutions").select(RESOLUTION_COLUMNS).eq("user_id", userId);
      if (filter.entityType) query = query.eq("entity_type", filter.entityType);
      if (filter.entityId) query = query.eq("entity_id", filter.entityId);
      const { data, error } = await query.order("resolved_at", { ascending: false }).limit(filter.limit ?? 200);
      if (error) throw error;
      return (data ?? []) as EntityResolutionRow[];
    },
  });
}

export function useDeleteEntityResolution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().from("entity_resolutions").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: entityResolutionsKey }),
  });
}

/** The message of a failed edge function call (its JSON `error` when it sent one). */
async function functionError(error: unknown): Promise<Error> {
  const context = (error as { context?: Response } | null)?.context;
  if (context && typeof context.json === "function") {
    const body = (await context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return new Error(body.error);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** What the entity-resolver function answers: the upstream response, as JSON. */
interface ProxiedResponse {
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  body: string;
}

/**
 * fetch() through the `entity-resolver` edge function for one of the user's resolvers: it fills
 * in `{{secret.<key>}}` placeholders and only calls the HTTPS hosts the resolver's manifest
 * declares. Resolves to a Response like fetch() does, whatever status the upstream answered.
 */
export function resolverFetch(resolverId: string, signal?: AbortSignal, client?: SupabaseClient): (url: string, init?: ResolverFetchInit) => Promise<Response> {
  return async (url, init = {}) => {
    signal?.throwIfAborted();
    const { data, error } = await db(client).functions.invoke<ProxiedResponse>("entity-resolver", {
      body: { resolverId, url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body },
    });
    if (error) throw await functionError(error);
    if (!data) throw new Error("The entity-resolver function answered nothing");
    signal?.throwIfAborted();
    const empty = data.status === 204 || data.status === 205 || data.status === 304;
    return new Response(empty ? null : data.body, { status: data.status, statusText: data.statusText ?? "", headers: data.headers ?? {} });
  };
}

/** The API fields of a row, with the manifest's defaults for those it doesn't set. */
export function resolverSettings(definition: ResolverDefinition, row: Pick<EntityResolverRow, "settings">): Record<string, AppSettingValue | undefined> {
  const values: Record<string, AppSettingValue | undefined> = {};
  for (const field of definition.fields) values[field.key] = row.settings?.[field.key] ?? field.default;
  return values;
}

/** The secrets the manifest marks required that the row hasn't set. */
export function missingSecrets(definition: ResolverDefinition, row: Pick<EntityResolverRow, "secret_keys">): string[] {
  return definition.secrets.filter((s) => s.required && !row.secret_keys?.includes(s.key)).map((s) => s.key);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The last successful run of a resolver row's kind on one target. */
async function previousResolution(row: EntityResolverRow, entity: ResolverEntity, key: string, client?: SupabaseClient): Promise<PreviousResolution | null> {
  const { data, error } = await db(client)
    .from("entity_resolutions")
    .select("revision,status,data,resolved_at")
    .eq("user_id", row.user_id)
    .eq("app_id", row.app_id)
    .eq("resolver", row.resolver)
    .eq("entity_type", entity.type)
    .eq("entity_id", entity.id)
    .eq("target_key", key)
    .eq("status", "resolved")
    .order("resolved_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const found = data as Pick<EntityResolutionRow, "revision" | "status" | "data" | "resolved_at"> | null;
  return found ? { revision: found.revision, status: found.status, data: found.data ?? {}, resolvedAt: found.resolved_at } : null;
}

/** Whether a resolver row's kind has already looked this target of an entity up (and got an answer). */
export async function hasResolution(row: EntityResolverRow, entity: ResolverEntity, key: string, client?: SupabaseClient): Promise<boolean> {
  const { data, error } = await db(client)
    .from("entity_resolutions")
    .select("id")
    .eq("user_id", row.user_id)
    .eq("app_id", row.app_id)
    .eq("resolver", row.resolver)
    .eq("entity_type", entity.type)
    .eq("entity_id", entity.id)
    .eq("target_key", key)
    .in("status", ["resolved", "not_found"])
    .limit(1);
  if (error) throw error;
  return !!data?.length;
}

/**
 * Runs one of the user's resolvers on one target of an entity and records the run as an
 * `entity_resolutions` row (the database numbers its revision and works out what changed). A
 * resolver that throws is recorded as `failed` with its message; the row is returned either way.
 */
export async function runEntityResolution(options: {
  row: EntityResolverRow;
  entity: ResolverEntity;
  target: ResolutionTarget;
  refs: ResolverExternalRefs;
  signal?: AbortSignal;
  /** The client to run with instead of the app's (a bulk sync's, on the server). */
  client?: SupabaseClient;
}): Promise<EntityResolutionRow> {
  const { row, entity, target, refs, signal, client } = options;
  const service = resolverService(rowResolverKey(row));
  if (!service) throw new Error(`No app brings the resolver "${rowResolverKey(row)}"`);
  const key = targetKey(target);
  const started = Date.now();
  let result: ResolveResult | null = null;
  let failure: string | null = null;
  const constraints = constraintsFor(service.definition, row.constraints, entity.type);
  try {
    const missing = missingSecrets(service.definition, row);
    if (missing.length) throw new Error(`Set ${missing.join(", ")} in the resolver first`);
    result = await service.resolve({
      entity,
      target,
      refs,
      settings: resolverSettings(service.definition, row),
      secretKeys: row.secret_keys ?? [],
      previous: await previousResolution(row, entity, key, client),
      constraints,
      fetch: resolverFetch(row.id, signal, client),
      signal,
    });
    result = completeFromJsonLd(result, entity.type, target.externalUri?.value);
  } catch (error) {
    if (signal?.aborted) throw error;
    result = null;
    failure = errorMessage(error).slice(0, 2000);
  }
  // A match outside the user's constraints is not one: nothing of it is kept or synced.
  if (result?.status === "resolved") {
    const outside = failedConstraints(constraints, result.facets);
    if (outside.length) {
      result = { status: "not_found" };
      failure = `Outside the resolver's constraints: ${outside.join(", ")}`;
    }
  }
  const related = result?.status === "resolved" && result.related?.length ? result.related.slice(0, MAX_RELATED) : null;
  const synced = related && row.sync_related !== false ? await syncRelatedEntities(entity, related, undefined, { client }) : null;
  const { data, error } = await db(client)
    .from("entity_resolutions")
    .insert({
      resolver_id: row.id,
      app_id: row.app_id,
      resolver: row.resolver,
      entity_type: entity.type,
      entity_id: entity.id,
      target_key: key,
      external_uri: result?.externalUri ?? target.externalUri?.value ?? null,
      external_uri_type: target.externalUri?.type ?? null,
      external_id_type: target.externalId?.type ?? null,
      external_id_label: target.externalId ? target.externalId.label : null,
      external_id: target.externalId?.value ?? null,
      status: result ? result.status : "failed",
      title: result?.title?.slice(0, 500) ?? null,
      data: result?.data ?? {},
      discovered: result?.discovered ?? null,
      related,
      synced,
      synced_at: synced ? new Date().toISOString() : null,
      error: failure,
      duration_ms: Date.now() - started,
    })
    .select(RESOLUTION_COLUMNS)
    .single();
  if (error) throw error;
  return data as EntityResolutionRow;
}

/** Whether a run's sync made or linked anything (so every app's lists may have changed). */
const changedRelated = (resolution: EntityResolutionRow) => (resolution.synced ?? []).some((item) => item.action === "created" || item.action === "linked");

/** At most this many related entities are kept (and synced) per run. */
export const MAX_RELATED = 200;

/**
 * Syncs a run's related entities (again, or for the first time when its resolver doesn't sync on
 * its own) and records what it did on the run. Resolves to the updated run.
 */
export async function syncEntityResolution(resolution: EntityResolutionRow, entity: ResolverEntity): Promise<EntityResolutionRow> {
  const synced = await syncRelatedEntities(entity, resolution.related ?? []);
  const { data, error } = await db()
    .from("entity_resolutions")
    .update({ synced, synced_at: new Date().toISOString() })
    .eq("id", resolution.id)
    .select(RESOLUTION_COLUMNS)
    .single();
  if (error) throw error;
  return data as EntityResolutionRow;
}

/** syncEntityResolution() as a mutation that refreshes the history. */
export function useSyncEntityResolution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ resolution, entity }: { resolution: EntityResolutionRow; entity: ResolverEntity }) => syncEntityResolution(resolution, entity),
    onSuccess: (saved) => {
      if (changedRelated(saved)) void queryClient.invalidateQueries();
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: entityResolutionsKey }),
  });
}

/** Runs resolutions and refreshes the history and the resolvers' "last resolved" afterwards. */
export function useRunEntityResolution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: Parameters<typeof runEntityResolution>[0]) => runEntityResolution(options),
    onSuccess: (saved) => {
      if (changedRelated(saved)) void queryClient.invalidateQueries();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: entityResolutionsKey });
      void queryClient.invalidateQueries({ queryKey: entityResolversKey });
    },
  });
}

/** Runs a resolver's own check of its fields and secrets ("Test"). Resolves when it passes. */
export async function testEntityResolver(row: EntityResolverRow): Promise<void> {
  const service = resolverService(rowResolverKey(row));
  if (!service) throw new Error(`No app brings the resolver "${rowResolverKey(row)}"`);
  if (!service.test) return;
  await service.test({ settings: resolverSettings(service.definition, row), secretKeys: row.secret_keys ?? [], fetch: resolverFetch(row.id) });
}
