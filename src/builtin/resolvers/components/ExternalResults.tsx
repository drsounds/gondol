import { useState } from "react";
import { Alert, Button } from "../../../design-system/bungalow-79d923";
import { useI18n } from "../../../i18n/i18n";
import { EntityArt } from "../../../entities/EntityArt";
import type { EntityType } from "../../../entities/uri";
import type { SearchSectionProps } from "../../../apps/shellHooks";
import { SkeletonRows } from "../../../shell/Skeleton";
import { useImportSearchHit, useResolverSearch, type ResolverSearch } from "../../../resolvers/search";
import type { ResolverSearchHit } from "../../../resolvers/types";
import { useEntityTypeName } from "./ResolverSheet";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: string } | null)?.message ?? error ?? ""));

/**
 * What the user's searching resolvers find in their sources, one section per resolver: the search
 * page draws it under its own results (searchSectionsHook), and a host may put it on a page of a
 * source's own, narrowed to `resolverKeys`. "Add" imports a hit as an entity and opens it.
 */
export function ExternalResults({ query, type, onOpenUri, resolverKeys, limit }: SearchSectionProps & { resolverKeys?: readonly string[]; limit?: number }) {
  const { searches, enabled } = useResolverSearch(query, { type, resolverKeys, limit });
  if (!enabled) return null;
  return (
    <>
      {searches.map((search) => (
        <ResolverResults key={search.row.id} search={search} onOpenUri={onOpenUri} />
      ))}
    </>
  );
}

function ResolverResults({ search, onOpenUri }: { search: ResolverSearch; onOpenUri: (uri: string) => void }) {
  const { t } = useI18n();
  const typeName = useEntityTypeName();
  const add = useImportSearchHit();
  const [adding, setAdding] = useState<string | null>(null);

  async function importHit(hit: ResolverSearchHit) {
    setAdding(hit.externalUri.value);
    try {
      const { uri } = await add.mutateAsync({ row: search.row, hit });
      onOpenUri(uri);
    } catch {
      // Shown above the hits.
    } finally {
      setAdding(null);
    }
  }

  return (
    <section className="search-section">
      <h2 className="search-section__title">{t("resolvers.searchFrom", { name: search.row.name })}</h2>
      {search.error ? <Alert tone="warning">{t("resolvers.searchFailed", { error: errorText(search.error) })}</Alert> : null}
      {add.error ? <Alert tone="danger">{errorText(add.error)}</Alert> : null}
      {search.loading && !search.hits.length ? (
        <SkeletonRows />
      ) : !search.hits.length ? (
        search.error ? null : <p className="muted">{t("resolvers.searchNothing")}</p>
      ) : (
        <ul className="search-list" data-row-list="off">
          {search.hits.map((hit) => (
            <li key={`${hit.type}:${hit.externalUri.value}`} className="resolvers__hit">
              {hit.imageUrl ? (
                <img className="resolvers__hit-image" src={hit.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <EntityArt type={hit.type as EntityType} title={hit.title} size="sm" />
              )}
              <span className="search-row__text">
                <a className="search-row__title" href={hit.externalUri.value} target="_blank" rel="noreferrer">
                  {hit.title}
                </a>
                <span className="search-row__sub">{[typeName(hit.type), hit.subtitle].filter(Boolean).join(" · ")}</span>
              </span>
              <Button type="button" size="sm" variant="outline" disabled={!!adding} onClick={() => void importHit(hit)}>
                {adding === hit.externalUri.value ? t("resolvers.adding") : t("resolvers.addHit")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
