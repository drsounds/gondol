import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { answer, defineHook, resolutionsOf, type Resolution } from "../apps/contributions";
import { parseEntityUri } from "../entities/uri";
import { constraintsFor, failedConstraints } from "./constraints";
import {
  entityResolutionsKey,
  missingSecrets,
  resolverFetch,
  resolverSettings,
  rowResolverKey,
  runEntityResolution,
  useEntityResolvers,
  type EntityResolverRow,
} from "./data";
import { resolverService, useResolverDefinitions } from "./registry";
import type { ResolverHostContext } from "./related";
import type { ResolverDefinition, ResolverExternalRefs, ResolverSearchHit } from "./types";

/**
 * Searching external sources: a resolver with `searchTypes` in its manifest and a `search()` method
 * is asked what its source has for the search page's query. A hit becomes an entity through the app
 * that owns its type, which answers `externalImportHook`; the entity gets the hit's external URI and
 * ids and is resolved by them, so related entities are synced as on any run.
 */

/** Makes entities out of search hits, for the types an app owns. */
export interface ExternalImporter {
  types: string[];
  /**
   * Finds the user's entity with the hit's external URI or ids, else makes one from the hit, and
   * keeps those refs on it. Resolves to its URI and whether it is new.
   */
  import(hit: ResolverSearchHit, context?: ResolverHostContext): Promise<{ uri: string; created: boolean }>;
}

export const externalImportHook = defineHook<ExternalImporter>("gondol.resolverImport");

/** An app's answer to externalImportHook, for its bundle's `resolutions`. */
export function externalImportResolution(importer: ExternalImporter): Resolution {
  return answer<ExternalImporter>(externalImportHook, importer);
}

/** The importer of a type, or null when no app makes entities of it from a search. */
export function externalImporter(type: string): ExternalImporter | null {
  return resolutionsOf(externalImportHook).find((a) => a.value.types.includes(type))?.value ?? null;
}

/** The types a set-up resolver searches: the manifest's `searchTypes`, narrowed by the row's. */
export function rowSearchTypes(row: Pick<EntityResolverRow, "enabled" | "search_enabled" | "entity_types">, definition: ResolverDefinition): string[] {
  if (!row.enabled || row.search_enabled === false) return [];
  return (definition.searchTypes ?? []).filter((type) => !row.entity_types?.length || row.entity_types.includes(type));
}

/** Searches one set-up resolver's source and drops what its constraints don't allow. */
export async function searchResolver(row: EntityResolverRow, query: string, types: string[], limit = 8, signal?: AbortSignal): Promise<ResolverSearchHit[]> {
  const service = resolverService(rowResolverKey(row));
  if (!service?.search || !types.length) return [];
  const missing = missingSecrets(service.definition, row);
  if (missing.length) throw new Error(`Set ${missing.join(", ")} in the resolver first`);
  const hits = await service.search({
    query,
    types,
    limit,
    settings: resolverSettings(service.definition, row),
    secretKeys: row.secret_keys ?? [],
    constraints: row.constraints ?? {},
    fetch: resolverFetch(row.id, signal),
    signal,
  });
  return hits.filter((hit) => types.includes(hit.type) && !failedConstraints(constraintsFor(service.definition, row.constraints, hit.type), hit.facets).length);
}

/** One set-up resolver's search. */
export interface ResolverSearch {
  row: EntityResolverRow;
  definition: ResolverDefinition;
  hits: ResolverSearchHit[];
  loading: boolean;
  error: Error | null;
}

/** The shortest query sent to external sources. */
export const MIN_EXTERNAL_QUERY = 3;

/**
 * Every searching resolver the user set up, asked for `query` (wait for typing to pause before
 * passing it). `type` narrows to one entity type; `resolverKeys` to some resolver kinds.
 */
export function useResolverSearch(query: string, { type, resolverKeys, limit = 8 }: { type?: string | null; resolverKeys?: readonly string[]; limit?: number } = {}) {
  const definitions = useResolverDefinitions();
  const searching = definitions.filter((d) => d.searchTypes?.length && (!resolverKeys || resolverKeys.includes(d.key)));
  const rows = useEntityResolvers(searching.length > 0);
  const targets = (rows.data ?? []).flatMap((row) => {
    const definition = searching.find((d) => d.key === rowResolverKey(row));
    if (!definition) return [];
    const types = rowSearchTypes(row, definition).filter((t) => (!type || t === type) && externalImporter(t));
    return types.length ? [{ row, definition, types }] : [];
  });
  const text = query.trim();
  const enabled = text.length >= MIN_EXTERNAL_QUERY;
  const results = useQueries({
    queries: targets.map(({ row, types }) => ({
      queryKey: ["gondol", "resolvers", "search", row.id, row.updated_at, text, types, limit],
      enabled,
      staleTime: 5 * 60_000,
      retry: false,
      meta: { persist: false },
      queryFn: ({ signal }: { signal: AbortSignal }) => searchResolver(row, text, types, limit, signal),
    })),
  });
  const searches: ResolverSearch[] = targets.map(({ row, definition }, index) => ({
    row,
    definition,
    hits: results[index]?.data ?? [],
    loading: !!results[index]?.isFetching,
    error: (results[index]?.error as Error | null) ?? null,
  }));
  return { searches, enabled, loadingResolvers: rows.isLoading };
}

/** A hit's external URI and ids together. */
export function hitRefs(hit: ResolverSearchHit): ResolverExternalRefs {
  const uris = [hit.externalUri, ...(hit.refs?.uris ?? []).filter((u) => u.value !== hit.externalUri.value)];
  return { uris, ids: hit.refs?.ids ?? [] };
}

/**
 * Imports a hit as an entity and resolves it by its external URI with the same resolver, so its
 * details and related entities are synced. A failed resolution is kept in the history; the entity
 * is imported either way. Resolves to the entity's URI.
 */
export async function importSearchHit(row: EntityResolverRow, hit: ResolverSearchHit): Promise<{ uri: string; created: boolean }> {
  const importer = externalImporter(hit.type);
  if (!importer) throw new Error(`Nothing imports "${hit.type}"`);
  const imported = await importer.import(hit);
  const parsed = parseEntityUri(imported.uri);
  if (parsed) {
    await runEntityResolution({
      row,
      entity: { uri: imported.uri, type: parsed.entityType, id: parsed.entityId, name: hit.title },
      target: { externalUri: hit.externalUri, label: `${hit.externalUri.type} · ${hit.externalUri.value}` },
      refs: hitRefs(hit),
    }).catch(() => undefined);
  }
  return imported;
}

/** importSearchHit() as a mutation; afterwards every list may have changed. */
export function useImportSearchHit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ row, hit }: { row: EntityResolverRow; hit: ResolverSearchHit }) => importSearchHit(row, hit),
    onSettled: () => {
      // Everything but the external searches, which would only ask the sources again.
      void queryClient.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === "gondol" && q.queryKey[1] === "resolvers" && q.queryKey[2] === "search") });
      void queryClient.invalidateQueries({ queryKey: entityResolutionsKey });
    },
  });
}
