/**
 * Reading JSON-LD: any document (compact, expanded, `@graph`, or the `<script
 * type="application/ld+json">` blocks of a web page) becomes plain nodes whose schema.org
 * properties and types are named by their terms ("name", "MusicRecording"), whatever the way the
 * document spelled them (`schema:name`, `https://schema.org/name`, a term of its own context).
 * Properties of other vocabularies keep their full IRI.
 *
 * It reads what interchange needs, not all of JSON-LD: inline contexts (`@vocab`, prefixes, term
 * definitions), `@graph`, node references by `@id`, `@value`/`@language`, `@list`/`@set` and
 * `@json`. Remote contexts are never fetched: schema.org's is known, and the terms of any other
 * are taken as schema.org's. `@reverse`, `@nest` and index maps are ignored.
 */

export const SCHEMA_ORG = "https://schema.org/";
/** Gondol's own vocabulary, for what schema.org has no property for. */
export const GONDOL_NS = "https://github.com/drsounds/gondol/ns#";

/** A node of a document. Its properties are lists, in document order (preferred language first). */
export interface LinkedNode {
  id?: string;
  types: string[];
  props: Record<string, LinkedValue[]>;
}

/** A `@json` literal: JSON kept as it is. */
export interface LinkedJson {
  json: unknown;
}

export type LinkedValue = string | number | boolean | LinkedNode | LinkedJson;

export interface LinkedDocument {
  /** The nodes the document is about: its top level, without those other nodes there refer to. */
  roots: LinkedNode[];
  /** Every node, roots first, then the nested ones breadth first. */
  nodes: LinkedNode[];
}

export interface ParseJsonLdOptions {
  /** Languages in order of preference (`["sv", "en"]`), for values given in several. */
  languages?: string[];
}

const MAX_DEPTH = 40;
const MAX_NODES = 20_000;

export const isLinkedNode = (value: unknown): value is LinkedNode => typeof value === "object" && value !== null && "props" in value && "types" in value;
export const isLinkedJson = (value: unknown): value is LinkedJson => typeof value === "object" && value !== null && "json" in value && !("props" in value);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Keys that must never be assigned onto a plain object. */
export const isSafeKey = (key: string) => key !== "__proto__" && key !== "constructor" && key !== "prototype";

interface Term {
  id: string;
  json?: boolean;
}

interface Context {
  vocab: string;
  terms: Map<string, Term>;
}

const baseContext = (): Context => ({ vocab: SCHEMA_ORG, terms: new Map([["schema", { id: SCHEMA_ORG }]]) });

const isSchemaOrg = (iri: string) => /^https?:\/\/(www\.)?schema\.org\/?$/i.test(iri.trim());

function withContext(context: Context, input: unknown): Context {
  if (input === undefined) return context;
  let next = context;
  for (const part of Array.isArray(input) ? input : [input]) {
    if (part === null) next = baseContext();
    else if (typeof part === "string") {
      if (isSchemaOrg(part)) next = { ...next, vocab: SCHEMA_ORG };
    } else if (isObject(part)) {
      const terms = new Map(next.terms);
      let vocab = next.vocab;
      for (const [key, value] of Object.entries(part)) {
        if (key === "@vocab" && typeof value === "string") vocab = isSchemaOrg(value) ? SCHEMA_ORG : value;
        else if (key.startsWith("@")) continue;
        else if (typeof value === "string") terms.set(key, { id: value });
        else if (isObject(value)) terms.set(key, { id: typeof value["@id"] === "string" ? value["@id"] : key, json: value["@type"] === "@json" });
        else if (value === null) terms.delete(key);
      }
      next = { vocab, terms };
    }
  }
  return next;
}

