import type { ResolverExternalRefs, ResolverRelated } from "../resolvers/types";
import { externalUriType, readExternalUris, readIdentifiers, uniqueUris } from "./identifiers";
import { CREDIT_READS, fitOf, linkedDataMapping, linkedDataMappings, mappingForNode, propertiesOf, type LinkedDataMapping, type LinkedProperty } from "./mapping";
import {
  GONDOL_NS,
  addressesOf,
  isLinkedJson,
  isLinkedNode,
  isSafeKey,
  schemaTerm,
  textOf,
  textsOf,
  valuesOf,
  type LinkedDocument,
  type LinkedNode,
  type LinkedValue,
} from "./parse";
import type { LinkedFile } from "./write";

/** Reading entities out of schema.org JSON-LD (./mapping.ts says how each type maps). */

export interface LinkedCredit {
  name: string;
  role: string;
  kind?: string;
  uris: ResolverExternalRefs["uris"];
  ids: ResolverExternalRefs["ids"];
}

export interface LinkedRead {
  type: string;
  /** The node's `@id`. */
  id?: string;
  /** Its address on the web: the `@id`, else the `url`. */
  address?: string;
  title?: string;
  /** The data as the type's mapping names it; credits as `{name, role}`. */
  data: Record<string, unknown>;
  refs: ResolverExternalRefs;
  credits: LinkedCredit[];
  /** The other entities the mapping's `related` properties name. */
  related: ResolverRelated[];
  imageUrl?: string;
  files: LinkedFile[];
}

export interface ReadOptions {
  mappings?: readonly LinkedDataMapping[];
}

const isWebAddress = (address: string) => /^https?:\/\//i.test(address);

/** An ISO 8601 duration (`PT1H2M3S`, `P1DT2H`) or `h:mm:ss` in seconds; undefined for anything else. */
export function durationSeconds(value: string): number | undefined {
  const iso = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim());
  if (iso && iso.slice(1).some(Boolean)) {
    const [days, hours, minutes, seconds] = iso.slice(1).map((part) => Number(part ?? 0));
    return days! * 86400 + hours! * 3600 + minutes! * 60 + seconds!;
  }
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(value.trim());
  return clock ? Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : undefined;
}

function literal(value: LinkedValue, property: LinkedProperty): unknown {
  if (property.values) {
    const term = schemaTerm(textOf(value) ?? (isLinkedNode(value) ? (value.id ?? "") : ""));
    return Object.entries(property.values).find(([, v]) => schemaTerm(v) === term)?.[0];
  }
  if (property.node) return textOf(value);
  const text = textOf(value);
  switch (property.kind ?? "text") {
    case "duration":
      return typeof value === "number" ? value : text === undefined ? undefined : durationSeconds(text);
    case "integer":
    case "number": {
      const number = Number(text ?? NaN);
      if (!Number.isFinite(number)) return undefined;
      return property.kind === "integer" ? Math.trunc(number) : number;
    }
    case "boolean": {
      if (typeof value === "boolean") return value;
      const word = schemaTerm(text ?? "").toLowerCase();
      return word === "true" ? true : word === "false" ? false : undefined;
    }
    case "date":
      return text === undefined ? undefined : /^\d{4}(-\d{2}(-\d{2})?)?/.exec(text)?.[0];
    case "url":
      return addressesOf(value)[0];
    default:
      return text;
  }
}

const KINDS: [string, string][] = [
  ["MusicGroup", "group"],
  ["PerformingGroup", "group"],
  ["Organization", "organization"],
  ["Person", "person"],
];

/** Who a value names, with what identifies them. */
function creditOf(value: LinkedValue, role: string): LinkedCredit | null {
  const name = textOf(value);
  if (!name) return null;
  if (!isLinkedNode(value)) return { name, role, uris: [], ids: [] };
  const kind = KINDS.find(([type]) => value.types.includes(type))?.[1];
  const own = value.id && isWebAddress(value.id) ? [{ type: externalUriType(value.id), value: value.id }] : [];
  return { name, role, ...(kind ? { kind } : {}), uris: uniqueUris([...own, ...readExternalUris(value)]), ids: readIdentifiers(value) };
}

