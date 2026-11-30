---
sidebar_position: 4
title: Methods
---

# Methods

| Method | On | Does | Success |
| --- | --- | --- | --- |
| <span class="hm-method">GET</span> | `hm://<app>` | describe the app | 200 |
| <span class="hm-method">GET</span> | `hm://<app>/<entity>` | list rows (`?describe`: the type's fields) | 200 |
| <span class="hm-method">POST</span> | `hm://<app>/<entity>` | create a row | 201 |
| <span class="hm-method">GET</span> | `hm://<app>/<entity>/<key>` | read a row with its relations | 200 |
| <span class="hm-method">PUT</span> / <span class="hm-method">PATCH</span> | `hm://<app>/<entity>/<key>` | change fields | 200 |
| <span class="hm-method">DELETE</span> | `hm://<app>/<entity>/<key>` | to the trash (`?permanent=true` for good) | 200 |
| <span class="hm-method">POST</span> | `hm://<app>/<entity>/<key>/restore` | back from the trash | 200 |
| <span class="hm-method">GET</span> / <span class="hm-method">POST</span> | `hm://<app>/<function>` | run the function | 200 |
| <span class="hm-method">SUB</span> | anything under an app | listen | 200 (a stream) |
| <span class="hm-method">PUB</span> | anything under an app | send to listeners | 202 |
| <span class="hm-method">NOTIFY</span> | a subscribed app, type or row | server push for an entity change | no client request |

Any other combination answers **405** with the methods that are allowed in the detail, e.g.
`DELETE isn't allowed on a list of entities (GET, POST, SUB, PUB)`.
`NOTIFY` is sent by the server on a SUB stream; a client request using it answers 405.

`PUT` and `PATCH` are the same: both change only the fields in the body. Hermes has no `HEAD`,
`OPTIONS` (the Electron handler answers CORS preflights itself) or `TRACE`.

## Bodies

Requests and answers are JSON. A string body is parsed as JSON when it is some; `fetch` bodies may
also be `URLSearchParams`, `FormData` (its text fields), a `Blob` or bytes, read as text. Bodies for
create, update and function calls must be JSON **objects** — anything else is a **422**.

## Answers

`hermesRequest()` and `fetch` answer like a server: a status, `content-type: application/json` and
the body. Errors are [problem bodies](./errors.md). `SUB` through `fetch` answers
`text/event-stream`; see [SUB and PUB](./sub-pub.md).
