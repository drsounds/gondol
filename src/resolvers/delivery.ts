import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { answer, defineHook, resolutionsOf, type Resolution } from "../apps/contributions";
import type { ManifestResolverEndpoint } from "../apps/manifest";
import { toEntityUri, type EntityType } from "../entities/uri";
import { FILE_REFERENCE } from "../../supabase/functions/_shared/deliveryLinkedData";
import { getSupabaseClient } from "../supabase/client";
import { sessionUserId } from "../supabase/session";
import { packageToJsonLd } from "./linkedData";
import { RESOLVER_COLUMNS, entityResolversKey, missingSecrets, resolverFetch, resolverSettings, rowResolverKey, type EntityResolverRow } from "./data";
import type { DeliverContext, DeliverResult, DeliveredFile, DeliveryFile, DeliveryPackage, PreviousDelivery, TransferRequest } from "./deliveryTypes";
import type { ResolverHostContext } from "./related";
import { resolverService } from "./registry";
import type { ResolverDefinition, ResolverEntity, ResolverExternalId, ResolverExternalUri } from "./types";

export * from "./deliveryTypes";

/**
 * Upstream sync: a resolver with `deliveryTypes` in its manifest sends the user's entities, with
 * their media files, to its source. The app that owns a type answers `deliverySourceHook` with what
 * goes (metadata and files); the resolver's `deliver()` transfers the files through the server, or
 * the delivery is published at one of the manifest's `endpoints` (public, or protected by an access
 * key) for the source to fetch. Every attempt is an `entity_deliveries` row: the data and files
 * delivered, the source's ids, and a revision that goes up when what was delivered changed.
 */

/** Collects what is delivered of the entities of the types an app owns. */
export interface DeliverySource {
  types: string[];
  collect(entity: ResolverEntity, context?: ResolverHostContext): Promise<DeliveryPackage>;
}

export const deliverySourceHook = defineHook<DeliverySource>("gondol.resolverDeliverySource");

/** An app's answer to deliverySourceHook, for its bundle's `resolutions`. */
export function deliverySourceResolution(source: DeliverySource): Resolution {
  return answer<DeliverySource>(deliverySourceHook, source);
}

/** The source of a type's packages, or null when no app delivers it. */
export function deliverySource(type: string): DeliverySource | null {
  return resolutionsOf(deliverySourceHook).find((a) => a.value.types.includes(type))?.value ?? null;
}

/** Whether a set-up resolver delivers entities of `type`. */
export function rowDeliversType(row: Pick<EntityResolverRow, "enabled" | "entity_types">, definition: Pick<ResolverDefinition, "deliveryTypes">, type: string): boolean {
  if (!row.enabled || !definition.deliveryTypes?.includes(type)) return false;
  return !row.entity_types?.length || row.entity_types.includes(type);
}

/** The ways a resolver delivers: to the source (null) when it may call hosts, and at its endpoints. */
export function deliveryDestinations(definition: Pick<ResolverDefinition, "hosts" | "endpoints">): (ManifestResolverEndpoint | null)[] {
  return [...(definition.hosts.length ? [null] : []), ...(definition.endpoints ?? [])];
}