function readCredits(node: LinkedNode, mapping: LinkedDataMapping): LinkedCredit[] {
  const reads: Record<string, string> = { ...CREDIT_READS };
  for (const [role, property] of Object.entries(mapping.credits ?? {})) reads[property] = role;
  const credits = new Map<string, LinkedCredit>();
  for (const property of Object.keys(node.props)) {
    if (!Object.hasOwn(reads, property) || Object.hasOwn(mapping.related ?? {}, property)) continue;
    for (const value of valuesOf(node, property)) {
      // schema.org's Role wraps who it is, under the same property, and says what they did.
      const wrapper = isLinkedNode(value) && value.types.some((t) => t.endsWith("Role")) ? value : null;
      const named = wrapper ? textOf(valuesOf(wrapper, "roleName")[0]) : undefined;
      for (const who of wrapper ? valuesOf(wrapper, property) : [value]) {
        const credit = creditOf(who, named ?? reads[property]!);
        if (credit) credits.set(`${credit.name.toLowerCase()}|${credit.role}`, credit);
      }
    }
  }
  return [...credits.values()];
}

/** A file a value is: a media object, or (an `image`) just its address. */
function fileOf(value: LinkedValue, image: boolean): LinkedFile | null {
  if (!isLinkedNode(value)) {
    const url = image ? addressesOf(value)[0] : undefined;
    return url ? { key: "cover", role: "cover", name: "cover", url } : null;
  }
  const url = valuesOf(value, "contentUrl").flatMap(addressesOf)[0] ?? (image ? addressesOf(value)[0] : undefined);
  const identifier = valuesOf(value, "identifier").find((v): v is LinkedNode => isLinkedNode(v) && textOf(valuesOf(v, "propertyID")[0]) === "gondol:file");
  const key = identifier ? textOf(valuesOf(identifier, "value")[0]) : undefined;
  if (!url && !key) return null;
  const size = Number(textsOf(value, "contentSize")[0] ?? NaN);
  const typed = value.types.includes("AudioObject") ? "audio" : value.types.includes("VideoObject") ? "video" : value.types.includes("ImageObject") ? "image" : "document";
  const role = textsOf(value, `${GONDOL_NS}role`)[0] ?? (image ? "cover" : typed);
  const mimeType = textsOf(value, "encodingFormat").find((v) => v.includes("/"));
  const sha256 = textsOf(value, "sha256")[0];
  return {
    key: key ?? (image ? "cover" : "media"),
    role,
    name: textsOf(value, "name")[0] ?? key ?? role,
    ...(mimeType ? { mimeType } : {}),
    ...(Number.isFinite(size) ? { sizeBytes: size } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(url ? { url } : {}),
  };
}

const MEDIA_PROPERTIES = ["associatedMedia", "encoding", "audio", "video"];

const mediaFiles = (node: LinkedNode): LinkedFile[] => MEDIA_PROPERTIES.flatMap((p) => valuesOf(node, p).flatMap((v) => fileOf(v, false) ?? []));

/** The items of a list-of-entities property, and the files they carry. */
function readItems(values: LinkedValue[], fallbackType: string, mappings: readonly LinkedDataMapping[], depth: number) {
  // An ItemList stands for what it lists.
  const entries = values.flatMap((v) => (isLinkedNode(v) && v.types.includes("ItemList") ? valuesOf(v, "itemListElement") : [v]));
  const files: LinkedFile[] = [];
  const items = entries.flatMap((entry): Record<string, unknown>[] => {
    if (!isLinkedNode(entry)) {
      const text = textOf(entry);
      return text ? [{ title: text }] : [];
    }
    const child = (entry.types.includes("ListItem") ? valuesOf(entry, "item").find(isLinkedNode) : undefined) ?? entry;
    const type = mappingForNode(child, mappings)?.type ?? fallbackType;
    const read = entityFromNode(child, type, { mappings }, depth + 1);
    const position = Number(textOf(valuesOf(entry, "position")[0] ?? valuesOf(child, "position")[0]) ?? NaN);
    const own = read.files.filter((f) => f.role !== "cover");
    files.push(...own);
    return [
      {
        ...(Number.isFinite(position) ? { number: position } : {}),
        ...read.data,
        type,
        ...(read.refs.ids.length ? { externalIds: read.refs.ids } : {}),
        ...(own[0] ? { file: own[0].key } : {}),
      },
    ];
  });
  if (items.every((item) => typeof item.number === "number")) items.sort((a, b) => (a.number as number) - (b.number as number));
  return { items, files };
}

/** Reads a node as an entity of `type`. */
export function entityFromNode(node: LinkedNode, type: string, options: ReadOptions = {}, depth = 0): LinkedRead {
  const mappings = options.mappings ?? linkedDataMappings();
  const mapping = linkedDataMapping(type, mappings);
  const titleKey = mapping.titleKey ?? "title";
  const data: Record<string, unknown> = {};
  const title = textsOf(node, "name")[0] ?? textsOf(node, "headline")[0];
  if (title) data[titleKey] = title;
  const files: LinkedFile[] = [...valuesOf(node, "image").flatMap((v) => fileOf(v, true) ?? []), ...mediaFiles(node)];

  // Gondol's own keys first, so a property of schema.org wins over a copy.
  for (const [property, values] of Object.entries(node.props)) {
    if (!property.startsWith(GONDOL_NS)) continue;
    const key = property.slice(GONDOL_NS.length);
    if (!key || key === "uriTypes" || key === "role" || !isSafeKey(key)) continue;
    const value = values[0];
    if (isLinkedJson(value)) data[key] = value.json;
    else if (value !== undefined && !isLinkedNode(value)) data[key] = value;
  }

  for (const [key, property] of propertiesOf(mapping)) {
    if (key === titleKey) continue;
    const values = [property.property, ...(property.also ?? [])].map((p) => valuesOf(node, p)).find((v) => v.length);
    if (!values) continue;
    if (property.items) {
      if (depth >= 3) continue;
      const { items, files: theirs } = readItems(values, property.items.type, mappings, depth);
      data[key] = items;
      files.push(...theirs);
      continue;
    }
    const read = values.map((v) => literal(v, property)).filter((v) => v !== undefined);
    if (read.length) data[key] = property.list ? read : read[0];
  }

  const credits = readCredits(node, mapping);
  if (credits.length) data.credits = credits.map(({ name, role }) => ({ name, role }));

  const related: ResolverRelated[] = Object.entries(mapping.related ?? {}).flatMap(([property, relation]) =>
    valuesOf(node, property).flatMap((value) => {
      const found = creditOf(value, "");
      return found ? [{ ...relation, name: found.name, ...(found.uris.length ? { uris: found.uris } : {}), ...(found.ids.length ? { ids: found.ids } : {}) }] : [];
    }),
  );

  mapping.read?.(data, node);
  const address = node.id && isWebAddress(node.id) ? node.id : valuesOf(node, "url").flatMap(addressesOf).find(isWebAddress);
  const imageUrl = files.find((f) => f.role === "cover" && f.url && isWebAddress(f.url))?.url;
  return {
    type,
    ...(node.id ? { id: node.id } : {}),
    ...(address ? { address } : {}),
    ...(title ? { title } : {}),
    data,
    refs: { ids: readIdentifiers(node), uris: readExternalUris(node) },
    credits,
    related,
    ...(imageUrl ? { imageUrl } : {}),
    files,
  };
}

/** The nodes a document lists: its roots, and what its pages, lists and feeds are about. */
export function entryNodes(document: LinkedDocument): LinkedNode[] {
  const found = new Set<LinkedNode>();
  const visit = (node: LinkedNode) => {
    if (found.has(node)) return;
    found.add(node);
    for (const property of ["mainEntity", "itemListElement", "dataFeedElement", "item"]) {
      for (const value of valuesOf(node, property)) if (isLinkedNode(value)) visit(value);
    }
  };
  document.roots.forEach(visit);
  return [...found];
}

const comparable = (address: string) => address.replace(/^http:/i, "https:").replace(/\/+$/, "").toLowerCase();

const namesAddress = (node: LinkedNode, address: string) =>
  [node.id ?? "", ...["url", "sameAs"].flatMap((p) => valuesOf(node, p).flatMap(addressesOf))].some((a) => a && comparable(a) === comparable(address));

/**
 * The node of a document that is the entity of `type` wanted: of those whose `@type` fits, one
 * that names `address`, else the best fitting entry. A type no app maps takes only a node that
 * names the address, or the document's only one.
 */
export function findNode(document: LinkedDocument, type: string, address?: string, options: ReadOptions = {}): LinkedNode | null {
  const mapping = linkedDataMapping(type, options.mappings ?? linkedDataMappings());
  const entries = entryNodes(document);
  const nodes = [...new Set([...entries, ...document.nodes])];
  const fitting = nodes.filter((node) => fitOf(node, mapping) >= 0);
  const named = address ? fitting.find((node) => namesAddress(node, address)) : undefined;
  if (named) return named;
  const best = entries.filter((node) => fitOf(node, mapping) >= 0).sort((a, b) => fitOf(a, mapping) - fitOf(b, mapping))[0] ?? fitting[0];
  if (best) return best;
  if (mapping.schemaType !== "Thing" || mapping.reads) return null;
  return (address ? nodes.find((node) => namesAddress(node, address)) : undefined) ?? (document.roots.length === 1 ? document.roots[0]! : null);
}
