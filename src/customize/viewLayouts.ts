import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../supabase/client";
import { useSettingsScopeIds } from "../settings/settings";
import type { Json } from "../supabase/types";
import { LAYOUT_VERSION, resolveLayout, type LayoutScope, type ViewLayout } from "./layout";

/**
 * Stored layouts of customizable views (./layout.ts), in the host's `view_layouts` table: one row
 * per scope (`user` + the account, `workspace` + the open workspace, `site` + the site served) and
 * view id. Access follows app settings: the user's own, a workspace's written by its admins, a site's
 * by its owner (`app_settings_can_read()`/`app_settings_can_write()`).
 */

export const viewLayoutsKey = (viewId: string) => ["gondol", "view-layouts", viewId] as const;

export interface ViewLayoutsState {
  /** The layout in effect, or null for the view's defaults. */
  layout: ViewLayout | null;
  /** Where it comes from. */
  scope: LayoutScope | "default";
  /** What each scope stores, for editing one of them. */
  stored: Partial<Record<LayoutScope, unknown>>;
  /** The ids each scope means here. */
  scopeIds: Record<LayoutScope, string | null>;
  loading: boolean;
}

export function useViewLayout(viewId: string, { enabled = true }: { enabled?: boolean } = {}): ViewLayoutsState {
  const scopeIds = useSettingsScopeIds();
  const ids = [scopeIds.user, scopeIds.workspace, scopeIds.site].filter((id): id is string => !!id);
  const query = useQuery({
    queryKey: [...viewLayoutsKey(viewId), scopeIds.user, scopeIds.workspace, scopeIds.site],
    enabled: enabled && !!scopeIds.user && !!viewId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("view_layouts").select("scope, scope_id, layout").eq("view_id", viewId).in("scope_id", ids);
      if (error) throw error;
      const stored: Partial<Record<LayoutScope, unknown>> = {};
      for (const row of data ?? []) {
        const scope = row.scope as LayoutScope;
        if (scopeIds[scope] === row.scope_id) stored[scope] = row.layout;
      }
      return stored;
    },
  });
  const stored = query.data ?? {};
  const { layout, scope } = resolveLayout(stored);
  return { layout, scope, stored, scopeIds, loading: query.isLoading };
}

/** Stores a view's layout at a scope, or removes it (`layout: null`: back to what the next scope says). */
export function useSaveViewLayout(viewId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ scope, scopeId, layout }: { scope: LayoutScope; scopeId: string; layout: ViewLayout | null }) => {
      if (!layout) {
        const { error } = await supabase.from("view_layouts").delete().eq("scope", scope).eq("scope_id", scopeId).eq("view_id", viewId);
        if (error) throw error;
        return;
      }
      const { error } = await supabase
        .from("view_layouts")
        .upsert(
          { scope, scope_id: scopeId, view_id: viewId, layout: layout as unknown as Json, schema_version: LAYOUT_VERSION },
          { onConflict: "scope,scope_id,view_id" },
        );
      if (error) throw error;
    },
    onMutate: async ({ scope, layout }) => {
      // Show the change at once; the server's answer replaces it.
      const prefix = viewLayoutsKey(viewId);
      await queryClient.cancelQueries({ queryKey: prefix });
      queryClient.setQueriesData<Partial<Record<LayoutScope, unknown>>>({ queryKey: prefix }, (old) => {
        const next = { ...(old ?? {}) };
        if (layout) next[scope] = layout;
        else delete next[scope];
        return next;
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: viewLayoutsKey(viewId) }),
  });
}
