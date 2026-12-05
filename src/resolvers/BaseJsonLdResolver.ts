import { BaseEntityResolver } from "./BaseEntityResolver";
import { resolveResultFromJsonLd } from "./linkedData";
import type { ResolutionTarget, ResolveContext, ResolveResult } from "./types";

/**
 * A resolver of sources that describe things in schema.org JSON-LD, as documents of their own or
 * within their pages: it fetches the target's address and reads it by the entity type's mapping
 * (gondol/linked-data). Declare its `hosts`, `uriPrefixes` and `entityTypes` in the manifest. For
 * a source that is looked up by an id, override `addressOf()`:
 *
 * ```ts
 * class CatalogueResolver extends BaseJsonLdResolver {
 *   override addressOf(target: ResolutionTarget) {
 *     return target.externalId ? `https://catalogue.example.com/isrc/${target.externalId.value}` : super.addressOf(target);
 *   }
 * }
 * ```
 */
export class BaseJsonLdResolver extends BaseEntityResolver {
  /** Where a target is described; null when it has no web address. */
  addressOf(target: ResolutionTarget): string | null {
    const value = target.externalUri?.value ?? "";
    return /^https?:\/\//i.test(value) ? value.replace(/^http:/i, "https:") : null;
  }

  async resolve({ target, entity, settings, fetch }: ResolveContext): Promise<ResolveResult> {
    const address = this.addressOf(target);
    if (!address) return { status: "not_found" };
    const response = await fetch(address, { headers: { Accept: "application/ld+json, application/json;q=0.9, text/html;q=0.8" } });
    if (response.status === 404 || response.status === 410) return { status: "not_found" };
    if (!response.ok) throw new Error(`${new URL(address).host} answered ${response.status}`);
    const languages = typeof settings.language === "string" ? [settings.language] : undefined;
    return resolveResultFromJsonLd(await response.text(), { entityType: entity.type, address, languages });
  }
}
