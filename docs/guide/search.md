# The search app

Gondol's `search` app is the search page at `/search`: a Spotify-style search over every entity the
user can see (their own rows plus other users' public ones), backed by the `search_entities()`
Postgres function that also powers `@` mentions and `<EntityPicker/>` (see
[Search and filters](./search-and-filters.md)). With an empty query the page shows the user's recent
searches and a **Browse all** grid of tiles.

## Switching it on

```ts
import { searchApp } from "gondol/builtin/search";
configureGondol({ apps: [...myApps, searchApp] });
// or, with the Vite plugin:
gondolApps({ dir: "apps", builtin: ["search"] });
```

The feature is `hiddenFromNav`: the shell's chrome search field opens it, and a host that wants a
menu item for it adds one itself.

Typing never re-renders the host's view per keystroke: the chrome field (`useChromeSearch` +
`ChromeSearchForm`) and the page's own field keep the text locally and write `?q=` once typing
pauses (200 ms; Enter writes it at once). From another page the chrome field first fetches the
results (`searchQueryOptions()`, `gondol/search/searchQuery`, at most 1.5 s) and preloads the page's
code on focus, so /search opens with its results instead of blanking the view. Earlier results stay
while the next ones load. A host renders feature pages through `FeaturePage`
(`gondol/apps/components/FeaturePage`), whose Suspense keeps a lazy page's first load in the content
area.

## Apps and features

Above the entity results, **Apps and features** lists the menu's apps and pages whose name matches
(then, weaker, the app and page name together, the path and the description; case and diacritics
ignored, every word must match; the manifest's names in every locale match too, so "kalender" finds Calendar). It reads the menu's own entries, `useAppNavigation()`, through
`useMenuSearch(query)` (`gondol/search/useMenuSearch`; the pure matcher is `searchMenu()` in
`gondol/search/menuSearch`), so an app that is off or that the site leaves out, a feature the site
doesn't offer (roles and aspects), a developer-only page outside developer mode and a
`hiddenFromNav` page never show, while App Studio and remote apps' pages do. An app opens its
default page; a page that is just its app isn't listed twice. Matching is local, so these rows show
at once while the entity results load, and a query matching only apps shows no "No results". A type
chip hides them.

## Browse tiles

Every app can put a tile on the browse grid. A manifest feature does it with `browse`:

```json
{ "id": "playlists", "path": "playlists", "browse": { "label": "nav.playlists", "iconName": "play", "hue": 141, "order": 20 } }
```

and code can answer `searchBrowseHook` (`gondol/apps/shellHooks`) directly, which is how a host adds
tiles for pages that aren't app features:

```ts
import { answer } from "gondol/apps/contributions";
import { searchBrowseHook } from "gondol/apps/shellHooks";

configureGondol({
  resolutions: [answer(searchBrowseHook, { label: "nav.entries", path: "/entries", icon: "list-ul", hue: 214, order: 10 })],
});
```

Tiles sort by `order` (ascending); tiles without one come last, in app order. Gondol's own apps use
library 40, playlists 20, streams 160 and analytics 170, so leave gaps between yours.

## Opening a result

A result opens its entity's view (`resolveEntityUri()`); a host that renders the panel itself can
pass `onOpenUri` to `SearchPanel` (`gondol/builtin/search/features/search/src/components/SearchPanel`).
