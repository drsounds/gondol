---
sidebar_position: 3
title: URIs
---

# URIs

```text
hm://<app>
hm://<app>/<entity>
hm://<app>/<entity>/<key>
hm://<app>/<entity>/<key>/restore
hm://<app>/<function>
hm://<app>/<any>/<path>          (a SUB/PUB topic only)
```

The query string carries options: list filters, a function's input on GET, flags such as
`?permanent=true`. Path segments are percent-decoded.

## `<app>`

The app's **id** or its **slug**, case-insensitive: `ideas`, `yt-music-service`. Apps made at run time
(App Studio apps, remote apps) count too. An app that isn't registered, that the current site
doesn't enable, or that the user switched off answers **404**.

## `<entity>`

One of the app's entity types. An app's types are:

1. the keys of its manifest's `entities`,
2. its features' `entityTypes`,
3. every registered type whose edit sheet or page lives under one of the app's features.

Each type can be written four ways; all mean the same:

| Written as | Example |
| --- | --- |
| the type | `calendar_event` |
| the type in kebab case | `calendar-event` |
| its public slug (`ENTITY_ROUTES` / manifest `slug`) | `calendar-event` |
| its plural (the shelf sub-view's segment) | `calendar-events` |

A type the site doesn't show (`siteShowsType()`: the site's entity types, the app enabled there, the
feature's roles and aspects) answers **404**.

## `<key>`

The row's **slug** (`my-first-idea`), its **identifier** (22-character base62) or its **uuid**.
Resolution prefers an exact id, then an identifier, then the caller's own slug — slugs are unique
per owner, so two users' rows can share one.

## `<function>`

A key of the app's manifest `functions`, in snake case (`list_ideas`) or kebab case
(`list-ideas`), or the name of the edge function that answers it. Only declared functions are
reachable: an app's undeclared edge functions are not.

## Resolution order

For `hm://<app>/<segment>` the segment is tried as an entity type first, then as a function name.
Anything else under a valid app is a **topic**: it takes [SUB and PUB](./sub-pub.md), every other
method answers 404.

## Building URIs

```ts
import { toHermesUri, parseHermesUri } from "gondol/hermes";

toHermesUri("ideas", "idea", "my idea"); // "hm://ideas/idea/my%20idea"
parseHermesUri("hm://Ideas/idea/x?limit=5");
// { uri, app: "ideas", segments: ["idea", "x"], query: { limit: "5" } }
```

`hm:///idea` (no app) and other schemes parse as `null`.
