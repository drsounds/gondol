# Hermes (hm:// URIs)

`gondol/hermes` is one request/response API over every app's entities and server functions,
addressed by `hm://` URIs, after the Hermes protocol Spotify's clients speak to their backend. Besides
HTTP's verbs it has **SUB** (listen to a URI), **PUB** (send a message to everyone listening),
and server-originated **NOTIFY** messages for changes. Bodies are JSON.

| Method | URI | Does |
| --- | --- | --- |
| GET | `hm://<app>` | the app: its entity types and functions, each with its hm:// URI |
| GET | `hm://<app>/<entity>` | list rows: `?q=`, `where=` (JSON conditions, as `entities__list`), `match=any`, `order_by=`, `desc=true`, `limit=`, `offset=`, `fields=a,b`, `include_deleted=true`; `?describe` gives the type's fields |
| POST | `hm://<app>/<entity>` | create a row from the body's values (201) |
| GET | `hm://<app>/<entity>/<key>` | one row with references, referenced-by and tags (`?relations=false` without) |
| PUT / PATCH | `hm://<app>/<entity>/<key>` | change the body's fields |
| DELETE | `hm://<app>/<entity>/<key>` | to the trash (`?permanent=true` for good) |
| POST | `hm://<app>/<entity>/<key>/restore` | back from the trash |
| GET / POST | `hm://<app>/<function>` | run one of the app's manifest `functions` (input: the query, or the body) |
| SUB | any of the above, or `hm://<app>/<any/path>` | PUBs to the URI; for an app, a type or a row, also every change to its rows |
| PUB | the same | a message to the URI's listeners (202) |
| NOTIFY | a subscribed app, type or row | server push for a Realtime entity change; not a client request |

- `<app>` is the app's id or slug. `<entity>` is one of the app's entity types (its manifest
  `entities`, its features' `entityTypes`, or a type whose pages are the app's), written as the type
  (`calendar_event`), its public slug (`calendar-event`) or its plural (`calendar-events`).
  `<key>` is the row's slug, identifier or id. `<function>` is a function's name, snake or kebab case,
  or the edge function that answers it.
- Entities go through the host's `entity_api_*` Postgres functions (the same as the `entities__…`
  MCP tools) and functions through the [app router](./functions.md), always as the signed-in user, so
  row level security decides (workspaces and quarantines included). Signed out, everything is 401.
- An app the site leaves out or the user switched off, and an entity type the site doesn't show
  (`siteShowsType()`), is a 404, never saying why. List calls pass the type as `p_allowed_types`, so the
  database enforces it too.
- Errors are statuses with a problem body, `{title, status, detail}`: `P0002` → 404, `22023` → 422,
  `23505` → 409, `42501` → 403.

## In code

```ts
import { hermes, hermesRequest, subscribeHermes } from "gondol/hermes";

const ideas = await hermes.get("hm://ideas/idea?limit=10");
await hermes.put("hm://ideas/idea/my-idea", { status: "planned" });
const response = await hermesRequest({ uri: "hm://ideas/idea", method: "POST", body: { title: "New" } }); // never throws on 4xx/5xx

const stop = await subscribeHermes("hm://ideas/idea/my-idea", (message) => console.log(message.source, message.body));
await hermes.pub("hm://ideas/idea/my-idea", { typing: true });
stop();
```

`hermes.get/post/put/patch/delete` throw a `HermesError` (with `status`) on 4xx/5xx;
`hermesRequest()` answers like a server. `hermesViewPath(uri)` is the in-app page a URI stands for.

### fetch

`AppShell` calls `installHermes()`, which lets the page's own `fetch` take hm:// URIs:

```ts
await fetch("hm://ideas/idea", { method: "POST", body: JSON.stringify({ title: "New" }) });
const events = await fetch("hm://ideas/idea", { method: "SUB" }); // text/event-stream, one `event: message` per HermesMessage
```

A SUB response streams until its body is cancelled or the request's signal aborts.

## SUB and PUB

- A PUB reaches the page at once and the user's other sessions over a **private** Supabase Realtime
  broadcast channel, `hm:<user id>:<topic>`; the topic is the app, then the resolved path, with a row
  named by its id (so slug and id subscribers hear the same PUBs). The host's `realtime.messages`
  policies must let users use only their own `hm:<their id>:` topics. Without Realtime, PUBs still
  reach listeners in the same page.
- Entity changes come from the audit trail: one channel per user on its `event_log` inserts (the
  host adds `event_log` to the `supabase_realtime` publication). A SUB on an app hears its entity
  types, on a type its rows, on a row that row. Each message's `method` is `"NOTIFY"`, its `source`
  is `"entity"`, and its body is a JSON delta, not Protobuf or a revision number:
  `HermesEntityEvent` (`event` created/updated/deleted/linked/unlinked, `entity` URI, `attribute`,
  `value`, `oldValue`, `actorUri`, …): one per changed field, as the audit trail logs them.

## In the shells

- **Electron**: the host registers `hm` as a privileged scheme and answers it with
  `protocol.handle("hm", …)`, forwarding each request from a trusted page (its own `sp://` apps, the
  live app) to the main window, which answers it with `hermesFetch()` through the preload's
  `hermes` bridge (`ElectronHermesBridge` in `shell/desktopApp.ts`). So apps without gondol can
  `fetch("hm://…")` too, SUB included.
- **Capacitor (Android)** and **Tauri**: WebViews don't hand custom schemes to the page's fetch, so
  the page's patched `fetch` is what answers there. hm:// links from other apps open the app
  (an intent filter for the `hm` scheme) and go to `openHermesLink()`.
- Everywhere, a click on `<a href="hm://…">` opens the page the URI stands for.

## Full documentation

The protocol has a documentation site of its own, built with Docusaurus from `hermes-docs/`:
[drsounds.github.io/gondol/hermes](https://drsounds.github.io/gondol/hermes/).
