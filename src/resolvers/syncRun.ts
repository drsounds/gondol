import type { SupabaseClient } from "@supabase/supabase-js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseEntityUri } from "../entities/uri";
import { getSupabaseClient } from "../supabase/client";
import { sessionUserId } from "../supabase/session";
import {
  RESOLVER_COLUMNS,
  hasResolution,
  missingSecrets,
  resolverFetch,
  resolverSettings,
  rowResolverKey,
  runEntityResolution,
  type EntityResolverRow,
} from "./data";
import { resolverService } from "./registry";
import { externalImporter, hitRefs } from "./search";
import { SYNC_PAGE, syncableTypes, walkResolverSync, type ResolverSyncCounts, type ResolverSyncPosition, type ResolverSyncProgress } from "./sync";
import { targetKey, type ResolverSearchHit } from "./types";

/**
 * Bulk syncs as the database keeps them (`entity_resolver_syncs`): queued by hand
 * (queue_resolver_sync()) or on the resolver's schedule, claimed by one runner, either the server's
 * (./syncServer.ts) or an open app's (claim_resolver_sync()), and run by runResolverSync().
 */

export const RESOLVER_SYNC_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type ResolverSyncStatus = (typeof RESOLVER_SYNC_STATUSES)[number];

export type ResolverSyncRow = {
  id: string;
  user_id: string;
  resolver_id: string;
  trigger: "manual" | "schedule";
  status: ResolverSyncStatus;
  /** Request headers its queries are sent with (the host's, e.g. the workspace it was queued in). */
  headers: Record<string, string>;
  position: ResolverSyncPosition | null;
  counts: Partial<ResolverSyncCounts>;
  error: string | null;
  /** Who is running it; null while nobody has claimed it. */
  runner: string | null;
  queued_at: string;
  started_at: string | null;
  heartbeat_at: string | null;
  finished_at: string | null;
};

export const RESOLVER_SYNC_COLUMNS = "id,user_id,resolver_id,trigger,status,headers,position,counts,error,runner,queued_at,started_at,heartbeat_at,finished_at";

export const resolverSyncsKey = ["gondol", "resolvers", "syncs"] as const;

/** Dispatched on window when a sync is queued, so an open app's runner looks at once. */
export const RESOLVER_SYNC_QUEUED_EVENT = "gondol:resolver-sync-queued";

const db = () => getSupabaseClient() as unknown as SupabaseClient;

export const isActiveSync = (sync: Pick<ResolverSyncRow, "status">) => sync.status === "queued" || sync.status === "running";

/** One of the user's resolvers' latest bulk syncs, newest first; refreshed while one is going. */
export function useResolverSyncs(resolverId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...resolverSyncsKey, resolverId ?? null],
    enabled: enabled && !!resolverId,
    meta: { persist: false },
    refetchInterval: (query) => ((query.state.data as ResolverSyncRow[] | undefined)?.some(isActiveSync) ? 3000 : 60_000),
    queryFn: async () => {
      const userId = await sessionUserId();
      const { data, error } = await db()
        .from("entity_resolver_syncs")
        .select(RESOLVER_SYNC_COLUMNS)
        .eq("user_id", userId)
        .eq("resolver_id", resolverId!)
        .order("queued_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data ?? []) as unknown as ResolverSyncRow[];
    },
  });
}

/** Queues a bulk sync of a resolver (or answers the one already queued or running). */
export function useQueueResolverSync() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (resolverId: string) => {
      const { error } = await db().rpc("queue_resolver_sync", { p_resolver_id: resolverId });
      if (error) throw error;
    },
    onSuccess: () => window.dispatchEvent(new Event(RESOLVER_SYNC_QUEUED_EVENT)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: resolverSyncsKey }),
  });
}

/** Cancels a queued or running sync; what it has imported stays. */
export function useCancelResolverSync() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db()
        .from("entity_resolver_syncs")
        .update({ status: "cancelled", finished_at: new Date().toISOString() })
        .eq("id", id)
        .in("status", ["queued", "running"]);
      if (error) throw error;
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: resolverSyncsKey }),
  });
}

