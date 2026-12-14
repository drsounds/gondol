# Customizable views

Users rearrange pages themselves: "Customize this page" (the header's grid button, the palette, or
the button at the end of the page on phones) puts every customizable view on the page in edit mode,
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

Elements may also carry `component`, `title`, `props` and `source` for components users add, which
later releases render. `parseLayout()` reads older versions forward and drops what it can't read.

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
