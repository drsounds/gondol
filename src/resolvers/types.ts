import type { AppSetting, AppSettingValue } from "../settings/schema";
import type { AppLocaleString } from "../apps/types";
import type { ManifestResolverConstraint, ManifestResolverEndpoint, ManifestResolverSecret } from "../apps/manifest";
import type { DeliverContext, DeliverResult, WithdrawContext } from "./deliveryTypes";

/**
 * Entity resolvers: services apps implement to look an entity up in an external source (Wikidata,
 * MusicBrainz, Discogs, a library catalogue, …) through the external URIs and ids the entity carries.
 *
 * - An app declares its resolvers in its manifest.json (`resolvers`: what entity types, external
 *   URI types/prefixes and id types each reads, the hosts it calls, its API fields and secrets), and
 *   attaches the code with defineApp's `resolvers`: a class implementing EntityResolverService,
 *   usually extending BaseEntityResolver (./BaseEntityResolver.ts).
 * - A user sets a resolver up as an `entity_resolvers` row (its API fields as `settings`, its API
 *   keys write-only), from the app's settings or `/entity-resolvers`.
 * - Every run is an `entity_resolutions` row: what the source said (`data`), what changed since the
 *   previous run of the same resolver on the same target (`changes`) and a `revision` that goes up
 *   only when something changed, so the rows of one target are its revision history.
 *
 * Resolvers run in the browser; their HTTP requests go through the `entity-resolver` edge function,
 * which fills in `{{secret.<key>}}` placeholders server-side and only calls the hosts the manifest
 * declares, so API keys never reach the browser.
 */

/** A resolver as its app declares it: the manifest entry, with the app it belongs to. */
export interface ResolverDefinition {
  /** `<app id>.<resolver id>`: what `entity_resolvers` rows store as (app_id, resolver). */
  key: string;
  appId: string;
  id: string;
  name: string;
  description?: AppLocaleString;
  iconName?: string;
  /** Entity types it resolves; undefined = every type. */
  entityTypes?: string[];
  uriTypes?: string[];
  uriPrefixes?: string[];
  idTypes?: string[];
  hosts: string[];
  fields: AppSetting[];
  secrets: ManifestResolverSecret[];
  /** The relations its results list as `related` entities (`credit`, …). */
  related?: string[];
  /** What the user can narrow its results by (./constraints.ts). */
  constraints?: ManifestResolverConstraint[];
  /** Entity types its `search()` finds (./search.ts). */
  searchTypes?: string[];
  /** Entity types its `browse()` lists, which a bulk sync imports (./sync.ts). */
  syncTypes?: string[];
  /** False for one that only delivers upstream. */
  resolves?: boolean;
  /** Entity types its `deliver()` sends upstream (./delivery.ts). */
  deliveryTypes?: string[];
  /** Addresses a delivery can be published at. */
  endpoints?: ManifestResolverEndpoint[];
  order?: number;
}

/** A `range` constraint's value: either end may be open. */
export interface ResolverRange {
  min?: number;
  max?: number;
}

/** The user's constraints on a resolver, by the manifest's keys: any of the texts, or a range. */
export type ResolverConstraintValues = Record<string, string[] | ResolverRange>;

/** What a result says about itself for constraints to be checked against, by constraint key. */
export type ResolverFacets = Record<string, string | number | (string | number)[]>;

/** An external identifier on an entity (ISBN, ISRC, …, or a custom one with its own label). */
export interface ResolverExternalId {
  type: string;
  /** What a custom id is; empty for the standard types. */
  label: string;
  value: string;
}

/** An external URI on an entity (the same thing on Wikidata, MusicBrainz, …). */
export interface ResolverExternalUri {
  /** Free text: "Wikidata", "MusicBrainz", "Website", … */
  type: string;
  value: string;
}

export interface ResolverExternalRefs {
  ids: ResolverExternalId[];
  uris: ResolverExternalUri[];
}

/** The entity being resolved. */
export interface ResolverEntity {
  /** Its in-app URI (`spacify:creator:<uuid>`). */
  uri: string;
  type: string;
  id: string;
  name?: string;
}

/**
 * One thing a resolver can look up for an entity: one of its external URIs, one of its external
 * ids, or (with neither) the entity itself, e.g. a search by name.
 */
export interface ResolutionTarget {
  externalUri?: ResolverExternalUri;
  externalId?: ResolverExternalId;
  /** What to show for it ("Wikidata · Q42", "ISBN 9780140449136"). */
  label: string;
}