/** Imports one hit and, unless this resolver already has looked it up, resolves it. */
async function syncHit(row: EntityResolverRow, hit: ResolverSearchHit, client: SupabaseClient, signal?: AbortSignal): Promise<"created" | "updated" | "unchanged"> {
  const importer = externalImporter(hit.type);
  if (!importer) throw new Error(`Nothing imports "${hit.type}"`);
  const imported = await importer.import(hit, { client });
  const parsed = parseEntityUri(imported.uri);
  if (!parsed) throw new Error(`Not an entity: ${imported.uri}`);
  const entity = { uri: imported.uri, type: parsed.entityType, id: parsed.entityId, name: hit.title };
  const target = { externalUri: hit.externalUri, label: `${hit.externalUri.type} · ${hit.externalUri.value}` };
  if (!imported.created && (await hasResolution(row, entity, targetKey(target), client))) return "unchanged";
  const resolution = await runEntityResolution({ row, entity, target, refs: hitRefs(hit), client, signal });
  if (resolution.status === "failed") throw new Error(resolution.error ?? "The lookup failed");
  return imported.created ? "created" : "updated";
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs a sync this runner has claimed, from where it is: walks the resolver's source within its
 * constraints, importing and resolving what is new, and keeps the progress on the row. Stops when
 * done, cancelled, or (`deadline`, `signal`) leaves the rest queued for another run. Resolves to
 * the counts either way; a failure is written on the row, not thrown.
 */
export async function runResolverSync(options: {
  sync: ResolverSyncRow;
  runner: string;
  client: SupabaseClient;
  /** Stop and re-queue after this time (ms since the epoch). */
  deadline?: number;
  signal?: AbortSignal;
  /** The pause between entities, to go easy on the source. */
  pauseMs?: number;
}): Promise<ResolverSyncProgress> {
  const { sync, runner, client, deadline, signal, pauseMs = 250 } = options;
  let latest: ResolverSyncProgress = { position: sync.position, counts: sync.counts as ResolverSyncCounts, error: sync.error };
  /** Writes to the row while it is still this runner's; false once it isn't (cancelled). */
  const write = async (values: Record<string, unknown>) => {
    const { data, error } = await client
      .from("entity_resolver_syncs")
      .update({ ...values, heartbeat_at: new Date().toISOString() })
      .eq("id", sync.id)
      .eq("runner", runner)
      .eq("status", "running")
      .select("id");
    if (error) throw error;
    return !!data?.length;
  };
  const finish = (status: "succeeded" | "failed", error: string | null) =>
    write({ status, error, position: latest.position, counts: latest.counts, finished_at: new Date().toISOString() });
  const requeue = () => write({ status: "queued", runner: null, position: latest.position, counts: latest.counts, error: latest.error });
  try {
    const { data, error } = await client.from("entity_resolvers").select(RESOLVER_COLUMNS).eq("id", sync.resolver_id).maybeSingle();
    if (error) throw error;
    const row = data as unknown as EntityResolverRow | null;
    if (!row) throw new Error("The resolver is gone");
    if (!row.enabled) throw new Error("The resolver is turned off");
    const service = resolverService(rowResolverKey(row));
    if (!service?.browse) throw new Error(`"${rowResolverKey(row)}" can't be bulk synced`);
    const missing = missingSecrets(service.definition, row);
    if (missing.length) throw new Error(`Set ${missing.join(", ")} in the resolver first`);
    const types = syncableTypes(row, service.definition).filter((type) => externalImporter(type));
    if (!types.length) throw new Error("Set conditions on the resolver first: a bulk sync only imports what meets them");
    const { outcome, progress } = await walkResolverSync({
      definition: service.definition,
      constraints: row.constraints,
      types,
      limit: row.sync_limit,
      start: latest,
      steps: {
        browse: (type, constraints, cursor) =>
          service.browse!({
            type,
            constraints,
            cursor,
            limit: SYNC_PAGE,
            settings: resolverSettings(service.definition, row),
            secretKeys: row.secret_keys ?? [],
            fetch: resolverFetch(row.id, signal, client),
            signal,
          }),
        sync: async (hit) => {
          const done = await syncHit(row, hit, client, signal);
          if (done !== "unchanged" && pauseMs) await pause(pauseMs);
          return done;
        },
        save: (progress) => {
          latest = progress;
          return write({ position: progress.position, counts: progress.counts, error: progress.error });
        },
        shouldYield: () => !!signal?.aborted || (deadline !== undefined && Date.now() >= deadline),
      },
    });
    latest = progress;
    if (outcome === "done") await finish("succeeded", progress.error);
    else if (outcome === "yield") await requeue();
  } catch (error) {
    if (signal?.aborted) await requeue();
    else {
      const message = error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error);
      await finish("failed", message.slice(0, 2000));
    }
  }
  return latest;
}
