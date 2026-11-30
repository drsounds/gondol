---
slug: /
sidebar_position: 1
title: Introduction
description: hm:// is gondol's take on Spotify's Hermes protocol, an address for every app's entities and functions.
---

# The hm:// protocol

**hm://** is one request/response protocol over everything a gondol app keeps: every app's
**entities** (tasks, ideas, books, playlists, …) and its **server functions**. It is gondol's take on
**Hermes**, the protocol Spotify's clients use to talk to their backend, with **SUB**, **PUB** and
server-originated **NOTIFY** messages for live updates.

```text
hm://ideas/idea/my-first-idea
└┬┘  └─┬─┘ └┬─┘ └─────┬─────┘
scheme app  entity   key (slug, identifier or id)
```

```js
// In any gondol app (Spacify, …): fetch takes hm:// URIs.
const ideas = await fetch("hm://ideas/idea?limit=5").then((r) => r.json());

// Or the JavaScript API.
import { hermes } from "gondol/hermes";
await hermes.put("hm://ideas/idea/my-first-idea", { status: "planned" });

// Live: every change to the idea, and every message PUBlished to it.
const stop = await hermes.sub("hm://ideas/idea/my-first-idea", (message) => console.log(message.body));
```

## What it gives you

- **One address for everything.** `hm://<app>/<entity>[/<key>]` reaches any row of any app;
  `hm://<app>/<function>` runs any function an app declares. No table names, no endpoints to learn.
- **The verbs you know.** <span class="hm-method">GET</span> <span class="hm-method">POST</span>
  <span class="hm-method">PUT</span> <span class="hm-method">PATCH</span> <span class="hm-method">DELETE</span>, plus
  <span class="hm-method">SUB</span> to listen, <span class="hm-method">PUB</span> to send and
  <span class="hm-method">NOTIFY</span> for server-pushed changes.
- **The user's rights, nothing more.** Every request runs as the signed-in user through row level
  security; apps and entity types a site hides are simply not there. See [Security](./security.md).
- **Everywhere the app runs.** `fetch("hm://…")` in the browser, a real `hm://` protocol handler in
  the Electron app for every page it trusts, and `hm://` links that open the Android app. See
  [Platforms](./platforms/web.md).

## How it maps

| hm:// | Goes to |
| --- | --- |
| `hm://<app>` | the app's manifest: its entity types and functions |
| `hm://<app>/<entity>[/<key>]` | the entity API (`entity_api_*` Postgres functions), the same as the AI's `entities__…` tools |
| `hm://<app>/<function>` | the app router (`/apps/<app>/functions/<name>`) |
| SUB / PUB | Supabase Realtime: private broadcast channels and the audit trail's `event_log` |

Next: [Quick start](./quick-start.md).
