import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useSettingsScopeIds } from "../../../settings/settings";
import { getSupabaseClient } from "../../../supabase/client";
import { entityResolutionsKey, entityResolversKey, rowResolverKey, useEntityResolvers } from "../../../resolvers/data";
import { useResolverDefinitions } from "../../../resolvers/registry";
import { syncableTypes } from "../../../resolvers/sync";
import { RESOLVER_SYNC_QUEUED_EVENT, resolverSyncsKey, runResolverSync, type ResolverSyncRow } from "../../../resolvers/syncRun";

/** How often an open app looks for a queued sync. */
const POLL_MS = 60_000;

/**
 * The open app's runner of bulk syncs, for hosts without the server's (./resolvers/syncServer):
 * claim_resolver_sync() hands it nothing while the server runs them. Leaving (or switching
 * workspace) re-queues what is left.
 */
export function ResolverSyncRunner() {
  const definitions = useResolverDefinitions();
  const bulk = definitions.some((d) => d.syncTypes?.length);
  const resolvers = useEntityResolvers(bulk);
  const needed = (resolvers.data ?? []).some((row) => {
    const definition = definitions.find((d) => d.key === rowResolverKey(row));
    return !!definition && syncableTypes(row, definition).length > 0;
  });
  const { user, workspace } = useSettingsScopeIds();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!needed || !user) return;
    const controller = new AbortController();
    const runner = `browser:${crypto.randomUUID()}`;
    const client = getSupabaseClient() as unknown as SupabaseClient;
    let busy = false;
    async function look() {
      if (busy) return;
      busy = true;
      try {
        while (!controller.signal.aborted) {
          const { data, error } = await client.rpc("claim_resolver_sync", { p_runner: runner });
          if (error) throw error;
          const sync = (data as ResolverSyncRow[] | null)?.[0];
          if (!sync) break;
          void queryClient.invalidateQueries({ queryKey: resolverSyncsKey });
          const { counts } = await runResolverSync({ sync, runner, client, signal: controller.signal });
          void queryClient.invalidateQueries({ queryKey: resolverSyncsKey });
          void queryClient.invalidateQueries({ queryKey: entityResolutionsKey });
          void queryClient.invalidateQueries({ queryKey: entityResolversKey });
          // New or updated entities: any list may have changed.
          if (counts.created || counts.updated) void queryClient.invalidateQueries();
        }
      } catch (error) {
        console.warn("[resolvers] bulk sync runner", error);
      } finally {
        busy = false;
      }
    }
    void look();
    const timer = window.setInterval(() => void look(), POLL_MS);
    const queued = () => void look();
    window.addEventListener(RESOLVER_SYNC_QUEUED_EVENT, queued);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(RESOLVER_SYNC_QUEUED_EVENT, queued);
    };
  }, [needed, user, workspace, queryClient]);

  return null;
}
