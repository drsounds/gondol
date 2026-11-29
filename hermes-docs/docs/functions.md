---
sidebar_position: 6
title: Functions
---

# Functions

`hm://<app>/<function>` runs one of the app's server functions — the `functions` in its
`manifest.json` — through the app router, exactly like gondol's `callAppFunction()`:

```json title="manifest.json"
{
  "functions": {
    "list_ideas": { "description": "The user's ideas …", "rpc": "api_list_ideas", "readOnly": true },
    "create_idea": { "description": "Creates an idea", "rpc": "api_create_idea" }
  }
}
```

```http
GET  hm://ideas/list_ideas?status=planned&query=kitchen
POST hm://ideas/create-idea
{"title": "Hum a tune"}
```

- **GET** takes the input from the query string; values become numbers, booleans or JSON where they
  look like it (`limit=5` → `5`, `done=false` → `false`, `tags=["a"]` → a list).
- **POST** merges the JSON body over the query.
- The answer is the function's own answer, with status 200.

Whatever answers the function — a Postgres function (`rpc`, called with `p_<field>` arguments), an
edge function (`function`), or a remote app's backend (`server`) — the router checks the caller,
the scopes and the input schema, as for any other caller. A remote app served by a developer's
`gondol-apps dev` runtime is called on that runtime directly.

Router errors keep their status (404 for an unknown function, 422 for invalid input, …); see
[Errors](./errors.md).

:::note
Only declared functions are reachable. An app's edge functions that its manifest doesn't list under
`functions` are not, so a site's app settings and the router's checks always apply.
:::