/** The IRI a key or type stands for. */
function expandIri(value: string, context: Context, depth = 0): string {
  if (depth > 5 || value.startsWith("@")) return value;
  const term = context.terms.get(value);
  if (term && term.id !== value) return expandIri(term.id, context, depth + 1);
  const colon = value.indexOf(":");
  if (colon >= 0) {
    const suffix = value.slice(colon + 1);
    const prefix = context.terms.get(value.slice(0, colon));
    if (prefix && !suffix.startsWith("//")) return expandIri(prefix.id, context, depth + 1) + suffix;
    return value;
  }
  return context.vocab + value;
}

/** A schema.org IRI (or `schema:` name) as its term; anything else as it is. */
export function schemaTerm(iri: string): string {
  return iri.replace(/^(https?:\/\/(www\.)?schema\.org\/|schema:)/i, "");
}

interface Reader {
  languages: string[];
  byId: Map<string, LinkedNode>;
  nodes: number;
  referenced: Set<LinkedNode>;
}

/** The node of an `@id` (the same one wherever the document names it), or a new one. */
function nodeFor(reader: Reader, id: string | undefined): LinkedNode {
  const known = id ? reader.byId.get(id) : undefined;
  if (known) return known;
  if (++reader.nodes > MAX_NODES) throw new Error("The JSON-LD document has too many nodes");
  const node: LinkedNode = { ...(id ? { id } : {}), types: [], props: {} };
  if (id) reader.byId.set(id, node);
  return node;
}

function addValues(node: LinkedNode, key: string, values: LinkedValue[]): void {
  if (!values.length || !isSafeKey(key)) return;
  const list = Object.hasOwn(node.props, key) ? node.props[key]! : (node.props[key] = []);
  for (const value of values) if (!list.includes(value)) list.push(value);
}

function languageRank(raw: unknown, languages: string[]): number {
  const language = isObject(raw) && typeof raw["@language"] === "string" ? raw["@language"].toLowerCase() : null;
  if (!language) return languages.length;
  const at = languages.findIndex((l) => language === l || language.startsWith(`${l}-`));
  return at >= 0 ? at : languages.length + 1;
}

