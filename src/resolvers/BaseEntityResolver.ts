import type {
  EntityResolverService,
  ResolutionTarget,
  ResolveContext,
  ResolveResult,
  ResolverDefinition,
  ResolverEntity,
  ResolverExternalRefs,
} from "./types";

const ID_LABELS: Record<string, string> = {
  upc: "UPC",
  isni: "ISNI",
  iswc: "ISWC",
  ipi: "IPI",
  isrc: "ISRC",
  isbn: "ISBN",
  gln: "GLN",
  issn: "ISSN",
};

/** Whether the definition resolves entities of `type`. */
export function resolvesEntityType(definition: Pick<ResolverDefinition, "entityTypes">, type: string): boolean {
  return !definition.entityTypes?.length || definition.entityTypes.includes(type);
}

/**
 * The targets the manifest's declarations pick out of an entity's refs: external URIs whose type
 * is one of `uriTypes` (case-insensitive) or that start with one of `uriPrefixes`, and external ids
 * of `idTypes` (a custom id by its label). Each URI or id counts once.
 */
export function declaredTargets(definition: Pick<ResolverDefinition, "uriTypes" | "uriPrefixes" | "idTypes">, refs: ResolverExternalRefs): ResolutionTarget[] {
  const uriTypes = new Set((definition.uriTypes ?? []).map((t) => t.toLowerCase()));
  const prefixes = (definition.uriPrefixes ?? []).map((p) => p.toLowerCase());
  const idTypes = new Set((definition.idTypes ?? []).map((t) => t.toLowerCase()));
  const targets: ResolutionTarget[] = [];
  const seen = new Set<string>();
  for (const uri of refs.uris) {
    const value = uri.value.trim();
    const lower = value.toLowerCase();
    if (!uriTypes.has(uri.type.trim().toLowerCase()) && !prefixes.some((p) => lower.startsWith(p))) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    targets.push({ externalUri: { type: uri.type, value }, label: `${uri.type} · ${value}` });
  }
  for (const id of refs.ids) {
    const kind = id.type === "custom" ? id.label.trim().toLowerCase() : id.type.toLowerCase();
    if (!idTypes.has(kind)) continue;
    const key = `${id.type}:${id.label}:${id.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = id.type === "custom" ? id.label : (ID_LABELS[id.type] ?? id.type.toUpperCase());
    targets.push({ externalId: { ...id }, label: `${name} ${id.value}` });
  }
  return targets;
}

/**
 * What most resolvers extend: `targets()` follows the manifest's `entityTypes`, `uriTypes`,
 * `uriPrefixes` and `idTypes`, and `fetchJson()` reads a JSON API through the server (with
 * `{{secret.<key>}}` placeholders), so a resolver only writes `resolve()`:
 *
 * ```ts
 * class WikidataResolver extends BaseEntityResolver {
 *   async resolve({ target, fetch }: ResolveContext): Promise<ResolveResult> {
 *     const qid = /Q\d+/.exec(target.externalUri?.value ?? "")?.[0];
 *     if (!qid) return { status: "not_found" };
 *     const body = await this.fetchJson<WikidataEntity>(fetch, `https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`);
 *     …
 *   }
 * }
 * ```
 */
export abstract class BaseEntityResolver implements EntityResolverService {
  constructor(readonly definition: ResolverDefinition) {}

  targets(entity: ResolverEntity, refs: ResolverExternalRefs): ResolutionTarget[] {
    if (!resolvesEntityType(this.definition, entity.type)) return [];
    return declaredTargets(this.definition, refs);
  }

  abstract resolve(context: ResolveContext): Promise<ResolveResult>;

  /**
   * GETs (or sends) a JSON API through the server. Resolves to null on 404 and 410, so
   * `resolve()` can answer `not_found`; throws on any other error status.
   */
  protected async fetchJson<T>(fetch: ResolveContext["fetch"], url: string, init: Parameters<ResolveContext["fetch"]>[1] = {}): Promise<T | null> {
    const response = await fetch(url, { ...init, headers: { Accept: "application/json", ...init.headers } });
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`);
    return (await response.json()) as T;
  }
}