export const DELIVERY_STATUSES = ["delivering", "delivered", "failed", "withdrawn"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** One delivery of one entity (`entity_deliveries`). */
export type EntityDeliveryRow = {
  id: string;
  user_id: string;
  resolver_id: string | null;
  app_id: string;
  resolver: string;
  entity_type: string;
  entity_id: string;
  /** The manifest endpoint it was published at; "" when it was sent to the source. */
  endpoint: string;
  endpoint_id: string | null;
  status: DeliveryStatus;
  /** Goes up by one each time what is delivered differs from the previous delivery's (set by the database). */
  revision: number;
  changed: boolean;
  changes: Record<string, { from?: unknown; to?: unknown }>;
  title: string | null;
  data: Record<string, unknown>;
  files: DeliveredFile[];
  /** packageHash() of what was collected. */
  package_hash: string;
  external_uri: string | null;
  external_ids: ResolverExternalId[];
  external_uris: ResolverExternalUri[];
  response: Record<string, unknown> | null;
  error: string | null;
  duration_ms: number | null;
  started_at: string;
  delivered_at: string | null;
  withdrawn_at: string | null;
  identifier: string | null;
  slug: string | null;
};

/** An address deliveries of one entity are published at (`entity_delivery_endpoints`). */
export type EntityDeliveryEndpointRow = {
  id: string;
  user_id: string;
  resolver_id: string;
  entity_type: string;
  entity_id: string;
  endpoint: string;
  access: "public" | "protected";
  /** The unguessable part of its address (set by the database). */
  token: string;
  enabled: boolean;
  /** Set by create_entity_delivery_key(); the key itself is shown once and kept hashed. */
  key_created_at: string | null;
  last_fetched_at: string | null;
  fetch_count: number;
  created_at: string;
};

const DELIVERY_COLUMNS =
  "id,user_id,resolver_id,app_id,resolver,entity_type,entity_id,endpoint,endpoint_id,status,revision,changed,changes,title,data,files,package_hash,external_uri,external_ids,external_uris,response,error,duration_ms,started_at,delivered_at,withdrawn_at,identifier,slug";
const ENDPOINT_COLUMNS = "id,user_id,resolver_id,entity_type,entity_id,endpoint,access,token,enabled,key_created_at,last_fetched_at,fetch_count,created_at";

export const entityDeliveriesKey = ["gondol", "resolvers", "deliveries"] as const;
export const entityDeliveryEndpointsKey = ["gondol", "resolvers", "delivery-endpoints"] as const;

const db = (client?: SupabaseClient) => client ?? (getSupabaseClient() as unknown as SupabaseClient);

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error));

/** At most this many files go with one delivery. */
export const MAX_DELIVERY_FILES = 500;

/** The address of an endpoint: the host's `entity-delivery` edge function and the endpoint's token. */
export function deliveryEndpointUrl(token: string, supabaseUrl?: string): string {
  const base = supabaseUrl ?? (getSupabaseClient() as unknown as { supabaseUrl: string }).supabaseUrl;
  return `${base.replace(/\/+$/, "")}/functions/v1/entity-delivery/${token}`;
}

/** JSON with its object keys in order, so equal values read the same. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableJson(v ?? null)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** What identifies a package's contents, to tell whether anything changed since it was delivered. */
export async function packageHash(pack: DeliveryPackage): Promise<string> {
  const files = [...pack.files]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ key, role, name, mimeType, sizeBytes, url, storage, mediaId, entityUri }) => ({ key, role, name, mimeType, sizeBytes, url, storage, mediaId, entityUri }));
  const bytes = new TextEncoder().encode(stableJson({ title: pack.title, data: pack.data, files }));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Throws when a package can't be delivered as collected. */
export function checkPackage(pack: DeliveryPackage): void {
  if (pack.files.length > MAX_DELIVERY_FILES) throw new Error(`At most ${MAX_DELIVERY_FILES} files go with one delivery`);
  const keys = new Set<string>();
  for (const file of pack.files) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(file.key)) throw new Error(`Not a file key: "${file.key}"`);
    if (keys.has(file.key)) throw new Error(`Two files with the key "${file.key}"`);
    keys.add(file.key);
  }
}

/** A delivery's JSON-LD as it is kept: its files by key, which the endpoint turns into addresses. */
export function keptLinkedData(entity: ResolverEntity, pack: DeliveryPackage): Record<string, unknown> {
  return packageToJsonLd(entity, pack, { fileUrl: (file) => `${FILE_REFERENCE}${file.key}` });
}

/** What the entity-resolver function answers a transfer. */
export interface TransferredResponse {
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  body: string;
  transferred: { bytes: number | null; sha256: string | null };
}

type Send = (file: DeliveryFile, request: TransferRequest) => Promise<TransferredResponse>;

/** Transfers through the `entity-resolver` edge function for one of the user's resolvers. */
export function resolverTransfer(resolverId: string, signal?: AbortSignal, client?: SupabaseClient): Send {
  return async (file, request) => {
    signal?.throwIfAborted();
    const { data, error } = await db(client).functions.invoke<TransferredResponse>("entity-resolver", {
      body: {
        resolverId,
        url: request.url,
        method: request.method ?? "PUT",
        headers: request.headers ?? {},
        file: { url: file.url, storage: file.storage, name: file.name, mimeType: file.mimeType },
        multipart: request.multipart,
      },
    });
    if (error) {
      const context = (error as { context?: Response }).context;
      const body = context && typeof context.json === "function" ? ((await context.json().catch(() => null)) as { error?: string } | null) : null;
      throw new Error(body?.error ?? errorMessage(error));
    }
    if (!data) throw new Error("The entity-resolver function answered nothing");
    signal?.throwIfAborted();
    return data;
  };
}

