# Entity resolvers

Entities carry external identifiers and URIs (an ISBN, an ISRC, a Wikidata item, a Discogs release, …).
An **entity resolver** looks an entity up in an external source through them. Apps bring resolvers:
they declare them in their manifest and implement each as a service class; users set them up with
their API keys; every run is kept, with a revision history of what the source said.

- `gondol/resolvers` is the foundation: the service class interface (`EntityResolverService`,
  `BaseEntityResolver`), the registry of the apps' resolvers, running one and the data layer.
- `gondol/builtin/resolvers` is the app around it: `/entity-resolvers` (the user's resolvers),
  `/entity-resolutions` (the history) and "Resolve…" in every entity's "⋯" menu.

```ts
import { resolversApp } from "gondol/builtin/resolvers";
configureGondol({ apps: [...apps, resolversApp] });
// or with the Vite plugin: gondolApps({ builtin: ["resolvers"] })
```

## Declaring a resolver

A manifest's `resolvers` lists what the app brings:

```json
"resolvers": [
  {
    "id": "wikidata",
    "name": { "en": "Wikidata", "sv": "Wikidata" },
    "description": { "en": "Names, dates and identifiers from Wikidata." },
    "iconName": "globe",
    "entityTypes": ["creator", "organization"],
    "uriTypes": ["Wikidata"],
    "uriPrefixes": ["https://www.wikidata.org/"],
    "idTypes": ["isni"],
    "hosts": ["www.wikidata.org"],
    "fields": [
      { "key": "language", "type": "string", "label": { "en": "Language" }, "default": "en" }
    ],
    "secrets": []
  }
]
```

| Key | |
| --- | --- |
| `entityTypes` | The types it resolves; every type when left out. |
| `uriTypes` | External URIs it reads, by their free-text type (case-insensitive). |
| `uriPrefixes` | External URIs it reads, by how they start (`https://www.wikidata.org/`, `spotify:`). |
| `idTypes` | External ids it reads (`isbn`, `isrc`, `upc`, …; a custom id by its label). |
| `hosts` | The HTTPS hosts it may call (`*.example.com` for subdomains). The server refuses any other, redirects included. |
| `fields` | API fields the user fills in, typed like [app settings](./settings.md) (`select`, `checkbox`, `checkboxes`, `text`, `string`, `number`). `scope` is ignored: they belong to the user's resolver. |
| `secrets` | API keys and other secrets (`key`, `label`, `description`, `required`). Only ever written; never read back by the browser. |
| `related` | The relations its results list as related entities (`credit`, …), which runs can sync (see below). |
| `constraints` | What the user can narrow its results by (see [Constraints](#constraints)). |
| `searchTypes` | The entity types its `search()` finds (see [Searching a source](#searching-a-source)). |
| `deliveryTypes` | The entity types its `deliver()` sends upstream (see [Delivering upstream](#delivering-upstream)). |
| `endpoints` | Public or protected addresses a delivery can be published at. |
| `resolves` | `false` for one that only delivers: no "Resolve…". |

## Implementing it

The code is defineApp's `resolvers`, by id: a factory making a class that implements
`EntityResolverService`. Extend `BaseEntityResolver`, whose `targets()` follows the manifest's
`entityTypes`, `uriTypes`, `uriPrefixes` and `idTypes`, and write `resolve()`:

```ts
import { defineApp } from "gondol/apps/defineApp";
import { BaseEntityResolver } from "gondol/resolvers/BaseEntityResolver";
import type { ResolveContext, ResolveResult } from "gondol/resolvers/types";

class WikidataResolver extends BaseEntityResolver {
  async resolve({ target, settings, fetch }: ResolveContext): Promise<ResolveResult> {
    const qid = /Q\d+/.exec(target.externalUri?.value ?? "")?.[0];
    if (!qid) return { status: "not_found" };
    const body = await this.fetchJson<WikidataResponse>(fetch, `https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`);
    const item = body?.entities[qid];
    if (!item) return { status: "not_found" };
    const language = String(settings.language ?? "en");
    return {
      status: "resolved",
      externalUri: `https://www.wikidata.org/wiki/${qid}`,
      title: item.labels[language]?.value,
      data: { label: item.labels[language]?.value ?? null, description: item.descriptions[language]?.value ?? null },
      discovered: { ids: [/* an ISNI it knows */] },
    };
  }
}

export default defineApp({ manifest, pages, resolvers: { wikidata: (definition) => new WikidataResolver(definition) } });
```

An app built by hand (not with defineApp) adds `resolverResolutions(manifest.id, manifest.resolvers,
{ … })` (`gondol/resolvers/registry`) to its bundle's `resolutions`.

`resolve()` gets a `ResolveContext`:

| | |
| --- | --- |
| `entity` | The entity (`uri`, `type`, `id`, `name`). |
| `target` | What to look up: one external URI or id (or neither, for a resolver whose own `targets()` looks the entity up by name). |
| `refs` | Every external URI and id the entity has. |
| `settings` | The user's API fields, with the manifest's defaults filled in. |
| `secretKeys` | Which secrets the user has set. |
| `previous` | The last successful run on this target (revision, data, date), e.g. to keep what didn't change. |
| `constraints` | The user's [constraints](#constraints) that apply to the entity's type. |
| `fetch(url, init)` | `fetch()` through the server. <code v-pre>{{secret.&lt;key&gt;}}</code> in the URL, a header value or a string body is replaced there with the user's secret: <code v-pre>fetch(url, { headers: { Authorization: "Discogs token={{secret.token}}" } })</code>. Resolves to a `Response` with the upstream's status. |

It answers `{ status: "resolved" | "not_found", externalUri?, title?, data?, discovered? }`. `data` is
JSON, flattened to the fields worth keeping: each run is compared with the previous one key by key.
`discovered` lists external ids and URIs the source knows; the "Resolve…" sheet offers to add those
the entity lacks (through the host's `useExternalRefs().add`). A resolver that throws is recorded as a
failed run with its message. The optional `test(context)` backs the "Test" button of the resolver's
sheet.

## Related entities

A result may also list `related` entities: things the source relates to the one resolved, such as a
release's artists or a book's authors, each with the external URIs and ids that identify it:

```ts
related: release.artists.map((a) => ({
  relation: "credit",
  type: "creator",
  role: "performer",
  name: a.name,
  kind: "group",
  uris: [{ type: "Discogs", value: `https://www.discogs.com/artist/${a.id}` }],
})),
```

Gondol doesn't know what a credit is: the app that owns a relation answers `relatedSyncHook`
(`gondol/resolvers/related`) with a syncer, for its bundle's `resolutions`:

```ts
relatedSyncResolution({
  relations: ["credit"],
  types: ["creator"],
  sync: async (entity, items) => items.map((item) => /* find by item.uris/ids, else create; link */ ({ ...item, action: "linked", uri })),
});
```

It finds each item by its refs (or makes it, adding the refs), links it to the entity and answers
per item what it did: `created`, `linked`, `kept` (already linked), `skipped` or `failed`, with the
entity's `uri` and a `message`. Items no syncer handles are `skipped`; a syncer that throws marks its
items `failed`. A user's resolver syncs on every run while its "Sync related entities" is on
(`sync_related`, shown for resolvers that declare `related`); otherwise "Sync related entities" in the
"Resolve…" sheet does it for the selected run. The run keeps `related` and what was `synced`.

A related item may also carry `data`, whatever else its syncer needs, e.g. values to fill the
resolved entity's empty fields with.

## Constraints

A user can narrow what a resolver accepts: only some publishers, a label, a range of years. The
resolver declares what can be narrowed:

```json
"constraints": [
  { "key": "publisher", "type": "text", "label": { "en": "Publisher" }, "entityTypes": ["book"] },
  { "key": "year", "type": "range", "label": { "en": "Year" } }
]
```

A `text` constraint is a list of values, one of which the result's value must contain (whatever
the case); a `range` is a number between an optional `min` and `max`. `entityTypes` limits one to
some types. The resolver's sheet shows them, and the user's values are kept in
`entity_resolvers.constraints`.

A result reports its values as `facets`, by the same keys:

```ts
return { status: "resolved", title, data, facets: { publisher: ["Polar"], year: 1976 } };
```

Gondol checks every resolved run against them: one that fails, or lacks the facet, is recorded as
`not_found` with the failed keys in `error`, and nothing of it is synced. Search hits are checked
the same way. A resolver may also read `context.constraints` to ask its source for less, or to pick
among several matches (`failedConstraints()`, `gondol/resolvers/constraints`).

## Searching a source

A resolver with `searchTypes` in its manifest and a `search()` method is also asked about the
search page's query, and `/search` lists what it finds under the user's own results, a section per
set-up resolver (the resolvers app answers the shell's `searchSectionsHook`). The resolver's "Search
this source" switch (`entity_resolvers.search_enabled`) turns it off. Queries shorter than three
characters aren't sent.

```ts
async search({ query, types, limit, constraints, fetch }: SearchContext): Promise<ResolverSearchHit[]> {
  return [{
    type: "book",
    title: "…",
    subtitle: "Author · 1945",
    externalUri: { type: "Libris", value: "https://libris.kb.se/…" },
    refs: { ids: [{ type: "isbn", label: "", value: "9789129697704" }] },
    data: { /* what the importer needs */ },
    facets: { year: 1945 },
  }];
}
```

**Add** on a hit imports it: the app that owns the type answers `externalImportHook`
(`gondol/resolvers/search`) with an importer, which finds the user's entity with the hit's address
or ids, else makes one, and keeps those refs on it:

```ts
externalImportResolution({ types: ["book"], import: async (hit) => ({ uri: "spacify:book:…", created: true }) });
```

Gondol then resolves the new entity by the hit's address with the same resolver, so related
entities are synced like on any run, and opens it. Hits of types nothing imports aren't asked for.
`<ExternalResults query type onOpenUri resolverKeys />`
(`gondol/builtin/resolvers/components/ExternalResults`) draws the same sections elsewhere, e.g. on a
page of a source's own.

An app adds its own part to the search page by answering `searchSectionsHook`
(`gondol/apps/shellHooks`).

## Bulk sync

Everything a source has within the user's constraints can be imported in one go, by hand or on a
schedule. A resolver declares the types (`"syncTypes": ["book", "release"]`) and lists them a page
at a time:

```ts
async browse({ type, constraints, cursor, limit, fetch }: BrowseContext): Promise<ResolverBrowsePage> {
  // Ask the source only for what meets the constraints; throw if none of them narrows it.
  return { hits, next: more ? String(offset + hits.length) : null };
}
```

A type is only offered once the user has set a constraint that applies to it, and has an importer
(`externalImportHook`). The resolver's sheet then has "Bulk sync": "Sync everything matching", a
schedule (five-field cron in a time zone), the most new entities per type and sync (`sync_limit`)
and the latest runs, which can be cancelled; the list's row menu syncs too. A sync walks the pages,
drops hits outside the constraints, imports each one and resolves it (so related entities are
synced); entities the resolver has already looked up are left as they are and don't count towards
the limit. Progress is kept after every hit, so an interrupted sync goes on where it was. It gives
up after ten failures in a row.

### Where syncs run

`entity_resolver_syncs` is the queue. The host's database queues scheduled syncs and either pokes
the host's **server** (which runs them with the app closed) or, without one, leaves them for an
**open app** to claim (the resolvers app's runner widget).

Resolvers, importers and syncers are the apps' code, so the server runner is a route in the host's
app server (`handleResolverSyncRequest()`, `gondol/resolvers/syncServer`; its comment shows the
route), configured with `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. It gets `{ syncId }` with a
short-lived JWT of the owner, signed by the database, so it needs no service role and RLS applies.
On the server, importers and syncers get `{ client }` as a last argument: query through it
(`context?.client ?? supabase`).

## Delivering upstream

A resolver can also send the user's entities, with their media files, **to** its source (a
distributor, an archive, a partner's catalogue):

```json
{
  "id": "feed",
  "name": { "en": "Delivery feed" },
  "resolves": false,
  "entityTypes": ["release"],
  "deliveryTypes": ["release"],
  "hosts": [],
  "endpoints": [
    { "id": "public", "name": { "en": "Public address" }, "access": "public" },
    { "id": "protected", "name": { "en": "With an access key" }, "access": "protected" }
  ]
}
```

There are two ways out, and a resolver may offer both:

- **Transfer** (it declares `hosts`): `deliver()` has the server read each file and send it to the
  source.
- **Endpoints** (`endpoints`): the delivery is published at an address of the host's own, which the
  source fetches. A `public` one takes only its unguessable address; a `protected` one also an access
  key the user makes, hands over, and can replace.

`BaseDeliveryResolver` is enough for endpoints only. A resolver that pushes writes `deliver()`:

```ts
class ArchiveResolver extends BaseDeliveryResolver {
  override async deliver({ package: pack, previous, transfer }: DeliverContext): Promise<DeliverResult> {
    for (const file of pack.files) {
      const response = await transfer(file.key, {
        url: `https://upload.example.com/items/${file.name}`,
        headers: { Authorization: "Bearer {{secret.token}}" },
      });
      if (!response.ok) throw new Error(`${file.name} was refused (${response.status})`);
    }
    return { externalUri: "https://example.com/items/1", externalIds: [{ type: "custom", label: "Archive", value: "1" }] };
  }
}
```

`transfer(fileKey, { url, method, headers, multipart })` sends the file as the body (`PUT` by
default) or as `multipart/form-data`; <code v-pre>{{secret.&lt;key&gt;}}</code> works as in `fetch`, which is there for the
metadata. Files are at most 100 MB (`RESOLVER_MAX_TRANSFER_BYTES`), redirects aren't followed (the
answer, with its `location`, is yours to act on) and files over 32 MB are streamed without a
checksum. `previous` is the last delivery to the same destination, to update rather than recreate and
to skip unchanged files. `withdraw()`, optional, takes a delivery down at the source.

**What goes** is the business of the app that owns the type, which answers `deliverySourceHook`
(`gondol/resolvers/delivery`):

```ts
deliverySourceResolution({
  types: ["release"],
  collect: async (entity, context) => ({
    title, data, refs,
    files: [{ key: "cover", role: "cover", name: "cover.jpg", url, storage: { bucket: "media", path }, mediaId }],
  }),
});
```

`url` must be public https; a file in the project's public storage also names its `storage` place,
which is what the server reads. Keep keys of `data` and `files` stable.

**Deliver…** then shows in the entity's "⋯" menu while the user has such a resolver: a row per
destination (with whether the entity changed since it went there), the endpoints' addresses and keys,
and the history. Every attempt is an `entity_deliveries` row with the data and files delivered, what
happened to each file, the source's ids and address, and a revision. "Sync upstream" in the
resolver's sheet delivers again whatever changed (`syncUpstream()`); it runs in the open app, not on
a schedule. `/entity-deliveries` lists everything.

An endpoint serves the latest delivery, so delivering again updates what the source fetches:

```
GET /functions/v1/entity-delivery/<token>              data, external ids and files (JSON; JSON-LD on request)
GET /functions/v1/entity-delivery/<token>/files/<key>  a file (HEAD and Range work)
```

A protected one wants `Authorization: Bearer <key>`, or the key as the password of basic
authentication. Withdrawing, switching the address or its resolver off, or deleting the resolver
stops it.

## Linked data

Resolvers exchange entities as schema.org JSON-LD too: a delivery carries its package as a document
(`context.jsonLd`, and what an endpoint serves for `Accept: application/ld+json`), and a result may
answer with a source's document (`jsonLd`) for the type's mapping to read. See
[Linked data](./linked-data.md).

## Setting one up

Every app that brings resolvers gets a "Entity resolvers" section in its settings (Account › App
settings): each resolver it brings, the user's own of that kind, and "Set up". Both open the routed
sheets of `/entity-resolvers` (`/entity-resolvers/new`, `/entity-resolvers/<key>/edit`), which close
back to the settings. The sheet edits the name, on/off, which of the declared entity types it runs
on, the API fields and the API keys (password fields that show whether a key is set; empty keeps it).

## Running

"Resolve…" shows in an entity's "⋯" menu (ActionMenu, for any `uri`) while the user has an enabled
resolver for its type. Its sheet lists one row per resolver and target, with the last run's
revision and status, "Resolve" per row and "Resolve all", the entity's history (newest first) and,
in the preview, what the selected run found and what changed. `/entity-resolutions` lists every run,
filtered by status or to runs with changes. `runEntityResolution()` (`gondol/resolvers/data`) runs one
from code.

## The host's part

- **External refs**: answer `useExternalRefs(uri)` in `registerEntityExtensions()` (or the
  `entityExtensionsHook`) with the entity's `{ ids, uris }` and, optionally, `add(refs)`.
- **Tables** (migration in the host, like every app's):

  | Table | |
  | --- | --- |
  | `entity_resolver_syncs` | One row per bulk sync: `user_id`, `resolver_id` (cascade), `trigger` (`manual`, `schedule`), `status` (`queued`, `running`, `succeeded`, `failed`, `cancelled`; one active per resolver), `headers` (jsonb: the `x-…` request headers its queries are sent with), `position`, `counts`, `error`, `runner`, `queued_at`, `started_at`, `heartbeat_at`, `finished_at`. The owner reads, deletes and updates the progress columns. `queue_resolver_sync(p_resolver_id)` queues one (refusing without constraints), `claim_resolver_sync(p_runner)` hands an open app a queued one (nothing while a server runs them); a minute job queues scheduled ones, re-queues those whose heartbeat is ten minutes old and pokes the server. |
  | `entity_resolvers` | `sync_cron`, `sync_time_zone` (default `UTC`), `sync_limit` (default 100), and: `id`, `user_id`, `app_id`, `resolver` (the manifest id), `name`, `enabled`, `settings` jsonb (the API fields), `entity_types` text[] (NULL = all declared), `sync_related` boolean (default true), `constraints` jsonb (default `{}`), `search_enabled` boolean (default true), `secret_keys` text[] (kept by the function below), `last_resolved_at`, `identifier`, `slug`, timestamps. Private to its owner. |
  | `entity_resolver_secrets` | `resolver_id`, `user_id`, `key`, `value`. No grants to `authenticated`; written by `set_entity_resolver_secret(p_resolver_id, p_key, p_value)` (NULL removes; returns the keys set), read only by the service role. |
  | `entity_resolutions` | One row per run: `resolver_id` (SET NULL when the resolver goes), `app_id`, `resolver`, `entity_type`, `entity_id`, `target_key`, the external URI or id looked up, `status` (`resolved`, `not_found`, `failed`), `title`, `data`, `discovered`, `related`, `synced` and `synced_at` (the only columns the owner may update), `error`, `duration_ms`, `resolved_at`. A trigger sets `revision`, `changes` and `changed` and stamps the resolver's `last_resolved_at`. |

  | `entity_deliveries` | One row per delivery: `resolver_id` (SET NULL), `app_id`, `resolver`, `entity_type`, `entity_id`, `endpoint` (`''` = sent to the source), `endpoint_id`, `status` (`delivering`, `delivered`, `failed`, `withdrawn`), `title`, `data`, `files` (jsonb list), `linked_data` (jsonb: the delivery as JSON-LD), `package_hash`, `external_uri`, `external_ids`, `external_uris`, `response`, `error`, `duration_ms`, `started_at`, `delivered_at`, `withdrawn_at`, `identifier`, `slug`. A trigger sets `revision`, `changes` and `changed` when it becomes `delivered`, after which only its withdrawal changes it. |
  | `entity_delivery_endpoints` | `resolver_id` (cascade), `entity_type`, `entity_id`, `endpoint`, `access`, `token` (64 hex characters, set by the database), `enabled`, `key_created_at`, `last_fetched_at`, `fetch_count`; one per resolver, entity and endpoint. Keys are kept hashed where nobody but the service role reads, made by `create_entity_delivery_key(p_endpoint_id)`, which returns the key once. |

  A run's `changes` are `{ key: { from, to } }` against the previous **resolved** run of the same kind
  of resolver (app + id) on the same entity and target, and its `revision` is that run's plus one
  when anything changed (1 for the first). Runs that found nothing or failed keep the last revision
  and change nothing, so the resolved rows with `changed` are the target's revisions.
- **Serving endpoints**: `resolve_delivery_endpoint(p_token, p_key, p_count)`, for the service role
  only, answers `{ status: 200 | 401 | 404, delivery }` and is where the host says what may be served
  (not a deleted or restricted entity); refusing to start a delivery of a restricted one is its job too. The `entity-delivery` function takes no Supabase token: set
  `verify_jwt = false`. It uses `SUPABASE_PUBLIC_URL`, when set, for the file links it lists, and both
  functions read files only from the project's public storage and public https hosts
  (`RESOLVER_FILE_HOSTS` allows others).
- **The proxy**: `gondol-api --builtin resolvers --functions supabase/functions` writes the
  `entity-resolver` edge function and `<out>/resolvers.json` (every app's resolvers' hosts and
  secret keys). It reads the resolver as the user, refuses hosts and secrets its manifest doesn't
  declare, fills the secrets in with the service role (`SUPABASE_SERVICE_ROLE_KEY`), follows at
  most three redirects on the declared hosts, limits answers to 5 MB and 20 s, and redacts secret
  values from what it hands back. Resolvers of remote apps (not in `resolvers.json`) can't call out
  until the host's API files are regenerated with them.
