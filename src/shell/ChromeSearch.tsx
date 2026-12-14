import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useI18n } from "../i18n/i18n";
import { isEntityUri, resolveEntityUri, type EntityUriTarget } from "../entities/uri";
import type { SearchRouteSearch } from "../navigation/dateRangeSearch";
import { SearchIcon } from "./icons";
import { searchFieldProps } from "../search/searchFieldActive";
import { preloadSearchPage, searchQueryOptions } from "../search/searchQuery";
import { MusicNoteIcon, QueueIcon } from "../builtin/player/components/icons";

/**
 * The chrome search field, the desktop entry point to /search (like Spotify's top bar): typing
 * opens /search with ?q=, and while on /search it mirrors the URL's query. Anything starting with
 * the app's URI scheme is always treated as an entity URI, opened on Enter, never a search.
 * `onSearchPage`/`routeQuery`: whether /search is open and its ?q=. `openTarget` opens a resolved
 * URI (the shell's resolver, which also handles shell-sheet types).
 *
 * The typed text lives in `ChromeSearchForm`, not here, so a keystroke re-renders the field alone,
 * never the host's whole view; the URL follows once typing pauses (see ChromeSearchForm).
 *
 * It also opens URIs posted to the window as `{ type: "navigate", uri }` (e.g. from Electron).
 */
export function useChromeSearch({
  onSearchPage,
  routeQuery,
  openTarget,
}: {
  onSearchPage: boolean;
  routeQuery: string;
  openTarget: (target: EntityUriTarget) => void;
}) {
  const openTargetRef = useRef(openTarget);
  openTargetRef.current = openTarget;
  const stableOpenTarget = useCallback((target: EntityUriTarget) => openTargetRef.current(target), []);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.source !== window && e.source !== window.parent) return;
      if (e.data?.type !== "navigate" || typeof e.data?.uri !== "string" || !isEntityUri(e.data.uri)) return;
      const target = resolveEntityUri(e.data.uri);
      if (target) openTargetRef.current(target);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  return useMemo(
    () => ({ onSearchPage, routeQuery: onSearchPage ? routeQuery : "", openTarget: stableOpenTarget }),
    [onSearchPage, routeQuery, stableOpenTarget],
  );
}

/** How long typing must pause before the URL (and with it the results) follows the field. */
const TYPING_PAUSE_MS = 200;
/** How long the current page waits for the first results before /search opens anyway. */
const RESULTS_WAIT_MS = 1500;

export type ChromeSearchState = ReturnType<typeof useChromeSearch>;

export function ChromeSearchForm({ search }: { search: ChromeSearchState }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { onSearchPage, routeQuery, openTarget } = search;
  const [value, setValue] = useState(routeQuery);
  // A URL update waiting for typing to pause, and a counter that tells a stale one it lost.
  const pending = useRef<number | undefined>(undefined);
  const typed = useRef(0);
  const onSearchPageRef = useRef(onSearchPage);
  onSearchPageRef.current = onSearchPage;

  function cancelPending() {
    if (pending.current !== undefined) window.clearTimeout(pending.current);
    pending.current = undefined;
  }
  useEffect(() => cancelPending, []);

  // Follow the URL when it changes on its own (back/forward, a recent search, leaving /search), but
  // never while the user is typing: the URL lags the field by design.
  useEffect(() => {
    if (pending.current !== undefined) {
      if (onSearchPage) return;
      cancelPending();
    }
    setValue((prev) => (isEntityUri(prev) ? prev : routeQuery));
  }, [onSearchPage, routeQuery]);

  async function openResults(next: string) {
    pending.current = undefined;
    const turn = typed.current;
    const query = next.trim();
    if (!onSearchPageRef.current) {
      if (!query) return;
      // Keep the page on screen until the first results are in (or a moment has passed), so /search
      // opens with them instead of blanking the view and flickering through a loading state.
      await Promise.race([
        queryClient.prefetchQuery(searchQueryOptions(query)),
        new Promise((resolve) => window.setTimeout(resolve, RESULTS_WAIT_MS)),
      ]);
      if (turn !== typed.current) return;
    }
    navigate({
      to: "/search",
      search: (prev: SearchRouteSearch) => ({ ...prev, q: next || undefined, type: undefined }),
      replace: onSearchPageRef.current,
    } as Parameters<typeof navigate>[0]);
  }

  function change(next: string) {
    setValue(next);
    typed.current += 1;
    cancelPending();
    if (isEntityUri(next)) return;
    pending.current = window.setTimeout(() => void openResults(next), TYPING_PAUSE_MS);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("q") as HTMLInputElement;
    if (!isEntityUri(value)) {
      // Enter searches at once instead of waiting for the pause.
      if (pending.current !== undefined) {
        cancelPending();
        void openResults(value);
      }
      return;
    }
    const target = resolveEntityUri(value);
    if (!target) {
      input.setCustomValidity(t("chrome.uriNotFound"));
      input.reportValidity();
      return;
    }
    setValue("");
    input.blur();
    openTarget(target);
  }

  return (
    <div style={{ display: "flex", alignItems: "center", flexDirection: 'row' }}>
      <form className="chrome-bar__search" role="search" onSubmit={submit}>
        <label className="chrome-bar__search-label">
          <SearchIcon className="chrome-bar__search-icon" />
          <input
            type="search"
            name="q"
            className="chrome-bar__search-input"
            placeholder={t("chrome.searchPlaceholder")}
            aria-label={t("chrome.searchPlaceholder")}
            title={t("chrome.searchHint")}
            {...searchFieldProps}
            onFocus={() => {
              searchFieldProps.onFocus();
              preloadSearchPage();
            }}
            value={value}
            onChange={(e) => {
              e.target.setCustomValidity("");
              change(e.target.value);
            }}
          />
          <div style={{ display: "flex", alignItems: "center", flexDirection: 'row', width: '2pt', height: '80%', background: 'rgba(127, 127, 127,. 5)' }}>
          </div>
          <QueueIcon className="chrome-bar__search-icon" />
        </label>
      </form>
    </div>
  );
}