/**
 * The `transfer()` a resolver's `deliver()` gets, keeping what happened to each file in `files`
 * and calling `onChange` after every one.
 */
export function trackedTransfer(files: DeliveredFile[], send: Send, onChange: () => Promise<void> = async () => undefined): DeliverContext["transfer"] {
  return async (fileKey, request) => {
    const index = files.findIndex((f) => f.key === fileKey);
    if (index < 0) throw new Error(`The delivery has no file "${fileKey}"`);
    const { key, role, name, mimeType, sizeBytes, url, storage, mediaId, entityUri } = files[index]!;
    const file: DeliveryFile = { key, role, name, mimeType, sizeBytes, url, storage, mediaId, entityUri };
    let answered: TransferredResponse;
    try {
      answered = await send(file, request);
    } catch (error) {
      files[index] = { ...file, status: "failed", destination: request.url, error: errorMessage(error).slice(0, 500) };
      await onChange();
      throw error;
    }
    // A redirect is an answer too: resumable uploads give their next address with one.
    const ok = answered.status >= 200 && answered.status < 400;
    files[index] = {
      ...file,
      status: ok ? "sent" : "failed",
      destination: request.url,
      httpStatus: answered.status,
      bytes: answered.transferred.bytes ?? undefined,
      sha256: answered.transferred.sha256 ?? undefined,
      error: ok ? undefined : answered.body.slice(0, 500) || answered.statusText,
      transferredAt: new Date().toISOString(),
    };
    await onChange();
    const empty = answered.status === 204 || answered.status === 205 || answered.status === 304;
    return new Response(empty ? null : answered.body, { status: answered.status, statusText: answered.statusText ?? "", headers: answered.headers ?? {} });
  };
}

/** The files once `deliver()` is done: what wasn't transferred is published at the endpoint, or skipped. */
export function finishedFiles(files: DeliveredFile[], published: boolean, result: DeliverResult | null): DeliveredFile[] {
  return files.map((file) => {
    const status = file.status !== "pending" ? file.status : result && published ? "published" : "skipped";
    return { ...file, ...result?.files?.[file.key], status };
  });
}

