---
sidebar_position: 2
title: Quick start
---

# Quick start

Everything here runs in a signed-in gondol app (Spacify, for example) — paste it into the developer
console, or call it from an app's code. Gondol's `AppShell` installs Hermes on start, so there is
nothing to set up.

## 1. See what an app offers

```js
await fetch("hm://ideas").then((r) => r.json());
```

```json
{
  "id": "ideas",
  "name": "Ideas",
  "uri": "hm://ideas",
  "entityTypes": [{ "type": "idea", "slug": "idea", "plural": "ideas", "uri": "hm://ideas/idea" }],
  "functions": [
    { "name": "list_ideas", "title": "List ideas", "readOnly": true, "destructive": false, "uri": "hm://ideas/list_ideas", "description": "…" }
  ]
}
```

## 2. Create, read, change, delete

```js
const created = await fetch("hm://ideas/idea", {
  method: "POST",
  body: JSON.stringify({ title: "A record player for the kitchen" }),
}).then((r) => r.json()); // 201

const key = created.fields.slug; // or created.id

await fetch(`hm://ideas/idea/${key}`).then((r) => r.json());
await fetch(`hm://ideas/idea/${key}`, { method: "PATCH", body: JSON.stringify({ status: "planned" }) });
await fetch(`hm://ideas/idea/${key}`, { method: "DELETE" }); // to the trash
await fetch(`hm://ideas/idea/${key}/restore`, { method: "POST" }); // and back
```

## 3. Listen

```js
import { hermes } from "gondol/hermes";

const stop = await hermes.sub("hm://ideas/idea", (message) => {
  if (message.source === "entity") console.log(message.body.event, message.body.entity, message.body.attribute);
  else console.log("PUB", message.body);
});

await hermes.pub("hm://ideas/idea", { hello: "every listener on all my devices" });
stop();
```

## 4. Run a function

```js
await fetch("hm://ideas/list_ideas?status=planned").then((r) => r.json());
await fetch("hm://ideas/create-idea", { method: "POST", body: JSON.stringify({ title: "Hum a tune" }) });
```

Function names work in snake case or kebab case.
