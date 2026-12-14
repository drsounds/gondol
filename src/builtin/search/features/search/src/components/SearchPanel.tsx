import { Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ActionMenu } from "../../../../../../entities/ActionMenu";
import { EntityArt } from "../../../../../../entities/EntityArt";
import { SkeletonRows } from "../../../../../../shell/Skeleton";
import { Alert, Icon } from "../../../../../../design-system/bungalow-79d923";
import { searchQueryOptions, type SearchResult } from "../../../../../../search/searchQuery";
import type { SearchRouteSearch } from "../../../../../../navigation/dateRangeSearch";
import { useI18n, type MessageKey } from "../../../../../../i18n/i18n";
import { featureForPath, useSiteEntityFilter, useSiteShows } from "../../../../../../sites/sites";
import { useSiteOffers } from "../../../../../../sites/capabilities";
import { useActiveBundles } from "../../../../../../apps/hooks";
import { featureCapability } from "../../../../../../apps/registry";
import { deactivateSearchField, searchFieldProps, useSearchFieldActive } from "../../../../../../search/searchFieldActive";
import { toEntityUri, type EntityType } from "../../../../../../entities/uri";
import { byOrder, searchSectionsHook, type SearchBrowseTile } from "../../../../../../apps/shellHooks";
import { useResolutions } from "../../../../../../apps/contributions";
import { MenuResults } from "./MenuResults";
import { useMenuSearch } from "../../../../../../search/useMenuSearch";
import type { MenuMatch } from "../../../../../../search/menuSearch";

interface Props {
  /** Opens an entity by its URI (the shell's resolver, which also handles shell-sheet types). */
  onOpenUri: (uri: string) => void;
  /** The "Browse all" tiles (the app's main lists). */
  browse?: SearchBrowseTile[];
}

export type { SearchResult };

/** A "Browse all" tile shown before anything is typed, like Spotify's genre grid. */
export type { SearchBrowseTile };


const RECENT_STORAGE_KEY = "cashflow-recent-searches";
const RECENT_LIMIT = 10;
type RecentItem = Pick<SearchResult, "entity_type" | "entity_id" | "title" | "subtitle">;

function readRecent(): RecentItem[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_STORAGE_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as RecentItem[]).filter((r) => r && r.entity_type && r.entity_id) : [];
  } catch {
    return [];
  }
}
function writeRecent(items: RecentItem[]) {
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(items.slice(0, RECENT_LIMIT)));
  } catch {
    // Storage can be unavailable (private mode, blocked site data); recents are a nicety.
  }
}

/** How long typing in the page's own field must pause before the URL (and the results) follow. */
const TYPING_PAUSE_MS = 200;

/**
 * Spotify-style search over every entity the user can see (their own, plus other users' public
 * playlists/apps), backed by the `search_entities` full-text Postgres function. `/search?q=` holds
 * the query and `&type=` the selected filter chip, so results survive reloads and back/forward.
 * Before anything is typed it shows a "Browse all" grid of sections, or, while a search field is
 * active (searchFieldActive.ts), the recent searches.
 */