/** The last successful (or since withdrawn) delivery of a resolver row's kind of an entity to one destination. */
async function previousDelivery(row: EntityResolverRow, entity: ResolverEntity, endpoint: string, client?: SupabaseClient): Promise<(PreviousDelivery & { status: DeliveryStatus }) | null> {
  const { data, error } = await db(client)
    .from("entity_deliveries")
    .select(DELIVERY_COLUMNS)
    .eq("user_id", row.user_id)
    .eq("app_id", row.app_id)
    .eq("resolver", row.resolver)
    .eq("entity_type", entity.type)
    .eq("entity_id", entity.id)
    .eq("endpoint", endpoint)
    .in("status", ["delivered", "withdrawn"])
    .order("delivered_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const found = data as unknown as EntityDeliveryRow | null;
  if (!found?.delivered_at) return null;
  return {
    revision: found.revision,
    data: found.data ?? {},
    files: found.files ?? [],
    externalUri: found.external_uri,
    externalIds: found.external_ids ?? [],
    externalUris: found.external_uris ?? [],
    deliveredAt: found.delivered_at,
    status: found.status,
  };
}

/** The endpoint row of an entity at one of a resolver's endpoints, made (or switched on again) as needed. */
async function ensureEndpoint(row: EntityResolverRow, entity: ResolverEntity, endpoint: ManifestResolverEndpoint, client?: SupabaseClient): Promise<EntityDeliveryEndpointRow> {
  const key = { resolver_id: row.id, entity_type: entity.type, entity_id: entity.id, endpoint: endpoint.id };
  const found = await db(client).from("entity_delivery_endpoints").select(ENDPOINT_COLUMNS).match(key).maybeSingle();
  if (found.error) throw found.error;
  const existing = found.data as unknown as EntityDeliveryEndpointRow | null;
  if (existing?.enabled && existing.access === endpoint.access) return existing;
  const query = existing
    ? db(client).from("entity_delivery_endpoints").update({ enabled: true, access: endpoint.access }).eq("id", existing.id)
    : db(client).from("entity_delivery_endpoints").insert({ ...key, access: endpoint.access });
  const saved = await query.select(ENDPOINT_COLUMNS).single();
  if (saved.error) throw saved.error;
  return saved.data as unknown as EntityDeliveryEndpointRow;
}

function deliveringService(row: EntityResolverRow) {
  const service = resolverService(rowResolverKey(row));
  if (!service) throw new Error(`No app brings the resolver "${rowResolverKey(row)}"`);
  if (!service.deliver) throw new Error(`"${service.definition.name}" doesn't deliver`);
  return service;
}

/** Collects what would be delivered of an entity. */
export async function collectPackage(entity: ResolverEntity, client?: SupabaseClient): Promise<DeliveryPackage> {
  const source = deliverySource(entity.type);
  if (!source) throw new Error(`Nothing collects deliveries of "${entity.type}"`);
  const pack = await source.collect(entity, { client });
  checkPackage(pack);
  return pack;
}

/**
 * Delivers an entity with one of the user's resolvers and tracks it as an `entity_deliveries` row,
 * written before anything is sent and after every file. A delivery that throws is recorded as
 * `failed` with its message; the row is returned either way.
 */
export async function runEntityDelivery(options: {
  row: EntityResolverRow;
  entity: ResolverEntity;
  /** The id of the manifest endpoint to publish at; null or absent to send it to the source. */
  endpoint?: string | null;
  signal?: AbortSignal;
  client?: SupabaseClient;
  /** The package, when it is already collected. */
  pack?: DeliveryPackage;
}): Promise<EntityDeliveryRow> {
  const { row, entity, signal, client } = options;
  const service = deliveringService(row);
  const definition = service.definition;
  if (!rowDeliversType(row, definition, entity.type)) throw new Error(`"${row.name}" doesn't deliver this kind of entity`);
  const missing = missingSecrets(definition, row);
  if (missing.length) throw new Error(`Set ${missing.join(", ")} in the resolver first`);
  const endpoint = deliveryDestinations(definition).find((d) => (d?.id ?? "") === (options.endpoint ?? ""));
  if (endpoint === undefined) throw new Error(options.endpoint ? `The resolver has no endpoint "${options.endpoint}"` : "Choose an endpoint to publish at");
  const pack = options.pack ?? (await collectPackage(entity, client));
  const endpointId = endpoint?.id ?? "";
  const previous = await previousDelivery(row, entity, endpointId, client);
  const published = endpoint ? await ensureEndpoint(row, entity, endpoint, client) : null;
  const files: DeliveredFile[] = pack.files.map((file) => ({ ...file, status: "pending" }));
  const started = Date.now();

  const inserted = await db(client)
    .from("entity_deliveries")
    .insert({
      resolver_id: row.id,
      app_id: row.app_id,
      resolver: row.resolver,
      entity_type: entity.type,
      entity_id: entity.id,
      endpoint: endpointId,
      endpoint_id: published?.id ?? null,
      status: "delivering",
      title: (pack.title ?? entity.name)?.slice(0, 500) ?? null,
      data: pack.data,
      files,
      linked_data: keptLinkedData(entity, pack),
      package_hash: await packageHash(pack),
    })
    .select("id")
    .single();
  if (inserted.error) throw inserted.error;
  const id = (inserted.data as { id: string }).id;
  const write = async (values: Record<string, unknown>) => {
    const saved = await db(client).from("entity_deliveries").update(values).eq("id", id).select(DELIVERY_COLUMNS).single();
    if (saved.error) throw saved.error;
    return saved.data as unknown as EntityDeliveryRow;
  };

  try {
    const result = await service.deliver!({
      entity,
      package: pack,
      jsonLd: packageToJsonLd(entity, pack),
      // A withdrawn delivery isn't at the source any more.
      previous: previous?.status === "delivered" ? previous : null,
      endpoint,
      settings: resolverSettings(definition, row),
      secretKeys: row.secret_keys ?? [],
      fetch: resolverFetch(row.id, signal, client),
      transfer: trackedTransfer(files, resolverTransfer(row.id, signal, client), async () => void (await write({ files }))),
      signal,
    });
    return await write({
      status: "delivered",
      data: result.data ?? pack.data,
      ...(result.data ? { linked_data: keptLinkedData(entity, { ...pack, data: result.data }) } : {}),
      files: finishedFiles(files, !!endpoint, result),
      external_uri: result.externalUri ?? null,
      external_ids: result.externalIds ?? [],
      external_uris: result.externalUris ?? [],
      response: result.response ?? null,
      delivered_at: new Date().toISOString(),
      duration_ms: Date.now() - started,
    });
  } catch (error) {
    return write({
      status: "failed",
      files: finishedFiles(files, false, null),
      error: errorMessage(error).slice(0, 2000),
      duration_ms: Date.now() - started,
    });
  }
}

/**
 * Takes an entity's delivery back: asks the resolver to (when it can), stops serving its endpoint
 * and marks the deliveries to the same destination `withdrawn`.
 */
export async function withdrawEntityDelivery(row: EntityResolverRow, delivery: EntityDeliveryRow, client?: SupabaseClient): Promise<void> {
  const service = deliveringService(row);
  const entity: ResolverEntity = {
    uri: toEntityUri(delivery.entity_type as EntityType, delivery.entity_id),
    type: delivery.entity_type,
    id: delivery.entity_id,
    name: delivery.title ?? undefined,
  };
  const previous = await previousDelivery(row, entity, delivery.endpoint, client);
  if (previous?.status !== "delivered") return;
  await service.withdraw?.({
    entity,
    delivery: previous,
    endpoint: service.definition.endpoints?.find((e) => e.id === delivery.endpoint) ?? null,
    settings: resolverSettings(service.definition, row),
    secretKeys: row.secret_keys ?? [],
    fetch: resolverFetch(row.id, undefined, client),
  });
  if (delivery.endpoint_id) {
    const { error } = await db(client).from("entity_delivery_endpoints").update({ enabled: false }).eq("id", delivery.endpoint_id);
    if (error) throw error;
  }
  const { error } = await db(client)
    .from("entity_deliveries")
    .update({ status: "withdrawn", withdrawn_at: new Date().toISOString() })
    .eq("user_id", row.user_id)
    .eq("app_id", row.app_id)
    .eq("resolver", row.resolver)
    .eq("entity_type", delivery.entity_type)
    .eq("entity_id", delivery.entity_id)
    .eq("endpoint", delivery.endpoint)
    .eq("status", "delivered");
  if (error) throw error;
}

/** What is delivered now: per entity and destination, the latest successful delivery unless it was withdrawn. */
export function liveDeliveries<T extends Pick<EntityDeliveryRow, "entity_type" | "entity_id" | "endpoint" | "status" | "delivered_at">>(rows: readonly T[]): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    if (!row.delivered_at) continue;
    const key = `${row.entity_type}:${row.entity_id}:${row.endpoint}`;
    const seen = latest.get(key);
    if (!seen || seen.delivered_at! < row.delivered_at) latest.set(key, row);
  }
  return [...latest.values()].filter((row) => row.status === "delivered");
}

