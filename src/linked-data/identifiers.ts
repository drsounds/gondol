import type { ResolverExternalId, ResolverExternalUri } from "../resolvers/types";
import { GONDOL_NS, addressesOf, isLinkedJson, isLinkedNode, textOf, textsOf, valuesOf, type LinkedNode } from "./parse";

/**
 * External ids and URIs as schema.org says them. ISBN, ISRC, ISWC, ISSN, UPC (`gtin12`) and GLN
 * have properties of their own; ISNI, IPI and custom ids are `identifier` PropertyValues named by
 * `propertyID`. External URIs are `sameAs` (a "Website" is the `url`). `sameAs` has no room for
 * what a URI is, so its type is read back from the address, and kept in `gondol:uriTypes` when the
 * address doesn't say it.
 */

const ID_PROPERTIES: Record<string, string> = { isbn: "isbn", isrc: "isrcCode", iswc: "iswcCode", issn: "issn", upc: "gtin12", gln: "globalLocationNumber" };
const STANDARD_IDS = ["upc", "isni", "iswc", "ipi", "isrc", "isbn", "gln", "issn"];

/** A standard id as it is stored: no spaces, hyphens or dots, upper-cased. */
const normalized = (value: string) => value.replace(/[\s.-]/g, "").toUpperCase();

export interface PropertyValue {
  "@type": "PropertyValue";
  propertyID: string;
  value: string;
}

/** The properties that say an entity's external ids. */
export function identifierProperties(ids: readonly ResolverExternalId[]): Record<string, (string | PropertyValue)[]> {
  const out: Record<string, (string | PropertyValue)[]> = {};
  for (const id of ids) {
    const property = id.type === "custom" ? undefined : ID_PROPERTIES[id.type];
    const value: string | PropertyValue = property ? id.value : { "@type": "PropertyValue", propertyID: id.type === "custom" ? id.label : id.type.toUpperCase(), value: id.value };
    (out[property ?? "identifier"] ??= []).push(value);
  }
  return out;
}

/** An id named in text: the standard type it is, else a custom one of that name. */
function namedId(name: string, value: string): ResolverExternalId {
  const type = name.trim().toLowerCase();
  return STANDARD_IDS.includes(type) ? { type, label: "", value: normalized(value) } : { type: "custom", label: name.trim(), value: value.trim() };
}

/** A GTIN as the id it is: a UPC, a book's ISBN, or else an EAN of its own. */
function gtinId(value: string): ResolverExternalId | null {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\d{12,13}$/.test(digits)) return null;
  if (digits.length === 12) return { type: "upc", label: "", value: digits };
  if (/^97[89]/.test(digits)) return { type: "isbn", label: "", value: digits };
  if (digits.startsWith("0")) return { type: "upc", label: "", value: digits.slice(1) };
  return { type: "custom", label: "EAN", value: digits };
}

/** The ISNI an isni.org address names. */
const isniOf = (address: string) => /^https?:\/\/(?:www\.)?isni\.org\/(?:isni\/)?(\d{15}[\dX])\/?$/i.exec(address)?.[1]?.toUpperCase();

export function uniqueIds(ids: readonly ResolverExternalId[]): ResolverExternalId[] {
  const seen = new Map<string, ResolverExternalId>();
  for (const id of ids) if (id.value) seen.set(`${id.type}:${id.label}:${id.value}`, id);
  return [...seen.values()];
}

/** Each address once (ignoring case and a trailing slash), the first type it is given. */
export function uniqueUris(uris: readonly ResolverExternalUri[]): ResolverExternalUri[] {
  const seen = new Map<string, ResolverExternalUri>();
  for (const uri of uris) {
    const key = uri.value.replace(/\/+$/, "").toLowerCase();
    if (uri.value && !seen.has(key)) seen.set(key, uri);
  }
  return [...seen.values()];
}

