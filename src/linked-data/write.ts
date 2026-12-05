import type { ResolverExternalId, ResolverExternalRefs, ResolverExternalUri } from "../resolvers/types";
import { externalUriProperties, identifierProperties } from "./identifiers";
import { CREDIT_PROPERTIES, linkedDataMapping, linkedDataMappings, propertiesOf, type LinkedDataMapping, type LinkedProperty } from "./mapping";
import { GONDOL_NS, SCHEMA_ORG, isSafeKey } from "./parse";

/** Writing entities as schema.org JSON-LD (./mapping.ts says how each type maps). */

export type JsonLdNode = Record<string, unknown>;

/** A file that goes with an entity, as a delivery's. */
export interface LinkedFile {
  /** Stable within the entity (`cover`, `track-01`). */
  key: string;
  /** `cover`, `image`, `audio`, `video`, `document`, … */
  role: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  sha256?: string;
  url?: string;
}

export interface LinkedEntity {
  type: string;
  /** Its `@id`: the entity's URI. */
  id?: string;
  title?: string;
  /** JSON only. `credits` (`{name, role}`), `externalIds` and `externalUris` are understood for every type. */
  data?: Record<string, unknown>;
  refs?: ResolverExternalRefs;
  files?: LinkedFile[];
}

export interface WriteOptions {
  /** The mappings to write with (default: the apps'). */
  mappings?: readonly LinkedDataMapping[];
  /** A file's address in the document (default: its `url`). */
  fileUrl?: (file: LinkedFile) => string | undefined;
}

export const JSON_LD_CONTEXT = [SCHEMA_ORG.replace(/\/$/, ""), { gondol: GONDOL_NS }] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isEmpty = (value: unknown) => value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length);

const listOf = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** Seconds as an ISO 8601 duration. */
export function isoDuration(seconds: number): string {
  const total = Math.round(seconds * 1000) / 1000;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = Math.round((total - hours * 3600 - minutes * 60) * 1000) / 1000;
  return `PT${hours ? `${hours}H` : ""}${minutes ? `${minutes}M` : ""}${rest || (!hours && !minutes) ? `${rest}S` : ""}`;
}

/** Adds a value (or several) to a property, which becomes a list when it has more than one. */
export function addProperty(node: JsonLdNode, property: string, value: unknown): void {
  if (isEmpty(value)) return;
  const had = node[property];
  const all: unknown[] = had === undefined ? [] : Array.isArray(had) ? [...had] : [had];
  const seen = new Set(all.map((v) => JSON.stringify(v)));
  for (const next of Array.isArray(value) ? value : [value]) {
    const key = JSON.stringify(next);
    if (!seen.has(key)) {
      seen.add(key);
      all.push(next);
    }
  }
  node[property] = all.length === 1 ? all[0] : all;
}

/** Keeps a key schema.org has no property for in gondol's vocabulary. */
function keep(node: JsonLdNode, key: string, value: unknown): void {
  if (isEmpty(value) || !isSafeKey(key)) return;
  node[`gondol:${key}`] = typeof value === "object" ? { "@value": value, "@type": "@json" } : value;
}

function literal(value: unknown, property: LinkedProperty): unknown {
  if (property.values) {
    const term = property.values[String(value)];
    return term === undefined ? undefined : /^[a-z]+:/i.test(term) ? term : `${SCHEMA_ORG}${term}`;
  }
  if (property.node) return typeof value === "string" && value.trim() ? { "@type": property.node, name: value } : undefined;
  switch (property.kind ?? "text") {
    case "duration":
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? isoDuration(value) : undefined;
    case "integer":
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    default:
      return typeof value === "string" || typeof value === "number" ? value : undefined;
  }
}

interface Credit {
  name?: unknown;
  role?: unknown;
  kind?: unknown;
  uris?: ResolverExternalUri[];
  ids?: ResolverExternalId[];
}

const AGENT_TYPES: Record<string, string> = { person: "Person", pseudonym: "Person", group: "MusicGroup", organization: "Organization" };

/** The properties that say an entity's refs, added to a node. */
function writeRefs(node: JsonLdNode, ids: readonly ResolverExternalId[], uris: readonly ResolverExternalUri[]): void {
  for (const [property, values] of Object.entries(identifierProperties(ids))) addProperty(node, property, values);
  for (const [property, value] of Object.entries(externalUriProperties(uris))) {
    if (property.startsWith("gondol:")) node[property] = value;
    else addProperty(node, property, value);
  }
}

function writeCredits(node: JsonLdNode, credits: Credit[], mapping: LinkedDataMapping): void {
  for (const credit of credits) {
    if (typeof credit?.name !== "string" || !credit.name.trim()) continue;
    const type = AGENT_TYPES[String(credit.kind ?? "")];
    const agent: JsonLdNode = { ...(type ? { "@type": type } : {}), name: credit.name };
    writeRefs(agent, credit.ids ?? [], credit.uris ?? []);
    const role = typeof credit.role === "string" && credit.role ? credit.role : "creator";
    const property = mapping.credits?.[role] ?? CREDIT_PROPERTIES[role];
    if (property) addProperty(node, property, agent);
    else addProperty(node, "contributor", { "@type": "Role", roleName: role, contributor: agent });
  }
}

