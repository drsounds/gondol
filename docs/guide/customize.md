# Customizable views

Users rearrange pages themselves: "Customize this page" (the header's grid button, the palette, the
button at the end of the page on phones, or holding AltGr on a desktop keyboard for as long as it is
held) puts every customizable view on the page in edit mode,
where elements are dragged into another order (by the handle with a mouse, by holding them for half a
second on a touch screen, or with ↑/↓ on the handle) and hidden. Each change is saved at once as an
override; the app's own defaults are never stored or changed, and "Reset to default" deletes the
override.

## Making a view customizable

Wrap the parts of a page in `<CustomizableView/>` (`gondol/customize/CustomizableView`), each with a
stable id:

```tsx
<CustomizableView
  view="home"
  title={t("nav.home")}
  elements={[
    { id: "planning.in-progress", title: t("planning.inProgress"), node: <InProgress /> },
    { id: "media.start-hub", title: t("hubs.home"), node: <StartHub /> },
  ]}
/>
```

The `view` id and the element ids are stored in layouts, so keep them stable; rename an element and
users who moved it get it back in its default place. Outside edit mode the wrappers are
`display: contents`, so a page nobody customized lays out exactly as before. Elements added in a
later release show up in their default place next to the element before them, also for users who
customized the page earlier.

## Layouts

A layout is versioned JSON (`src/customize/layout.ts`, pure and tested):

```json
{ "version": 1, "elements": [{ "id": "media.start-hub" }, { "id": "planning.in-progress", "hidden": true }] }
```

Elements may also carry `component`, `title`, `props` and `source` for components users add (see
below). `parseLayout()` reads older versions forward and drops what it can't read.

They live in the host's `view_layouts` table, one row per `scope` (`user`, `workspace`, `site`),
`scope_id` and `view_id`, with the layout in `layout jsonb` and `schema_version`. The most specific
scope wins: the user's, then the open workspace's, then the site's, then the view's defaults. A
site's owner can save a layout for everyone on the site from the edit bar ("Save changes for").
Access follows app settings, so Spacify's policies call `app_settings_can_read()` and
`app_settings_can_write()`:

```sql
create table public.view_layouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  scope text not null check (scope in ('user', 'workspace', 'site')),
  scope_id uuid not null,
  view_id text not null,
  layout jsonb not null,
  schema_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scope, scope_id, view_id)
);
```

## Everything is customizable

Outside the views an app wraps itself, the shell makes the rest customizable too:

- **The menu**: the apps' order and which are shown (view `menu`, one element per app section) and
  each app's pages (`menu:<section id>`). `useCustomizedMenu()` (`shell/CustomizableMenu.tsx`)
  applies them wherever the menu is drawn: the sidebar, the apps menu and the phone drawer.
- **The header's buttons and the main menu's items** (the phone tab bar): `<CustomizableChildren/>`
  makes every keyed child of the host's `chromeActions` and `navItems` an element (views `header`
  and `nav`), named by its `data-customize-title`, `label` or `aria-label`. Give each child a stable
  `key`.
- **Any other page**: `<PageCustomizer/>` (in AppShell) finds the page's parts (the children of the
  first element below the content that has more than one) and reorders and hides them with CSS
  `order`, without touching the app's DOM (view `page:/<feature path>`, and `page:/<path>/*` below
  it). A part is known by its `data-customize-id`, else its tag and classes; give a part that comes
  and goes an id. Pages that render a `<CustomizableView/>` themselves are left to it.

`<CustomizableView axis="x"/>` is for rows (dragged sideways, ←/→), `compact` draws the handle beside
small elements, and `entry={false}` keeps a view that isn't the page's own (the menu, the header)
from getting the phones' "Customize this page" button and "Add element".

## Components and declared views

Apps declare the parts users can place on any customizable view in their manifest's `components`,
and attach the code with defineApp's `components` (`lazyWidget` keeps it out of the first load):

```json
"components": [
  {
    "id": "playlist",
    "name": { "en": "Playlist", "sv": "Spellista" },
    "iconName": "playlist",
    "props": [
      { "key": "playlist", "type": "entity", "entityTypes": ["playlist"], "required": true, "label": { "en": "Playlist" } },
      { "key": "limit", "type": "number", "default": 10, "label": { "en": "How many" } }
    ]
  }
]
```

A component is `<app>.<id>` in layouts. It gets `ViewComponentProps`: its `props` (defaults filled
in), its `title`, `viewId` and `elementId`. Settings are `text`, `longText`, `number`, `checkbox`,
`select` (`options`) and `entity` (an EntityPicker, `entityTypes`, `multiple`; values are URIs);
"Settings" on the element edits them and its heading. `views` limits where it can be placed (ids or
prefixes ending in `*`), `feature` ties it to a feature for sites. Until its required settings are
filled the component isn't drawn; one whose app is off waits for it. `<EntityUriList/>` is the list
most components draw. Gondol's own: `library.items` (saved or pinned) and `playlists.playlist`.

"Add element" in the edit bar lists the components of apps that are on and offered by the site
(`useViewComponents()`) and adds the picked one at the end of the page's view.

An app can also declare whole `views` made of components (`<app>.<id>`), which `<DeclaredViewPage/>`
renders and users customize like any view, and from which a host's custom pages can start
(`useDeclaredViews()`). `<ComposedView/>` renders a view made only of components; give it a `store`
(`{ layout, save }`) to keep the layout in a row of your own instead of `view_layouts`, as
Spacify's custom views do.
