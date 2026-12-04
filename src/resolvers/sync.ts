import { constraintsFor, failedConstraints } from "./constraints";
import type { ResolverBrowsePage, ResolverConstraintValues, ResolverDefinition, ResolverSearchHit } from "./types";

/**
 * Bulk sync: everything a resolver's source has within the user's constraints, imported in one go,
 * by hand or on a schedule. A resolver with `syncTypes` in its manifest and a `browse()` method can
 * be synced, but only for types the user has set constraints for: without any, a sync would be the
 * whole source.
 *
 * This is the walk itself, free of the database: ./syncRun.ts runs a queued sync with it, in the
 * browser or on the server (./syncServer.ts).
 */

/** How many hits a page is asked for. */
export const SYNC_PAGE = 50;
/** At most this many hits of one type are looked at by one sync. */
export const SYNC_MAX_SCANNED = 10_000;
/** A type's walk ends after this many pages in a row with nothing on them. */
export const SYNC_MAX_EMPTY_PAGES = 20;
/** After this many entities in a row fail, the sync gives up. */
export const SYNC_MAX_FAILURES = 10;

export interface ResolverSyncCounts {
  /** Hits the source listed. */
  found: number;
  /** Entities that were new. */
  created: number;
  /** Entities the user had that this resolver looked up for the first time. */
  updated: number;
  /** Entities already looked up: left as they were. */
  unchanged: number;
  /** Hits outside the constraints. */
  outside: number;
  failed: number;
}

export const NO_SYNC_COUNTS: ResolverSyncCounts = { found: 0, created: 0, updated: 0, unchanged: 0, outside: 0, failed: 0 };

/** Where a sync is, so another run can go on from there. */
export interface ResolverSyncPosition {
  /** The type being walked. */
  type: string;
  /** The page's cursor, and the index of the next hit on it. */
  cursor: string | null;
  index: number;
  /** Entities of the type added or updated so far, and hits looked at. */
  added: number;
  scanned: number;
}

export interface ResolverSyncProgress {
  position: ResolverSyncPosition | null;
  counts: ResolverSyncCounts;
  /** The last entity's failure, if any failed. */
  error: string | null;
}

export type ResolverSyncOutcome = "done" | "yield" | "cancelled";

/** What the walk needs done. */
export interface ResolverSyncSteps {
  browse(type: string, constraints: ResolverConstraintValues, cursor: string | null): Promise<ResolverBrowsePage>;
  /** Imports and resolves one hit; throws when it can't. */
  sync(hit: ResolverSearchHit): Promise<"created" | "updated" | "unchanged">;
  /** Keeps the progress; false when the sync has been cancelled. */
  save(progress: ResolverSyncProgress): Promise<boolean>;
  /** Whether to stop for now and leave the rest to another run. */
  shouldYield(): boolean;
}

/**
 * The types a set-up resolver's bulk sync imports: its manifest's `syncTypes`, narrowed by the
 * row's entity types, that the user has constraints for.
 */
export function syncableTypes(
  row: { entity_types: string[] | null; constraints: ResolverConstraintValues },
  definition: Pick<ResolverDefinition, "syncTypes" | "constraints">,
): string[] {
  return (definition.syncTypes ?? []).filter(
    (type) => (!row.entity_types?.length || row.entity_types.includes(type)) && Object.keys(constraintsFor(definition, row.constraints, type)).length > 0,
  );
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error));

/**
 * Walks the source type by type and page by page from `start`, syncing every hit within the
 * constraints until `limit` entities of the type have been added or updated (those already synced
 * don't count, so the next sync gets further). Progress is kept after every hit. Throws when a page
 * can't be listed, or when too many entities in a row fail.
 */
export async function walkResolverSync(options: {
  definition: Pick<ResolverDefinition, "constraints">;
  constraints: ResolverConstraintValues;
  types: string[];
  limit: number;
  start?: Partial<ResolverSyncProgress>;
  steps: ResolverSyncSteps;
}): Promise<{ outcome: ResolverSyncOutcome; progress: ResolverSyncProgress }> {
  const { definition, types, limit, steps, start } = options;
  const counts: ResolverSyncCounts = { ...NO_SYNC_COUNTS, ...start?.counts };
  const progress: ResolverSyncProgress = { position: start?.position ?? null, counts, error: start?.error ?? null };
  const resumeAt = progress.position ? types.indexOf(progress.position.type) : -1;
  let failures = 0;
  for (const type of types.slice(Math.max(resumeAt, 0))) {
    const constraints = constraintsFor(definition, options.constraints, type);
    const position: ResolverSyncPosition =
      progress.position?.type === type ? { ...progress.position } : { type, cursor: null, index: 0, added: 0, scanned: 0 };
    progress.position = position;
    let empty = 0;
    while (position.added < limit && position.scanned < SYNC_MAX_SCANNED) {
      if (steps.shouldYield()) return { outcome: "yield", progress };
      const page = await steps.browse(type, constraints, position.cursor);
      while (position.index < page.hits.length && position.added < limit) {
        if (steps.shouldYield()) return { outcome: "yield", progress };
        const hit = page.hits[position.index];
        counts.found++;
        position.scanned++;
        if (hit.type !== type || failedConstraints(constraints, hit.facets).length) {
          counts.outside++;
        } else {
          try {
            const done = await steps.sync(hit);
            counts[done]++;
            if (done !== "unchanged") position.added++;
            failures = 0;
          } catch (error) {
            counts.failed++;
            progress.error = `${hit.title}: ${errorMessage(error)}`.slice(0, 2000);
            if (++failures >= SYNC_MAX_FAILURES) {
              position.index++;
              await steps.save(progress);
              throw new Error(`${failures} in a row failed. ${progress.error}`.slice(0, 2000));
            }
          }
        }
        position.index++;
        if (!(await steps.save(progress))) return { outcome: "cancelled", progress };
      }
      // A resolver may leave a page's every record out, but not for ever.
      empty = page.hits.length ? 0 : empty + 1;
      if (position.added >= limit || !page.next || page.next === position.cursor || empty >= SYNC_MAX_EMPTY_PAGES) break;
      position.cursor = page.next;
      position.index = 0;
      if (!(await steps.save(progress))) return { outcome: "cancelled", progress };
    }
  }
  return { outcome: "done", progress };
}