const mediaType = (file: LinkedFile): string => {
  const kind = file.mimeType?.split("/")[0] || file.role;
  if (kind === "audio") return "AudioObject";
  if (kind === "video") return "VideoObject";
  if (kind === "image" || kind === "cover") return "ImageObject";
  return "MediaObject";
};

function mediaNode(file: LinkedFile, url: string | undefined): JsonLdNode {
  const type = mediaType(file);
  const node: JsonLdNode = { "@type": type, name: file.name, identifier: { "@type": "PropertyValue", propertyID: "gondol:file", value: file.key } };
  if (url) node.contentUrl = url;
  if (file.mimeType) node.encodingFormat = file.mimeType;
  if (file.sizeBytes !== undefined) node.contentSize = String(file.sizeBytes);
  if (file.sha256) node.sha256 = file.sha256;
  if (file.role !== "cover" && file.role !== type.replace("Object", "").toLowerCase()) node["gondol:role"] = file.role;
  return node;
}

interface Writing {
  mappings: readonly LinkedDataMapping[];
  fileUrl: (file: LinkedFile) => string | undefined;
  files: Map<string, LinkedFile>;
  /** The keys of the files already written into the document. */
  written: Set<string>;
}

/** An item of a list of entities (a release's track): its place, and which of the files is its. */
function writeItem(writing: Writing, item: Record<string, unknown>, fallbackType: string, depth: number): JsonLdNode {
  const { type, number, file: fileKey, externalIds, externalUris, ...data } = item;
  const child = writeNode(
    writing,
    {
      type: typeof type === "string" ? type : fallbackType,
      title: typeof data.title === "string" ? data.title : undefined,
      data,
      refs: { ids: listOf(externalIds), uris: listOf(externalUris) },
    },
    depth + 1,
  );
  if (typeof number === "number") child.position = number;
  const file = typeof fileKey === "string" ? writing.files.get(fileKey) : undefined;
  if (file) {
    writing.written.add(file.key);
    addProperty(child, "associatedMedia", mediaNode(file, writing.fileUrl(file)));
  }
  return child;
}

function writeNode(writing: Writing, entity: LinkedEntity, depth: number): JsonLdNode {
  const mapping = linkedDataMapping(entity.type, writing.mappings);
  const data = entity.data ?? {};
  const node: JsonLdNode = { "@type": typeof mapping.schemaType === "function" ? mapping.schemaType(data) : mapping.schemaType };
  if (entity.id) node["@id"] = entity.id;
  const titleKey = mapping.titleKey ?? "title";
  const name = entity.title ?? data[titleKey];
  if (typeof name === "string" && name) node.name = name;
  // `type` is the node's `@type`; the title is written above, credits and refs below.
  const handled = new Set(["type", titleKey, "credits", "externalIds", "externalUris"]);

  for (const [key, property] of propertiesOf(mapping)) {
    if (handled.has(key)) continue;
    handled.add(key);
    const value = data[key];
    if (isEmpty(value)) continue;
    if (property.items) {
      if (depth >= 3) continue;
      addProperty(node, property.property, listOf<unknown>(value).filter(isObject).map((item) => writeItem(writing, item, property.items!.type, depth)));
    } else if (Array.isArray(value)) {
      const values = value.map((v) => literal(v, property));
      // A value the property can't say still travels.
      if (values.every((v) => v !== undefined)) addProperty(node, property.property, values);
      else keep(node, key, value);
    } else {
      const written = literal(value, property);
      if (written === undefined) keep(node, key, value);
      else addProperty(node, property.property, written);
    }
  }

  writeCredits(node, listOf<Credit>(data.credits), mapping);
  const refs = entity.refs ?? { ids: listOf<ResolverExternalId>(data.externalIds), uris: listOf<ResolverExternalUri>(data.externalUris) };
  writeRefs(node, refs.ids, refs.uris);
  for (const [key, value] of Object.entries(data)) if (!handled.has(key)) keep(node, key, value);
  mapping.write?.(node, data);
  return node;
}

/** An entity as a schema.org JSON-LD document. */
export function entityToJsonLd(entity: LinkedEntity, options: WriteOptions = {}): JsonLdNode {
  const writing: Writing = {
    mappings: options.mappings ?? linkedDataMappings(),
    fileUrl: options.fileUrl ?? ((file) => file.url),
    files: new Map((entity.files ?? []).map((file) => [file.key, file])),
    written: new Set(),
  };
  const node = writeNode(writing, entity, 0);
  for (const file of writing.files.values()) {
    if (writing.written.has(file.key)) continue;
    addProperty(node, file.role === "cover" ? "image" : "associatedMedia", mediaNode(file, writing.fileUrl(file)));
  }
  return { "@context": JSON_LD_CONTEXT, ...node };
}
