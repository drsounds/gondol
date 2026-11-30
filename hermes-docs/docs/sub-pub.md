---
sidebar_position: 7
title: SUB and PUB
---

# SUB and PUB

**SUB** listens to a URI; **PUB** sends a message to everyone listening to it. The server pushes
entity changes to subscribers as **NOTIFY** messages. Every URI under an app can be a topic — entities, functions and free paths like
`hm://chat/rooms/kitchen`.

```js
import { hermes } from "gondol/hermes";

const stop = await hermes.sub("hm://ideas/idea/my-first-idea", (message) => {
  console.log(message.source, message.body);
});
await hermes.pub("hm://ideas/idea/my-first-idea", { typing: true });
stop();
```

## Messages

```ts
type HermesMessage = {
  uri: string;            // the URI you subscribed to (entity events) or that was PUBlished to
  method: "PUB" | "NOTIFY";
  source: "publish" | "entity";
  headers: Record<string, string>;
  body: unknown;          // the PUB's body, or a HermesEntityEvent
  receivedAt: string;     // ISO time
};
```

## PUB

A PUB reaches:

1. listeners **in the same page** at once, and
2. the user's **other sessions** (tabs, devices, the desktop and Android apps) over a private
   Supabase Realtime broadcast channel named `hm:<user id>:<topic>`.

PUBs are per user: only the user's own sessions can join their topics. The topic is the app, then
the resolved path, with a row named by its **id** — so a SUB on `hm://ideas/idea/my-first-idea` and a
PUB to `hm://ideas/idea/5f1e…` (the same row by uuid) meet.

A PUB answers **202** once sent. Without Realtime (not reachable, or not set up on the server) PUBs
still reach listeners in the same page.

## Entity events

A SUB on an **app**, an **entity type** or a **row** also hears changes to the rows it names:

| SUB on | Hears changes to |
| --- | --- |
| `hm://ideas` | every row of every entity type of the app the site shows |
| `hm://ideas/idea` | every idea |
| `hm://ideas/idea/<key>` | that idea |

They come from the audit trail: the `log_event()` trigger writes one `event_log` row per insert,
link, changed field and delete, and Hermes listens to the user's inserts there over Realtime
(`postgres_changes`, so `event_log`'s RLS applies). Each one arrives over the existing subscription
as a `method: "NOTIFY"`, `source: "entity"` message. NOTIFY is server-originated, not a client
request; sending it as a request returns 405. The body is a JSON delta, not Protobuf or a revision:

```ts
type HermesEntityEvent = {
  event: "created" | "updated" | "deleted" | "linked" | "unlinked";
  entity: string;         // spacify:<type>:<uuid>
  type: string;
  attribute: string | null; // the changed column (updated, linked, unlinked)
  value: unknown;         // new value (created: the whole row)
  oldValue: unknown;
  objectUri: string | null; // what was linked or unlinked
  actorUri: string | null;  // who made the change (a user, an AI conversation, an agent)
  occurredAt: string;
};
```

An update of three fields is three events. Events are the user's own writes (the audit trail is
per owner): another workspace member's change to a shared row isn't delivered.

## Through fetch: a stream

```js
const response = await fetch("hm://ideas/idea", { method: "SUB" });
const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  console.log(value); // "event: message\ndata: {…HermesMessage…}\n\n"
}
```

The answer is `text/event-stream`: first a `: subscribed to <uri>` comment, then one
`event: message` per message, with `method` distinguishing `PUB` from `NOTIFY`. It runs until the body is cancelled or the request's `signal`
aborts. Errors before listening (401, 404) are ordinary JSON answers.

```js
const controller = new AbortController();
fetch("hm://ideas", { method: "SUB", signal: controller.signal });
controller.abort(); // stops listening
```
