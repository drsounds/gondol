import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseFetch } from "../supabase/fetch";
import { RESOLVER_SYNC_COLUMNS, runResolverSync, type ResolverSyncRow } from "./syncRun";

/**
 * The server's runner of bulk syncs, so they go on with the app closed. Resolvers are the apps'
 * code, so it runs in the host's own app server (a server route), not in an edge function:
 *
 * ```ts
 * // src/routes/resolver-sync.run.ts
 * export const Route = createFileRoute("/resolver-sync/run")({
 *   server: {
 *     handlers: {
 *       POST: async ({ request }) => {
 *         const { handleResolverSyncRequest } = await import("gondol/resolvers/syncServer");
 *         setupGondol(); // registers the apps, and with them the resolvers
 *         return handleResolverSyncRequest(request);
 *       },
 *     },
 *   },
 * });
 * ```
 *
 * The database pokes it for each queued sync with `{ syncId }` and a JWT of the sync's owner as the
 * bearer token. The token is all the authority it has: it needs no service role, RLS applies to
 * everything it does, and a caller can only ever run their own syncs. It answers at once (202) and
 * runs in the background; after `maxMs` it re-queues what is left, well within the token's life.
 */

const MAX_AT_ONCE = 5;
const MAX_MS = 45 * 60_000;

let running = 0;

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handleResolverSyncRequest(request: Request, options: { url?: string; key?: string; maxMs?: number } = {}): Promise<Response> {
  const url = options.url ?? process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  const key = options.key ?? process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return json({ error: "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY aren't set" }, 500);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "Sign in first" }, 401);
  const input = (await request.json().catch(() => null)) as { syncId?: unknown } | null;
  const syncId = input?.syncId;
  if (typeof syncId !== "string" || !/^[0-9a-f-]{36}$/i.test(syncId)) return json({ error: "syncId is required" }, 422);
  // Busy: it stays as it is and the database queues it again once its heartbeat is stale.
  if (running >= MAX_AT_ONCE) return json({ error: "Busy" }, 429);

  const clientFor = (headers: Record<string, string>): SupabaseClient =>
    createClient(url, key, { global: { fetch: createSupabaseFetch(key), headers }, accessToken: async () => token });

  const runner = `server:${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const { data, error } = await clientFor({})
    .from("entity_resolver_syncs")
    .update({ runner, heartbeat_at: now })
    .eq("id", syncId)
    .eq("status", "running")
    .is("runner", null)
    .select(RESOLVER_SYNC_COLUMNS)
    .maybeSingle();
  if (error) return json({ error: error.message }, error.code === "PGRST301" ? 401 : 500);
  if (!data) return json({ error: "Nothing to run" }, 409);
  const sync = data as unknown as ResolverSyncRow;
  // Only the host's own headers (the workspace, …) go along, never ones that would change who asks.
  const headers = Object.fromEntries(Object.entries(sync.headers ?? {}).filter(([name, value]) => /^x-[a-z0-9-]+$/i.test(name) && typeof value === "string"));

  running++;
  void runResolverSync({ sync, runner, client: clientFor(headers), deadline: Date.now() + (options.maxMs ?? MAX_MS) })
    .catch((failure: unknown) => console.error(`[resolver-sync] ${syncId} failed`, failure))
    .finally(() => running--);
  return json({ ok: true }, 202);
}