/** A stable key for a target: its URI, `<type>:<label>:<value>` for an id, else `entity`. */
export function targetKey(target: Pick<ResolutionTarget, "externalUri" | "externalId">): string {
  if (target.externalUri) return target.externalUri.value;
  if (target.externalId) return `${target.externalId.type}:${target.externalId.label}:${target.externalId.value}`;
  return "entity";
}

/** A previous run, as the resolver may want it (to send an ETag, or to keep what didn't change). */
export interface PreviousResolution {
  revision: number;
  status: ResolutionStatus;
  data: Record<string, unknown>;
  resolvedAt: string;
}

/** What a resolver gets to resolve one target. */
export interface ResolveContext {
  entity: ResolverEntity;
  target: ResolutionTarget;
  /** Every external URI and id the entity has (the target is one of them). */
  refs: ResolverExternalRefs;
  /** The user's API fields (the manifest's `fields`), with their defaults filled in. */
  settings: Record<string, AppSettingValue | undefined>;
  /** Which secrets the user has set (their values never reach the browser). */
  secretKeys: string[];
  /** The last successful run of this resolver on this target, if any. */
  previous: PreviousResolution | null;
  /**
   * The user's constraints that apply to the entity's type. Use them to ask the source for less or
   * to pick among several matches; a result outside them is dropped anyway (see `facets`).
   */
  constraints: ResolverConstraintValues;
  /**
   * fetch() through the server: `{{secret.<key>}}` in the URL, a header value or a string body is
   * replaced there with the user's secret. Only HTTPS hosts the manifest declares are reached.
   */
  fetch: (url: string, init?: ResolverFetchInit) => Promise<Response>;
  signal?: AbortSignal;
}

/** What `ResolveContext.fetch` takes: like fetch()'s init, with plain headers and a string body. */
export interface ResolverFetchInit {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers?: Record<string, string>;
  body?: string;
}

export const RESOLUTION_STATUSES = ["resolved", "not_found", "failed"] as const;
export type ResolutionStatus = (typeof RESOLUTION_STATUSES)[number];

/** What a resolver found. */
export interface ResolveResult {
  status: Exclude<ResolutionStatus, "failed">;
  /** The canonical address of what it found, when it differs from the target's. */
  externalUri?: string;
  /** The name the source gives it. */
  title?: string;
  /**
   * What the source says about it, flattened to the fields worth keeping (name, dates, links, …):
   * JSON only. Each run is compared with the previous one key by key, so keep keys stable.
   */
  data?: Record<string, unknown>;
  /** External ids and URIs the source knows that the entity may not have yet (offered to add). */
  discovered?: Partial<ResolverExternalRefs>;
  /**
   * Entities the source relates to this one (a release's artists, a book's authors, …), each with
   * the external URIs and ids that identify it. When the user's resolver syncs related entities, the
   * app that answers the relation (relatedSyncHook, ./related.ts) finds each one by those refs,
   * makes the missing ones and links them (e.g. as creator credits); what it did is kept on the run.
   */
  related?: ResolverRelated[];
  /** The result's values for the resolver's constraints; a missing one fails its constraint. */
  facets?: ResolverFacets;
  /**
   * What the source says in schema.org JSON-LD (a parsed value, the text, or a page with JSON-LD
   * blocks): whatever the result leaves out is read from it by the entity type's mapping
   * (gondol/linked-data). It isn't kept on the run.
   */
  jsonLd?: unknown;
}

/** An entity the source relates to the one being resolved. */
export interface ResolverRelated {
  /** How it relates: `credit` (a creator credited on the entity, with a `role`), or an app's own. */
  relation: string;
  /** The entity type it is (`creator`, `organization`, …). */
  type: string;
  /** For credits: `author`, `performer`, `composer`, …; the syncing app maps what it doesn't know. */
  role?: string;
  name: string;
  /** What kind of thing it is, if the type has kinds (a creator's `person`, `group`, …). */
  kind?: string;
  /** External URIs that identify it (matched against the user's entities, and added to new ones). */
  uris?: ResolverExternalUri[];
  ids?: ResolverExternalId[];
  /** What else the syncing app needs, e.g. the values to fill an entity's empty fields with. */
  data?: Record<string, unknown>;
}