export function SearchPanel({ onOpenUri, browse = [] }: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as SearchRouteSearch;
  const q = search.q ?? "";
  const typeFilter = (search.type ?? null) as EntityType | null;
  // The URL's query is already debounced by whichever field wrote it (here or the chrome bar's).
  const debouncedQ = q.trim();
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const siteFilter = useSiteEntityFilter();
  // What apps add under the results (e.g. the resolvers app's external sources).
  const sectionAnswers = useResolutions(searchSectionsHook);
  const sections = byOrder(sectionAnswers.map((a) => a.value));
  const siteShows = useSiteShows();
  useEffect(() => setRecent(readRecent()), []);
  // Recents of types the site leaves out stay stored (other sites may show them) but aren't listed.
  const shownRecent = recent.filter((r) => siteShows.type(r.entity_type));
  // Recent searches only while a search field is active and empty; the browse grid otherwise.
  const fieldActive = useSearchFieldActive();
  const showRecent = fieldActive && shownRecent.length > 0;
  // Browse tiles of apps that are off (here or by the user) or features the site doesn't offer go.
  const activeBundles = useActiveBundles();
  const offers = useSiteOffers();
  const shownBrowse = browse.filter((tile) => {
    const owner = featureForPath(tile.path);
    return !owner || (activeBundles.some((b) => b.id === owner.app.id) && offers(featureCapability(owner.app, owner.feature)));
  });

  function setSearch(next: Partial<SearchRouteSearch>) {
    navigate({ to: "/search", search: (prev: SearchRouteSearch) => ({ ...prev, ...next }), replace: true } as Parameters<
      typeof navigate
    >[0]);
  }

  // The page's own field (phones) keeps what's typed locally and writes the URL once typing pauses,
  // so a keystroke doesn't re-render the whole view; it follows the URL when that changes otherwise.
  const [fieldValue, setFieldValue] = useState(q);
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pending.current), []);
  useEffect(() => {
    if (pending.current === undefined) setFieldValue(q);
  }, [q]);
  function type(next: string) {
    setFieldValue(next);
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      pending.current = undefined;
      setSearch({ q: next || undefined, type: undefined });
    }, TYPING_PAUSE_MS);
  }

  // Earlier results stay on screen while the next ones load.
  const results = useQuery({
    ...searchQueryOptions(debouncedQ),
    enabled: debouncedQ.length > 0,
    placeholderData: keepPreviousData,
  });
  // Only what the site served on this domain shows (src/lib/sites.tsx).
  const all = debouncedQ ? siteFilter(results.data ?? []) : [];
  const types = [...new Set(all.map((r) => r.entity_type))];
  const filtered = typeFilter ? all.filter((r) => r.entity_type === typeFilter) : all;
  // The menu's apps and features that match, at once (no request); not under a type's chip.
  const menuMatches = useMenuSearch(debouncedQ);
  const shownMenu = typeFilter ? [] : menuMatches;

  function openMenu(match: MenuMatch) {
    deactivateSearchField();
    navigate({ to: match.path, search: (prev: SearchRouteSearch) => ({ ...prev, q: undefined, type: undefined }) } as Parameters<typeof navigate>[0]);
  }

  function open(result: RecentItem) {
    const next = [result, ...readRecent().filter((r) => !(r.entity_type === result.entity_type && r.entity_id === result.entity_id))];
    writeRecent(next);
    setRecent(next.slice(0, RECENT_LIMIT));
    deactivateSearchField();
    onOpenUri(toEntityUri(result.entity_type, result.entity_id));
  }
  function forget(result: RecentItem) {
    const next = recent.filter((r) => !(r.entity_type === result.entity_type && r.entity_id === result.entity_id));
    writeRecent(next);
    setRecent(next);
  }

  return (
    <div className="search-page">
      {/* On desktop the chrome bar's field drives the query; phones get Spotify mobile's big field. */}
      <form className="search-page__field" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="search-page__field-label">
          <SearchGlyph />
          <input
            type="search"
            className="search-page__input"
            placeholder={t("search.placeholder")}
            aria-label={t("search.placeholder")}
            {...searchFieldProps}
            value={fieldValue}
            onChange={(e) => type(e.target.value)}
          />
        </label>
      </form>

      {!q.trim() ? (
        <>
          {showRecent ? (
            <section className="search-section" data-search-recent="">
              <div className="search-section__head">
                <h2 className="search-section__title">{t("search.recent")}</h2>
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    writeRecent([]);
                    setRecent([]);
                  }}
                >
                  {t("search.clearRecent")}
                </button>
              </div>
              <ul className="search-list" data-row-list>
                {shownRecent.map((r) => (
                  <ResultRow
                    key={`${r.entity_type}:${r.entity_id}`}
                    result={r}
                    onOpen={() => open(r)}
                    extraActions={[{ key: "forget", label: t("search.removeRecent"), tone: "danger", onSelect: () => forget(r) }]}
                  />
                ))}
              </ul>
            </section>
          ) : (
            <section className="search-section">
              <h2 className="search-section__title">{t("search.browseAll")}</h2>
              <div className="browse-grid">
                {shownBrowse.map((b) => (
                  <button
                    key={b.path}
                    type="button"
                    className="browse-tile"
                    style={{ "--tile-hue": b.hue } as CSSProperties}
                    onClick={() => navigate({ to: b.path, search: (prev: SearchRouteSearch) => prev } as Parameters<typeof navigate>[0])}
                  >
                    <span className="browse-tile__label">{t(b.label)}</span>
                    <Icon name={b.icon} className="browse-tile__art" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          <div className="search-chips" role="tablist" aria-label={t("search.filters")}>
            <button type="button" role="tab" aria-selected={!typeFilter} className="search-chip" onClick={() => setSearch({ type: undefined })}>
              {t("search.all")}
            </button>
            {types.map((type) => (
              <button
                key={type}
                type="button"
                role="tab"
                aria-selected={typeFilter === type}
                className="search-chip"
                onClick={() => setSearch({ type: typeFilter === type ? undefined : type })}
              >
                {t(`entity.${type}` as MessageKey)}
              </button>
            ))}
          </div>

          <MenuResults key={debouncedQ} matches={shownMenu} onOpen={openMenu} />
          {results.error ? <Alert tone="danger">{t("search.error")}</Alert> : null}
          {results.isPending && debouncedQ ? (
            <SkeletonRows label={t("search.searching")} />
          ) : filtered.length === 0 && debouncedQ && shownMenu.length > 0 ? null : filtered.length === 0 && debouncedQ ? (
            <div className="search-empty">
              <h2 className="search-empty__title">{t("search.noResults", { query: debouncedQ })}</h2>
              <p className="muted">{t("search.noResultsHint")}</p>
            </div>
          ) : typeFilter ? (
            <section className="search-section">
              <ul className="search-list" data-row-list>
                {filtered.map((r) => (
                  <ResultRow key={`${r.entity_type}:${r.entity_id}`} result={r} onOpen={() => open(r)} />
                ))}
              </ul>
            </section>
          ) : filtered.length > 0 ? (
            <AllResults results={filtered} onOpen={open} onShowType={(type) => setSearch({ type })} />
          ) : null}
          {debouncedQ
            ? sections.map(({ id, Component }) => (
                <Suspense key={id} fallback={null}>
                  <Component
                    query={debouncedQ}
                    type={typeFilter}
                    onOpenUri={(uri) => {
                      deactivateSearchField();
                      onOpenUri(uri);
                    }}
                  />
                </Suspense>
              ))
            : null}
        </>
      )}
    </div>
  );
}

/** The "All" view: top result + best matches side by side, then one shelf per entity type. */
function AllResults({
  results,
  onOpen,
  onShowType,
}: {
  results: SearchResult[];
  onOpen: (r: SearchResult) => void;
  onShowType: (type: EntityType) => void;
}) {
  const { t } = useI18n();
  const [top, ...rest] = results;
  const byType = new Map<EntityType, SearchResult[]>();
  for (const r of results) byType.set(r.entity_type, [...(byType.get(r.entity_type) ?? []), r]);

  return (
    <>
      <div className="search-top">
        <section className="search-section">
          <h2 className="search-section__title">{t("search.topResult")}</h2>
          <TopResultCard result={top} onOpen={() => onOpen(top)} />
        </section>
        {rest.length > 0 ? (
          <section className="search-section">
            <h2 className="search-section__title">{t("search.bestMatches")}</h2>
            <ul className="search-list" data-row-list>
              {rest.slice(0, 4).map((r) => (
                <ResultRow key={`${r.entity_type}:${r.entity_id}`} result={r} onOpen={() => onOpen(r)} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      {[...byType].map(([type, items]) => (
        <section key={type} className="search-section">
          <div className="search-section__head">
            <h2 className="search-section__title">{t(`entity.${type}` as MessageKey)}</h2>
            {items.length > 6 ? (
              <button type="button" className="link-button" onClick={() => onShowType(type)}>
                {t("search.showAll")}
              </button>
            ) : null}
          </div>
          <div className="search-shelf">
            {items.slice(0, 6).map((r) => (
              <ResultCard key={r.entity_id} result={r} onOpen={() => onOpen(r)} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function displayTitle(result: RecentItem) {
  return result.title?.trim() || "—";
}

function useSubtitle(result: RecentItem & { is_own?: boolean; is_public?: boolean }) {
  const { t } = useI18n();
  return [t(`entity.${result.entity_type}` as MessageKey), result.subtitle, result.is_own === false ? t("visibility.public") : null]
    .filter(Boolean)
    .join(" · ");
}

function entityMenu(result: RecentItem, onOpen: () => void, t: ReturnType<typeof useI18n>["t"]) {
  return {
    name: displayTitle(result),
    uri: toEntityUri(result.entity_type, result.entity_id),
    actions: [{ key: "open", label: t("actions.open"), onSelect: onOpen }],
  };
}

function ResultRow({
  result,
  onOpen,
  extraActions = [],
}: {
  result: RecentItem;
  onOpen: () => void;
  extraActions?: Parameters<typeof ActionMenu>[0]["actions"];
}) {
  const { t } = useI18n();
  const title = displayTitle(result);
  const subtitle = useSubtitle(result);
  const menu = entityMenu(result, onOpen, t);
  return (
    <li className="search-row action-row">
      <button type="button" className="search-row__main" onClick={onOpen}>
        <EntityArt type={result.entity_type} title={title} size="sm" uri={toEntityUri(result.entity_type, result.entity_id)} />
        <span className="search-row__text">
          <span className="search-row__title">{title}</span>
          <span className="search-row__sub">{subtitle}</span>
        </span>
      </button>
      <ActionMenu {...menu} actions={[...menu.actions, ...extraActions]} />
    </li>
  );
}

function TopResultCard({ result, onOpen }: { result: SearchResult; onOpen: () => void }) {
  const { t } = useI18n();
  const title = displayTitle(result);
  return (
    <div className="search-top-card action-row">
      <button type="button" className="search-top-card__main" onClick={onOpen}>
        <EntityArt type={result.entity_type} title={title} size="lg" uri={toEntityUri(result.entity_type, result.entity_id)} />
        <span className="search-top-card__title">{title}</span>
        <span className="search-top-card__meta">
          <span className="search-badge">{t(`entity.${result.entity_type}` as MessageKey)}</span>
          {result.subtitle ? <span className="muted">{result.subtitle}</span> : null}
          {!result.is_own ? <span className="search-badge search-badge--public">{t("visibility.public")}</span> : null}
        </span>
      </button>
      <span className="search-top-card__play" aria-hidden="true">
        <Icon name="play" />
      </span>
      <ActionMenu {...entityMenu(result, onOpen, t)} />
    </div>
  );
}

function ResultCard({ result, onOpen }: { result: SearchResult; onOpen: () => void }) {
  const { t } = useI18n();
  const title = displayTitle(result);
  return (
    <div className="search-card action-row">
      <button type="button" className="search-card__main" onClick={onOpen}>
        <EntityArt type={result.entity_type} title={title} size="md" uri={toEntityUri(result.entity_type, result.entity_id)} />
        <span className="search-card__title">{title}</span>
        <span className="search-card__sub">{result.subtitle || (result.is_own ? t(`entity.${result.entity_type}` as MessageKey) : t("visibility.public"))}</span>
      </button>
      <ActionMenu {...entityMenu(result, onOpen, t)} />
    </div>
  );
}

function SearchGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="search-page__icon">
      <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M11 11 14.5 14.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
