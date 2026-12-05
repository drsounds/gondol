import { externalUriType, uniqueIds, uniqueUris } from "../linked-data/identifiers";
import { fitOf, linkedDataMapping, linkedDataMappings, type LinkedDataMapping } from "../linked-data/mapping";
import { readJsonLd, type ParseJsonLdOptions } from "../linked-data/parse";
import { entityFromNode, entryNodes, findNode, type LinkedRead } from "../linked-data/read";
import { entityToJsonLd, type JsonLdNode, type WriteOptions } from "../linked-data/write";
import type { DeliveryPackage } from "./deliveryTypes";
import type { ResolveResult, ResolverEntity, ResolverRelated, ResolverSearchHit } from "./types";

/**
 * Resolvers' side of linked data (gondol/linked-data): a delivery's package as schema.org JSON-LD
 * (upstream), and what a source says in JSON-LD as a resolution or search hits (downstream).
 */

export interface ReadJsonLdOptions extends ParseJsonLdOptions {
  mappings?: readonly LinkedDataMapping[];
}

/** A delivery's package as a schema.org JSON-LD document, files included. */
export function packageToJsonLd(entity: ResolverEntity, pack: DeliveryPackage, options: WriteOptions = {}): JsonLdNode {
  return entityToJsonLd({ type: entity.type, id: entity.uri, title: pack.title ?? entity.name, data: pack.data, refs: pack.refs, files: pack.files }, options);
}

/** The related items a node read says: details to fill in, other entities, then its credits. */
function relatedOf(read: LinkedRead, fields: Record<string, unknown>): ResolverRelated[] {
  return [
    ...(Object.keys(fields).length ? [{ relation: "details", type: read.type, name: read.title ?? read.address ?? read.type, data: fields }] : []),
    ...read.related,
    ...read.credits.map(
      (credit): ResolverRelated => ({
        relation: "credit",
        type: "creator",
        role: credit.role,
        name: credit.name,
        ...(credit.kind ? { kind: credit.kind } : {}),
        ...(credit.uris.length ? { uris: credit.uris } : {}),
        ...(credit.ids.length ? { ids: credit.ids } : {}),
      }),
    ),
  ];
}

const defined = (record: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)));

/**
 * What a document (parsed, JSON-LD text, or a page with JSON-LD blocks) says about an entity of
 * `entityType`, as a resolution. `address` is where it was read, which picks among several nodes.
 */
export function resolveResultFromJsonLd(input: unknown, options: ReadJsonLdOptions & { entityType: string; address?: string }): ResolveResult {
  const mappings = options.mappings ?? linkedDataMappings();
  const node = findNode(readJsonLd(input, options), options.entityType, options.address, { mappings });
  if (!node) return { status: "not_found" };
  const mapping = linkedDataMapping(options.entityType, mappings);
  const read = entityFromNode(node, options.entityType, { mappings });
  const address = read.address ?? options.address;
  const own = address ? [{ type: read.refs.uris.find((u) => u.value === address)?.type ?? externalUriType(address), value: address }] : [];
  const related = relatedOf(read, defined(mapping.fields?.(read.data) ?? {}));
  return {
    status: "resolved",
    ...(address ? { externalUri: address } : {}),
    ...(read.title ? { title: read.title } : {}),
    data: read.data,
    discovered: { ids: read.refs.ids, uris: uniqueUris([...own, ...read.refs.uris]) },
    ...(related.length ? { related } : {}),
    ...(mapping.facets ? { facets: mapping.facets(read.data) } : {}),
  };
}

/**
 * The search (or browse) hits a document lists: its entries, and those of its item lists and
 * feeds, that fit one of `types` and have a name and a web address.
 */
export function searchHitsFromJsonLd(input: unknown, options: ReadJsonLdOptions & { types: string[] }): ResolverSearchHit[] {
  const mappings = options.mappings ?? linkedDataMappings();
  const wanted = options.types.map((type) => linkedDataMapping(type, mappings));
  const hits = new Map<string, ResolverSearchHit>();
  for (const node of entryNodes(readJsonLd(input, options))) {
    const mapping = wanted.filter((m) => fitOf(node, m) >= 0).sort((a, b) => fitOf(node, a) - fitOf(node, b))[0];
    if (!mapping) continue;
    const read = entityFromNode(node, mapping.type, { mappings });
    if (!read.title || !read.address || hits.has(read.address)) continue;
    const by = read.credits.slice(0, 3).map((c) => c.name).join(", ");
    hits.set(read.address, {
      type: mapping.type,
      title: read.title,
      ...(by ? { subtitle: by } : {}),
      ...(read.imageUrl ? { imageUrl: read.imageUrl } : {}),
      externalUri: { type: externalUriType(read.address), value: read.address },
      refs: read.refs,
      data: defined(mapping.fields ? mapping.fields(read.data) : read.data),
      ...(mapping.facets ? { facets: mapping.facets(read.data) } : {}),
    });
  }
  return [...hits.values()];
}

/**
 * A resolver may answer with the source's JSON-LD (`jsonLd`) and leave the rest to the entity
 * type's mapping: what the result says itself wins, and the document fills in what it doesn't.
 */
export function completeFromJsonLd(result: ResolveResult, entityType: string, address?: string, options: ReadJsonLdOptions = {}): ResolveResult {
  const { jsonLd, ...own } = result;
  if (jsonLd === undefined || own.status !== "resolved") return own;
  const read = resolveResultFromJsonLd(jsonLd, { ...options, entityType, address: own.externalUri ?? address });
  if (read.status !== "resolved") return own;
  const related = own.related ?? read.related;
  const facets = own.facets || read.facets ? { ...read.facets, ...own.facets } : undefined;
  return {
    ...read,
    ...own,
    data: { ...read.data, ...own.data },
    discovered: {
      ids: uniqueIds([...(own.discovered?.ids ?? []), ...(read.discovered?.ids ?? [])]),
      uris: uniqueUris([...(own.discovered?.uris ?? []), ...(read.discovered?.uris ?? [])]),
    },
    ...(related ? { related } : {}),
    ...(facets ? { facets } : {}),
  };
}
