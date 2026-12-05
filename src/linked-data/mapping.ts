import { answer, defineHook, resolutionsOf, type Resolution } from "../apps/contributions";
import type { ResolverFacets } from "../resolvers/types";
import type { LinkedNode } from "./parse";

/**
 * How an entity type reads and writes as schema.org: which `@type` it is, and which property says
 * each key of its data. The data is what resolvers already exchange: a delivery's package upstream,
 * a resolution's `data` downstream. The app that owns a type answers `linkedDataHook`:
 *
 * ```ts
 * linkedDataResolution({
 *   type: "book",
 *   schemaType: "Book",
 *   properties: {
 *     subtitle: "alternativeHeadline",
 *     releasedOn: { property: "datePublished", kind: "date" },
 *     publisher: { property: "publisher", node: "Organization" },
 *     pages: { property: "numberOfPages", kind: "integer" },
 *   },
 * })
 * ```
 *
 * `title` is `name` and `description` is `description` without saying. Credits, external ids and
 * URIs and files are mapped for every type, and keys without a property travel in gondol's own
 * vocabulary, so nothing is lost between two gondol applications.
 */
export interface LinkedDataMapping {
  /** The entity type. */
  type: string;
  /** Its schema.org `@type`, one or several; a function when the data decides. */
  schemaType: string | string[] | ((data: Record<string, unknown>) => string | string[]);
  /** The `@type`s read as it, best first. Needed when `schemaType` is a function; else it. */
  reads?: string[];
  /** The data key that holds the name (default `title`). */
  titleKey?: string;
  /** Data keys by the property that says them. */
  properties?: Record<string, string | LinkedProperty>;
  /** Credit roles with a property of their own on this type, over the common ones; the rest are `Role`s. */
  credits?: Record<string, string>;
  /** Properties whose values are other entities, listed as `related` for the host's syncers. */
  related?: Record<string, { relation: string; type: string }>;
  /** Adds to (or changes) the node written for an entity. */
  write?: (node: Record<string, unknown>, data: Record<string, unknown>) => void;
  /** Adds to (or changes) the data read from a node. */
  read?: (data: Record<string, unknown>, node: LinkedNode) => void;
  /**
   * What the host's importer and syncers take of the data: a search hit's `data`, and a
   * resolution's `details` related item.
   */
  fields?: (data: Record<string, unknown>) => Record<string, unknown>;
  /** The data's values for resolvers' constraints. */
  facets?: (data: Record<string, unknown>) => ResolverFacets;
}

export type LinkedValueKind = "text" | "date" | "integer" | "number" | "boolean" | "duration" | "url";

export interface LinkedProperty {
  property: string;
  /** Other properties read as it, when `property` is absent. */
  also?: string[];
  /** How the value is written and read (default `text`). A `duration` is a number of seconds. */
  kind?: LinkedValueKind;
  /** The value is a node of this `@type`, and the data its name. */
  node?: string;
  /** The data is a list. */
  list?: boolean;
  /** An enumeration: schema.org terms (or IRIs) by the data's values. */
  values?: Record<string, string>;
  /** The data is a list of entities (a release's tracks): `type` unless an item's `type` says. */
  items?: { type: string };
}

export const linkedDataHook = defineHook<LinkedDataMapping>("gondol.linkedData");

/** An app's answer to linkedDataHook, for its bundle's `resolutions`. */
export function linkedDataResolution(mapping: LinkedDataMapping): Resolution {
  return answer<LinkedDataMapping>(linkedDataHook, mapping);
}

/** The mappings the apps bring. */
export function linkedDataMappings(): LinkedDataMapping[] {
  return resolutionsOf(linkedDataHook).map((a) => a.value);
}

/** The mapping of an entity type: an app's, else a plain `Thing` with a name and a description. */
export function linkedDataMapping(type: string, mappings: readonly LinkedDataMapping[] = linkedDataMappings()): LinkedDataMapping {
  return mappings.find((m) => m.type === type) ?? { type, schemaType: "Thing" };
}

/**
 * A mapping's data keys and their properties, with `description` as itself unless the mapping says
 * that property under another key (a creator's `bio`).
 */
export function propertiesOf(mapping: LinkedDataMapping): [string, LinkedProperty][] {
  const own = Object.entries(mapping.properties ?? {}).map(([key, spec]): [string, LinkedProperty] => [key, typeof spec === "string" ? { property: spec } : spec]);
  const described = own.some(([key, spec]) => key === "description" || spec.property === "description");
  return described ? own : [["description", { property: "description" }], ...own];
}

/** The `@type`s a mapping reads. */
export function readsTypes(mapping: LinkedDataMapping): string[] {
  if (mapping.reads) return mapping.reads;
  if (typeof mapping.schemaType === "function") return [];
  const types = Array.isArray(mapping.schemaType) ? mapping.schemaType : [mapping.schemaType];
  // Everything is a Thing, so a plain one stands for nothing in particular.
  return types.filter((t) => t !== "Thing");
}

/** How well a node fits a mapping: the place of the best of its types in `reads` (0 is best), or -1. */
export function fitOf(node: LinkedNode, mapping: LinkedDataMapping): number {
  return readsTypes(mapping).findIndex((type) => node.types.includes(type));
}

/** The mapping that fits a node best, or null. */
export function mappingForNode(node: LinkedNode, mappings: readonly LinkedDataMapping[] = linkedDataMappings()): LinkedDataMapping | null {
  let best: { mapping: LinkedDataMapping; fit: number } | null = null;
  for (const mapping of mappings) {
    const fit = fitOf(node, mapping);
    if (fit >= 0 && (!best || fit < best.fit)) best = { mapping, fit };
  }
  return best?.mapping ?? null;
}

/** Credit roles every creative work has a property for. */
export const CREDIT_PROPERTIES: Record<string, string> = {
  creator: "creator",
  author: "author",
  editor: "editor",
  translator: "translator",
  producer: "producer",
};

/** Properties read as credits, and the role each gives. */
export const CREDIT_READS: Record<string, string> = {
  author: "author",
  creator: "creator",
  editor: "editor",
  translator: "translator",
  illustrator: "illustrator",
  producer: "producer",
  director: "director",
  byArtist: "performer",
  performer: "performer",
  actor: "performer",
  composer: "composer",
  musicBy: "composer",
  lyricist: "writer",
  readBy: "narrator",
  contributor: "other",
};
