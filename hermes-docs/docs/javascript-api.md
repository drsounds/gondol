---
sidebar_position: 9
title: JavaScript API
---

# JavaScript API

```ts
import { hermes, hermesRequest, subscribeHermes, publishHermes, hermesFetch } from "gondol/hermes";
```

Everything is exported from `gondol/hermes` (and from `gondol/hermes/uri`, `…/hermes`, `…/fetch`,
`…/install` one by one).

## `hermes`

The API as one object. The request shortcuts resolve with the body and throw a
[`HermesError`](./errors.md) on 4xx/5xx.

| Member | Does |
| --- | --- |
| `hermes.get<T>(uri, signal?)` | GET |
| `hermes.post<T>(uri, body?, signal?)` | POST |
| `hermes.put<T>(uri, body, signal?)` | PUT |
| `hermes.patch<T>(uri, body, signal?)` | PATCH |
| `hermes.delete<T>(uri, signal?)` | DELETE |
| `hermes.sub(uri, listener)` | `subscribeHermes` |
| `hermes.pub(uri, body, headers?)` | `publishHermes` |
| `hermes.request(request)` | `hermesRequest` |
| `hermes.viewPath(uri)` | `hermesViewPath` |

## `hermesRequest(request): Promise<HermesResponse>`

Answers like a server and never throws for a status (only for an aborted signal).

```ts
type HermesRequest = {
  uri: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "SUB" | "PUB" | string; // default GET
  headers?: Record<string, string>;
  body?: unknown; // a string is parsed as JSON when it is some
  signal?: AbortSignal;
};

type HermesResponse = {
  uri: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: unknown;
};
```

`SUB` answers 400 here — it needs a listener. `NOTIFY` is server-originated and answers 405
when sent as a request.

## `subscribeHermes(uri, listener): Promise<() => void>`

Resolves once listening, with the function that stops it; rejects with a `HermesError` (401, 404, …).
The listener gets [`HermesMessage`](./sub-pub.md#messages)s.

## `publishHermes(uri, body, headers?): Promise<void>`

Sends a message to the URI's listeners. See [SUB and PUB](./sub-pub.md).

## `hermesFetch(input, init?): Promise<Response>`

`fetch` for hm:// URIs, answering with a real `Response`; `SUB` answers a `text/event-stream`.

## `installHermesFetch(): () => void`

Patches `window.fetch` so it takes hm:// URIs (all other URLs pass through). Returns the undo.

## `installHermes({ navigate }): () => void`

What gondol's `AppShell` calls once: `installHermesFetch()`, opening `<a href="hm://…">` links
with `navigate`, and serving the [Electron handler](./platforms/electron.md) when the shell has one.
An app that doesn't use `AppShell` can call it itself.

## `openHermesLink(uri, navigate): boolean`

Opens the page an hm:// URI stands for; false when it stands for none (a function, an unknown or
hidden app). Used for links from outside, like the [Android app's](./platforms/android.md).

## `hermesViewPath(uri): string | null`

The in-app path a URI stands for:

| URI | Path |
| --- | --- |
| `hm://ideas` | the app's default feature (`/ideas`) |
| `hm://ideas/idea` | the feature the type belongs to (`/ideas`) |
| `hm://ideas/idea/<key>` | the row's view (`entityViewPath()`) |
| `hm://ideas/list_ideas` | `null` |

## Resolving

| Function | Does |
| --- | --- |
| `parseHermesUri(uri)` | `{ uri, app, segments, query }` or `null` |
| `toHermesUri(app, ...segments)` | builds a URI |
| `isHermesUri(value)` | whether a string starts with `hm:` |
| `hermesMethod(value)` | the method in upper case, or `null` |
| `resolveHermesUri(parsed)` | the `HermesTarget` (`app`, `entity`, `function` or `topic`), or `null` |
| `hermesApp(name)` | the registered app that's on here, or `null` |
| `hermesAppEntityTypes(app)` | the app's entity types |
| `statusForDatabaseError(code)` | the HTTP status for a Postgres/PostgREST error code |

## In a remote app or an App Studio page

Remote apps share the host's gondol modules, so `import { hermes } from "gondol/hermes"` works as in
a built-in app. HTML in an iframe without gondol (an MCP-UI resource, an `sp://` app in Electron) can
use `fetch("hm://…")` only where the shell answers the scheme — today the
[Electron app](./platforms/electron.md).