export interface UpstreamSyncCounts {
  delivered: number;
  unchanged: number;
  failed: number;
}

/**
 * Brings the source up to date: collects every entity a resolver has delivered (and not withdrawn)
 * again, and delivers those whose metadata or files changed, to where they went before. Addresses
 * the user switched off are left alone.
 */
export async function syncUpstream(row: EntityResolverRow, options: { signal?: AbortSignal; client?: SupabaseClient } = {}): Promise<UpstreamSyncCounts> {
  const { signal, client } = options;
  const { data, error } = await db(client)
    .from("entity_deliveries")
    .select("entity_type,entity_id,endpoint,status,delivered_at,package_hash,title")
    .eq("resolver_id", row.id)
    .not("delivered_at", "is", null)
    .order("delivered_at", { ascending: false })
    .limit(1000);
  if (error) throw error;
  const off = await db(client).from("entity_delivery_endpoints").select("entity_type,entity_id,endpoint").eq("resolver_id", row.id).eq("enabled", false);
  if (off.error) throw off.error;
  const targetOf = (d: { entity_type: string; entity_id: string; endpoint: string }) => `${d.entity_type}:${d.entity_id}:${d.endpoint}`;
  const switchedOff = new Set((off.data as { entity_type: string; entity_id: string; endpoint: string }[]).map(targetOf));
  const counts: UpstreamSyncCounts = { delivered: 0, unchanged: 0, failed: 0 };
  for (const delivery of liveDeliveries((data ?? []) as unknown as EntityDeliveryRow[]).filter((d) => !switchedOff.has(targetOf(d)))) {
    signal?.throwIfAborted();
    const entity: ResolverEntity = {
      uri: toEntityUri(delivery.entity_type as EntityType, delivery.entity_id),
      type: delivery.entity_type,
      id: delivery.entity_id,
      name: delivery.title ?? undefined,
    };
    try {
      const pack = await collectPackage(entity, client);
      if ((await packageHash(pack)) === delivery.package_hash) counts.unchanged++;
      else {
        const saved = await runEntityDelivery({ row, entity, endpoint: delivery.endpoint || null, pack, signal, client });
        if (saved.status === "delivered") counts.delivered++;
        else counts.failed++;
      }
    } catch (failure) {
      if (signal?.aborted) throw failure;
      counts.failed++;
    }
  }
  return counts;
}

