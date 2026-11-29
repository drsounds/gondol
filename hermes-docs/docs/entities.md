---
sidebar_position: 5
title: Entities
---

# Entities

`hm://<app>/<entity>[/<key>]` is the entity API: the host's `entity_api_*` Postgres functions,
`SECURITY INVOKER` over every type in `entity_type_tables()`. They are the same functions the AI's
`entities__…` MCP tools call, so anything an AI can do with an entity, hm:// can too. Every call
passes the type as `p_allowed_types`, so the database itself refuses any other type.

## List

```http
GET hm://tasks/task?q=invoice&where=[{"field":"done","op":"eq","value":false}]&order_by=due_on&limit=20
```

| Query | Meaning |
| --- | --- |
| `q` (or `query`) | words in the row's label |
| `where` (or `conditions`) | JSON list of `{field, op, value}`; ops `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `contains`, `not_contains`, `empty`, `not_empty`; values may use `{{today}}`, `{{today+N}}`, `{{now}}` |
| `match` | `all` (default) or `any` |
| `order_by` (or `orderBy`) | a column |
| `desc` (or `descending`) | `true` for descending |
| `limit`, `offset` | paging (default 20) |
| `fields` | comma-separated columns to return (`id` and `slug` always come) |
| `include_deleted` | `true` to include rows in the trash |
| `describe` | present: answer the type's description instead (see below) |

```json
{
  "type": "task",
  "items": [
    { "type": "task", "uri": "spacify:task:0b3c…", "id": "0b3c…", "label": "Send the invoice", "fields": { "slug": "send-the-invoice", "due_on": "2026-12-01", "…": "…" } }
  ],
  "has_more": false,
  "offset": 0
}
```

## Describe a type

```http
GET hm://tasks/task?describe
```

The type's fields (writable, required, enums, foreign keys, URI fields), its checks, what points at
it and its RLS policies — read it before writing a type you don't know.

## Read

```http
GET hm://ideas/idea/my-first-idea
GET hm://ideas/idea/my-first-idea?relations=false
```

The row (`type`, `uri`, `id`, `label`, `fields`) plus, unless `relations=false`, `references` (what
its foreign keys and URI fields point at), `referenced_by` (up to ten of each kind) and `tags`.

## Create

```http
POST hm://ideas/idea
{"title": "A record player for the kitchen", "status": "new"}
```

**201** with the new row. The user owns it; identity, owner, timestamps and secret-looking columns
can't be set. In a workspace the row lands in it.

## Change

```http
PATCH hm://ideas/idea/my-first-idea
{"status": "planned"}
```

Only the fields in the body change. Answers the row as it is now.

## Delete and restore

```http
DELETE hm://ideas/idea/my-first-idea
DELETE hm://ideas/idea/my-first-idea?permanent=true
POST   hm://ideas/idea/my-first-idea/restore
```

```json
{ "deleted": true, "soft": true, "type": "idea", "uri": "spacify:idea:5f1e…" }
```

Without `permanent`, a table with `soft_deleted_at` keeps the row in the trash.

## Entity URIs vs hm:// URIs

Rows still have their `spacify:<type>:<id>` URI (the `uri` in every answer). hm:// URIs are
addresses *through an app*; the same row is `hm://ideas/idea/<key>`. Event messages name entities by
their spacify: URI.