/** The external ids a node carries. */
export function readIdentifiers(node: LinkedNode): ResolverExternalId[] {
  const ids: ResolverExternalId[] = [];
  for (const [type, property] of Object.entries(ID_PROPERTIES)) {
    if (type === "upc") continue;
    for (const value of textsOf(node, property)) ids.push({ type, label: "", value: normalized(value) });
  }
  for (const property of ["gtin", "gtin12", "gtin13", "upc", "ean"]) {
    for (const value of textsOf(node, property)) {
      const id = gtinId(value);
      if (id) ids.push(id);
    }
  }
  for (const value of valuesOf(node, "identifier")) {
    if (isLinkedNode(value)) {
      const name = textOf(valuesOf(value, "propertyID")[0]) ?? textOf(valuesOf(value, "name")[0]);
      const id = textOf(valuesOf(value, "value")[0]);
      // Gondol's own keys (of files) aren't the entity's ids.
      if (name && id && !name.startsWith("gondol:")) ids.push(namedId(name, id));
    } else if (typeof value === "string") {
      // Only an identifier that says what it is: `urn:isbn:…`, `isrc:…`.
      const named = /^(?:urn:)?([a-z]+):([^/\s]\S*)$/i.exec(value.trim());
      if (named && STANDARD_IDS.includes(named[1]!.toLowerCase())) ids.push(namedId(named[1]!, named[2]!));
    }
  }
  for (const value of valuesOf(node, "sameAs")) {
    for (const address of addressesOf(value)) {
      const isni = isniOf(address);
      if (isni) ids.push({ type: "isni", label: "", value: isni });
    }
  }
  return uniqueIds(ids);
}

const URI_HOSTS: [RegExp, string][] = [
  [/(^|\.)wikidata\.org$/, "Wikidata"],
  [/(^|\.)wikipedia\.org$/, "Wikipedia"],
  [/(^|\.)musicbrainz\.org$/, "MusicBrainz"],
  [/(^|\.)discogs\.com$/, "Discogs"],
  [/^libris\.kb\.se$/, "Libris"],
  [/(^|\.)isni\.org$/, "ISNI"],
  [/(^|\.)viaf\.org$/, "VIAF"],
  [/(^|\.)imdb\.com$/, "IMDb"],
  [/(^|\.)spotify\.com$/, "Spotify"],
  [/^music\.apple\.com$/, "Apple Music"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"],
  [/(^|\.)soundcloud\.com$/, "SoundCloud"],
  [/(^|\.)bandcamp\.com$/, "Bandcamp"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/^(x|twitter)\.com$/, "X"],
];

/** What an address is, as an external URI's type: the source it is at, else its host or scheme. */
export function externalUriType(address: string): string {
  try {
    const url = new URL(address);
    if (!url.hostname) return url.protocol.replace(/:$/, "");
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return URI_HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? host;
  } catch {
    return "Link";
  }
}

/** The properties that say an entity's external URIs. */
export function externalUriProperties(uris: readonly ResolverExternalUri[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const website = uris.find((u) => u.type.toLowerCase() === "website");
  const sameAs = uris.filter((u) => u !== website);
  if (website) out.url = website.value;
  if (sameAs.length) out.sameAs = sameAs.map((u) => u.value);
  const types = Object.fromEntries(sameAs.filter((u) => externalUriType(u.value) !== u.type).map((u) => [u.value, u.type]));
  if (Object.keys(types).length) out["gondol:uriTypes"] = { "@value": types, "@type": "@json" };
  return out;
}

/** The external URIs a node carries: its `url` and `sameAs`. */
export function readExternalUris(node: LinkedNode): ResolverExternalUri[] {
  const kept = valuesOf(node, `${GONDOL_NS}uriTypes`)[0];
  const types = isLinkedJson(kept) && kept.json && typeof kept.json === "object" ? (kept.json as Record<string, unknown>) : {};
  const typeOf = (address: string, fallback: string) => (Object.hasOwn(types, address) && typeof types[address] === "string" ? (types[address] as string) : fallback);
  const uris: ResolverExternalUri[] = [];
  for (const value of valuesOf(node, "url")) {
    for (const address of addressesOf(value)) {
      const type = externalUriType(address);
      // A `url` at no source that is known is the thing's own website.
      uris.push({ type: typeOf(address, type.includes(".") ? "Website" : type), value: address });
    }
  }
  for (const value of valuesOf(node, "sameAs")) {
    for (const address of addressesOf(value)) uris.push({ type: typeOf(address, externalUriType(address)), value: address });
  }
  return uniqueUris(uris);
}