export const RELATED_SYNC_ACTIONS = ["created", "linked", "kept", "skipped", "failed"] as const;
/**
 * What a sync did with one related entity: `created` it (and linked it), `linked` an entity the user
 * already had, `kept` a link that was already there, `skipped` it (nothing syncs that relation, or it
 * lacked what's needed) or `failed`.
 */
export type RelatedSyncAction = (typeof RELATED_SYNC_ACTIONS)[number];

/** One related entity after a sync (kept on the run, `entity_resolutions.synced`). */
export interface ResolverSyncedItem {
  relation: string;
  type: string;
  role?: string;
  name: string;
  action: RelatedSyncAction;
  /** The entity it was matched to or made as (`spacify:creator:<uuid>`). */
  uri?: string;
  /** How it was matched (`Discogs https://…`), or why it was skipped or failed. */
  message?: string;
}

/** What a resolver's code implements (defineApp's `resolvers`, by the manifest's id). */
export interface EntityResolverService {
  readonly definition: ResolverDefinition;
  /** The targets it can resolve on an entity with these external refs (none = it doesn't apply). */
  targets(entity: ResolverEntity, refs: ResolverExternalRefs): ResolutionTarget[];
  /** Looks one target up. Throw to record a failed run (the message is kept). */
  resolve(context: ResolveContext): Promise<ResolveResult>;
  /** Optionally checks the user's fields and secrets ("Test" in the resolver's sheet). */
  test?(context: Omit<ResolveContext, "entity" | "target" | "refs" | "previous" | "constraints">): Promise<void>;
  /** Optionally searches the source for entities of the manifest's `searchTypes`. */
  search?(context: SearchContext): Promise<ResolverSearchHit[]>;
  /**
   * Optionally lists everything its source has within the user's constraints, a page at a time, for
   * the manifest's `syncTypes`. A bulk sync imports what it lists (./sync.ts).
   */
  browse?(context: BrowseContext): Promise<ResolverBrowsePage>;
  /**
   * Optionally sends an entity of the manifest's `deliveryTypes` upstream, with its media files:
   * transfers them to the source, and/or says what was published at the chosen endpoint. Throw to
   * record a failed delivery.
   */
  deliver?(context: DeliverContext): Promise<DeliverResult>;
  /** Optionally takes a delivery back from the source (a takedown). Throw when it can't be. */
  withdraw?(context: WithdrawContext): Promise<void>;
}

/** What a resolver gets to list one page of its source. */
export interface BrowseContext {
  /** One of the manifest's `syncTypes`. */
  type: string;
  /**
   * The user's constraints for the type, never empty. Ask the source only for what meets them, and
   * throw when none of them can narrow what it lists: a bulk sync must not walk a whole source.
   */
  constraints: ResolverConstraintValues;
  /** The `next` of the page before; null for the first. */
  cursor: string | null;
  /** At most this many hits are wanted. */
  limit: number;
  settings: Record<string, AppSettingValue | undefined>;
  secretKeys: string[];
  fetch: ResolveContext["fetch"];
  signal?: AbortSignal;
}

/** A page of a source's listing. */
export interface ResolverBrowsePage {
  hits: ResolverSearchHit[];
  /** The cursor of the following page; null after the last. List new things first when the source can. */
  next: string | null;
}

/** What a resolver gets to search its source. */
export interface SearchContext {
  query: string;
  /** The entity types wanted: some of the manifest's `searchTypes`. */
  types: string[];
  /** At most this many hits per type are wanted. */
  limit: number;
  settings: Record<string, AppSettingValue | undefined>;
  secretKeys: string[];
  /** All of the user's constraints; apply those of each hit's type (constraintsFor()). */
  constraints: ResolverConstraintValues;
  fetch: ResolveContext["fetch"];
  signal?: AbortSignal;
}

/** Something a resolver's search found in its source. */
export interface ResolverSearchHit {
  /** The entity type it would be imported as. */
  type: string;
  title: string;
  /** Who made it, when, … */
  subtitle?: string;
  imageUrl?: string;
  /** Its address in the source: kept on the imported entity, and what it is then resolved by. */
  externalUri: ResolverExternalUri;
  /** Its other identifiers there. */
  refs?: Partial<ResolverExternalRefs>;
  /** What the importing app needs to make the entity. */
  data?: Record<string, unknown>;
  facets?: ResolverFacets;
}

/** The code of an app's manifest `resolvers`, by resolver id (defineApp's `resolvers`). */
export type ResolverFactories = Record<string, (definition: ResolverDefinition) => EntityResolverService>;
