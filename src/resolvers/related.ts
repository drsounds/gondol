import type { SupabaseClient } from "@supabase/supabase-js";
import { answer, defineHook, resolutionsOf, type Resolution } from "../apps/contributions";
import type { ResolverEntity, ResolverRelated, ResolverSyncedItem } from "./types";

/**
 * Syncing related entities: a resolver's result may list `related` entities (a release's artists, a
 * book's authors) with the external URIs and ids that identify them. An app that owns a relation
 * answers `relatedSyncHook` with a syncer: given the resolved entity and the related items it
 * handles, it finds each one by its refs (or makes it) and links it, and says what it did per item.
 *
 * ```ts
 * resolutions: [relatedSyncResolution({ relations: ["credit"], types: ["creator"], sync: syncCredits })]
 * ```
 */
export interface RelatedSyncer {
  /** The relations it syncs (`credit`, …). */
  relations: string[];
  /** The related entity types it finds or makes; undefined = any. */
  types?: string[];
  /** The entity types it links things to; undefined = any. */
  entityTypes?: string[];
  /** Syncs the items (all of one relation) onto the entity; one answer per item, in order. */
  sync(entity: ResolverEntity, items: ResolverRelated[], context?: ResolverHostContext): Promise<ResolverSyncedItem[]>;
}

/**
 * What a syncer or importer runs with outside the page, e.g. in a bulk sync on the server: query
 * through `client` (signed in as the owner) when given, and the app's own client otherwise.
 */
export interface ResolverHostContext {
  client?: SupabaseClient;
}

export const relatedSyncHook = defineHook<RelatedSyncer>("gondol.resolverRelatedSync");

/** An app's answer to relatedSyncHook, for its bundle's `resolutions`. */
export function relatedSyncResolution(syncer: RelatedSyncer): Resolution {
  return answer<RelatedSyncer>(relatedSyncHook, syncer);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error));

const handles = (syncer: RelatedSyncer, entity: ResolverEntity, item: ResolverRelated) =>
  syncer.relations.includes(item.relation) &&
  (!syncer.types || syncer.types.includes(item.type)) &&
  (!syncer.entityTypes || syncer.entityTypes.includes(entity.type));

/** The item as a sync answer with no entity behind it. */
const unsynced = (item: ResolverRelated, action: "skipped" | "failed", message: string): ResolverSyncedItem => ({
  relation: item.relation,
  type: item.type,
  ...(item.role ? { role: item.role } : {}),
  name: item.name,
  action,
  message,
});

/**
 * Syncs a resolution's related entities onto the entity through the registered syncers: each item
 * goes to the first syncer that handles its relation, type and the entity's type; items none
 * handles are `skipped`, and a syncer that throws marks its items `failed`. Resolves to one answer
 * per item, in the order given.
 */
export async function syncRelatedEntities(
  entity: ResolverEntity,
  items: ResolverRelated[],
  syncers?: RelatedSyncer[],
  context?: ResolverHostContext,
): Promise<ResolverSyncedItem[]> {
  const all = syncers ?? resolutionsOf(relatedSyncHook).map((a) => a.value);
  const answers: (ResolverSyncedItem | undefined)[] = new Array(items.length);
  const groups = new Map<RelatedSyncer, number[]>();
  items.forEach((item, index) => {
    const syncer = all.find((s) => handles(s, entity, item));
    if (!syncer) {
      answers[index] = unsynced(item, "skipped", `Nothing syncs "${item.relation}" of ${item.type} onto ${entity.type}`);
      return;
    }
    groups.set(syncer, [...(groups.get(syncer) ?? []), index]);
  });
  for (const [syncer, indexes] of groups) {
    const group = indexes.map((i) => items[i]);
    try {
      const done = await syncer.sync(entity, group, context);
      indexes.forEach((i, n) => {
        answers[i] = done[n] ?? unsynced(items[i], "failed", "The sync gave no answer for it");
      });
    } catch (error) {
      const message = errorMessage(error).slice(0, 500);
      for (const i of indexes) answers[i] = unsynced(items[i], "failed", message);
    }
  }
  return answers.map((a, i) => a ?? unsynced(items[i], "failed", "Not synced"));
}