/** The user's deliveries, newest first: of one entity, or all of them. Refreshed while one is going. */
export function useEntityDeliveries(filter: { entityType?: string; entityId?: string; limit?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: [...entityDeliveriesKey, filter.entityType ?? null, filter.entityId ?? null, filter.limit ?? 200],
    enabled,
    refetchInterval: (query) => ((query.state.data as EntityDeliveryRow[] | undefined)?.some((d) => d.status === "delivering") ? 3000 : false),
    queryFn: async () => {
      const userId = await sessionUserId();
      let query = db().from("entity_deliveries").select(DELIVERY_COLUMNS).eq("user_id", userId);
      if (filter.entityType) query = query.eq("entity_type", filter.entityType);
      if (filter.entityId) query = query.eq("entity_id", filter.entityId);
      const { data, error } = await query.order("started_at", { ascending: false }).limit(filter.limit ?? 200);
      if (error) throw error;
      return (data ?? []) as unknown as EntityDeliveryRow[];
    },
  });
}

/** The addresses an entity is (or was) published at. */
export function useEntityDeliveryEndpoints(entityType: string | undefined, entityId: string | undefined) {
  return useQuery({
    queryKey: [...entityDeliveryEndpointsKey, entityType ?? null, entityId ?? null],
    enabled: !!entityType && !!entityId,
    // Their tokens are what lets anyone read them.
    meta: { persist: false },
    queryFn: async () => {
      const userId = await sessionUserId();
      const { data, error } = await db()
        .from("entity_delivery_endpoints")
        .select(ENDPOINT_COLUMNS)
        .eq("user_id", userId)
        .eq("entity_type", entityType!)
        .eq("entity_id", entityId!)
        .order("created_at");
      if (error) throw error;
      return (data ?? []) as unknown as EntityDeliveryEndpointRow[];
    },
  });
}

function useRefreshDeliveries() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: entityDeliveriesKey });
    void queryClient.invalidateQueries({ queryKey: entityDeliveryEndpointsKey });
    void queryClient.invalidateQueries({ queryKey: entityResolversKey });
  };
}

export function useRunEntityDelivery() {
  const refresh = useRefreshDeliveries();
  return useMutation({ mutationFn: (options: Parameters<typeof runEntityDelivery>[0]) => runEntityDelivery(options), onSettled: refresh });
}

export function useWithdrawEntityDelivery() {
  const refresh = useRefreshDeliveries();
  return useMutation({
    mutationFn: async (delivery: EntityDeliveryRow) => {
      const { data, error } = await db().from("entity_resolvers").select(RESOLVER_COLUMNS).eq("id", delivery.resolver_id!).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("The resolver that delivered it is gone");
      await withdrawEntityDelivery(data as unknown as EntityResolverRow, delivery);
    },
    onSettled: refresh,
  });
}

export function useSyncUpstream() {
  const refresh = useRefreshDeliveries();
  return useMutation({ mutationFn: (row: EntityResolverRow) => syncUpstream(row), onSettled: refresh });
}

export function useDeleteEntityDelivery() {
  const refresh = useRefreshDeliveries();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db().from("entity_deliveries").delete().eq("id", id);
      if (error) throw error;
    },
    onSettled: refresh,
  });
}

/** Switches an endpoint on or off. */
export function useSetDeliveryEndpoint() {
  const refresh = useRefreshDeliveries();
  return useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await db().from("entity_delivery_endpoints").update({ enabled }).eq("id", id);
      if (error) throw error;
    },
    onSettled: refresh,
  });
}

/** Makes (replaces) a protected endpoint's access key; the answer is the only time it can be read. */
export function useCreateDeliveryKey() {
  const refresh = useRefreshDeliveries();
  return useMutation({
    mutationFn: async (endpointId: string) => {
      const { data, error } = await db().rpc("create_entity_delivery_key", { p_endpoint_id: endpointId });
      if (error) throw error;
      return data as unknown as string;
    },
    onSettled: refresh,
  });
}
