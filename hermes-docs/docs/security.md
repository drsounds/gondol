---
sidebar_position: 10
title: Security
---

# Security

hm:// adds an address, not a new way in. Everything it does, the user could already do through the
app's own views and APIs.

## Who the request runs as

The **signed-in user**, always. Without a session every request answers **401**.

- Entity requests call the `entity_api_*` functions with the user's session. They are
  `SECURITY INVOKER`, so **row level security** decides which rows exist, what can be written, and
  what workspace a row lands in; quarantined rows stay hidden from everyone but their owner. Identity,
  owner, timestamps, `soft_deleted_at`, `workspace_id` and secret-looking columns can't be written
  and aren't returned.
- Function requests go through the **app router** with the user's session: its checks for scopes and
  input apply, and remote backends run only once a platform admin approved them.

## What the site and the user turned off

An app is reachable only when it is registered, the **site** enables it (or an enabled app depends
on it) and the **user** hasn't switched it off. An entity type is reachable only when the site shows
it (`siteShowsType()`: its entity types, the owning app, the feature's roles and aspects). Everything
else is a **404** that doesn't say why — and list calls pass the type as `p_allowed_types`, so the
database enforces it as well.

Site gating, like the rest of a site's settings, is enforced in the client; the data stays under each
table's RLS.

## SUB and PUB

- PUB channels are **private** Realtime channels: `hm:<user id>:<topic>`. The `realtime.messages`
  policies let a user listen and send only on topics with their own id.
- Entity events come from `event_log`, whose RLS lets users read only their own events.

## Electron

The hm:// handler serves only pages Spacify trusts: its own `sp://` apps, the live app and the dev
server. Other origins — embedded players, link previews, MCP-UI iframes — get **403**. The IPC
answering it is accepted only from the main window's top frame.

## Links

hm:// **links** (clicked in a page, or opened from another Android app) only navigate. They never
run a function or write anything, so a link from outside can't act for the user.
