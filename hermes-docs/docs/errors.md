---
sidebar_position: 8
title: Errors
---

# Errors

Errors are answers, not exceptions: a status and a problem body.

```json
{ "title": "Not Found", "status": 404, "detail": "No idea \"nope\" that you can see" }
```

| Status | When |
| --- | --- |
| 400 | not an hm:// URI; `SUB` through `hermesRequest()` (use `subscribeHermes()` or fetch) |
| 401 | not signed in |
| 403 | the database refused (`42501`), e.g. deleting someone else's row |
| 404 | unknown app, type, row or function; an app the site or user turned off; a type the site hides (`P0002`) |
| 405 | a method the target doesn't take; a method Hermes doesn't have |
| 409 | a unique value is taken (`23505`, e.g. a slug) |
| 422 | invalid input: a body that isn't an object, a value of the wrong type (`22023`, `22P02`, other `23…`) |
| 500 | anything else |
| 502 / 503 | the Electron handler: the page gave no answer, or isn't ready |

404s never say *why* something isn't there: an app the site leaves out looks exactly like one that
doesn't exist.
Server failures return a generic detail instead of internal exception or database messages.

## In the JavaScript API

`hermesRequest()` and `fetch` return the status. The shortcuts (`hermes.get`, `post`, `put`, `patch`,
`delete`) and `subscribeHermes()` / `publishHermes()` throw a `HermesError`:

```ts
import { hermes, HermesError } from "gondol/hermes";

try {
  await hermes.get("hm://ideas/idea/nope");
} catch (error) {
  if (error instanceof HermesError && error.status === 404) {
    // …
  }
}
```

An aborted `signal` rejects with the abort error, as `fetch` does.
