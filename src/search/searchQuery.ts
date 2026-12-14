import { queryOptions } from "@tanstack/react-query";
import { supabase } from "../supabase/client";
import type { EntityType } from "../entities/uri";

export interface SearchResult {
  entity_type: EntityType;
  entity_id: string;
  title: string | null;
  subtitle: string | null;
  is_own: boolean;
  is_public: boolean;
  rank: number;
  updated_at?: string | null;
}

/**
 * The /search results for a (trimmed) query: the `search_entities` full-text function. Shared by
 * the search page and the chrome search field, which fetches it before it leaves the current page,
 * so the results are there the moment /search opens.
 */
export function searchQueryOptions(query: string) {
  return queryOptions({
    queryKey: ["search", query],
    staleTime: 10_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("search_entities", { p_query: query, p_limit: 100 });
      if (error) throw error;
      return (data ?? []) as SearchResult[];
    },
  });
}

/** Loads the search page's code ahead of time (it is lazy), so opening /search never suspends. */
export function preloadSearchPage(): void {
  void import("../builtin/search/features/search/src/pages/SearchPage").catch(() => {});
}