function readValues(reader: Reader, raw: unknown, context: Context, scope: string, json: boolean, depth: number): LinkedValue[] {
  if (depth > MAX_DEPTH) throw new Error("The JSON-LD document nests too deeply");
  if (raw === null || raw === undefined) return [];
  if (json) return [{ json: raw }];
  if (Array.isArray(raw)) {
    return raw
      .map((item, index) => ({ item, index, rank: languageRank(item, reader.languages) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .flatMap(({ item }) => readValues(reader, item, context, scope, false, depth + 1));
  }
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") return [raw];
  if (!isObject(raw)) return [];
  const own = withContext(context, raw["@context"]);
  if ("@value" in raw) {
    const value = raw["@value"];
    if (raw["@type"] === "@json") return [{ json: value }];
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? [value] : [];
  }
  if ("@list" in raw || "@set" in raw) return readValues(reader, raw["@list"] ?? raw["@set"], own, scope, false, depth + 1);
  return [readNode(reader, raw, own, scope, depth)];
}

function readNode(reader: Reader, raw: Record<string, unknown>, context: Context, scope: string, depth: number): LinkedNode {
  const rawId = raw["@id"] ?? raw["id"];
  let id = typeof rawId === "string" && rawId ? rawId : undefined;
  // Blank node labels only hold within their own document.
  if (id?.startsWith("_:")) id = `${scope}${id}`;
  const node = nodeFor(reader, id);
  for (const [key, value] of Object.entries(raw)) {
    if (key === "@type" || (key === "type" && !context.terms.has("type"))) {
      for (const type of Array.isArray(value) ? value : [value]) {
        if (typeof type !== "string") continue;
        const term = schemaTerm(expandIri(type, context));
        if (!node.types.includes(term)) node.types.push(term);
      }
    } else if (key.startsWith("@") || (key === "id" && !context.terms.has("id"))) {
      continue;
    } else {
      const property = schemaTerm(expandIri(key, context));
      const values = readValues(reader, value, context, scope, !!context.terms.get(key)?.json, depth + 1);
      for (const child of values) if (isLinkedNode(child) && child !== node) reader.referenced.add(child);
      addValues(node, property, values);
    }
  }
  return node;
}

/** Reads a parsed JSON-LD value: a node, a list of nodes, or a `@graph`. */
export function parseJsonLd(input: unknown, options: ParseJsonLdOptions = {}): LinkedDocument {
  const reader: Reader = { languages: (options.languages ?? ["en"]).map((l) => l.toLowerCase()), byId: new Map(), nodes: 0, referenced: new Set() };
  const top = new Set<LinkedNode>();
  const visit = (raw: unknown, context: Context, scope: string, depth: number): void => {
    if (depth > MAX_DEPTH) throw new Error("The JSON-LD document nests too deeply");
    if (Array.isArray(raw)) {
      raw.forEach((item, index) => visit(item, context, `${scope}${index}.`, depth + 1));
      return;
    }
    if (!isObject(raw)) return;
    const own = withContext(context, raw["@context"]);
    if ("@graph" in raw) {
      visit(raw["@graph"], own, scope, depth + 1);
      if (Object.keys(raw).every((key) => key === "@graph" || key === "@context")) return;
    }
    const { "@graph": _graph, ...rest } = raw;
    top.add(readNode(reader, rest, own, scope, depth));
  };
  visit(input, baseContext(), "", 0);
  const unreferenced = [...top].filter((node) => !reader.referenced.has(node));
  const roots = unreferenced.length ? unreferenced : [...top];
  const nodes = [...roots];
  const seen = new Set(nodes);
  const add = (node: LinkedNode) => {
    if (!seen.has(node)) {
      seen.add(node);
      nodes.push(node);
    }
  };
  // `nodes` grows as it is walked.
  for (let i = 0; i < nodes.length; i++) {
    for (const values of Object.values(nodes[i]!.props)) for (const value of values) if (isLinkedNode(value)) add(value);
  }
  top.forEach(add);
  return { roots, nodes };
}

/** The JSON-LD blocks of a web page; blocks that aren't JSON are skipped. */
export function jsonLdFromHtml(html: string): unknown[] {
  const found: unknown[] = [];
  const scripts = /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(scripts)) {
    const text = match[1]!.replace(/^\s*<!--|-->\s*$/g, "").trim();
    try {
      found.push(JSON.parse(text));
    } catch {
      // A broken block says nothing; the others may.
    }
  }
  return found;
}

/**
 * Reads whatever a source answered: a parsed value, JSON-LD text, or a web page with JSON-LD
 * blocks. Throws on text that is neither.
 */
export function readJsonLd(input: unknown, options: ParseJsonLdOptions = {}): LinkedDocument {
  if (typeof input !== "string") return parseJsonLd(input, options);
  const text = input.trim();
  if (text.startsWith("<")) return parseJsonLd(jsonLdFromHtml(text), options);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Not a JSON-LD document");
  }
  return parseJsonLd(parsed, options);
}

/** A value as text: a literal, or a node's name. */
export function textOf(value: LinkedValue | undefined): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number") return String(value);
  if (isLinkedNode(value)) {
    const name = value.props.name?.[0];
    return isLinkedNode(name) ? undefined : textOf(name);
  }
  return undefined;
}

export const valuesOf = (node: LinkedNode, property: string): LinkedValue[] => (Object.hasOwn(node.props, property) ? node.props[property]! : []);

export const textsOf = (node: LinkedNode, property: string): string[] => valuesOf(node, property).flatMap((v) => textOf(v) ?? []);

/** The addresses a value is: a literal one, or a node's `url` and `@id`. */
export function addressesOf(value: LinkedValue): string[] {
  if (typeof value === "string") return /^[a-z][a-z0-9+.-]*:\S+$/i.test(value.trim()) ? [value.trim()] : [];
  if (!isLinkedNode(value)) return [];
  return [...valuesOf(value, "url").flatMap((v) => (typeof v === "string" ? addressesOf(v) : [])), ...(value.id && /^https?:/i.test(value.id) ? [value.id] : [])];
}
