---
sidebar_position: 2
title: Electron
---

# Electron

The Electron app (Spacify's `electron/`) answers `hm://` as a real protocol, so every page it trusts
can use it — including `sp://<slug>/` HTML apps that don't include gondol at all.

```text
sp://my-app/            fetch("hm://ideas/idea")
   │
   ▼
main process            protocol.handle("hm") checks the origin
   │  IPC: spacify:hm-request
   ▼
main window's page      installHermes() → hermesFetch(), as the signed-in user
   │  IPC: status + headers, text chunks, end
   ▼
main process            streams them into the Response
   │
   ▼
sp://my-app/            gets a normal Response (SUB: text/event-stream)
```

## The main process

```js title="electron/main.js"
protocol.registerSchemesAsPrivileged([
  { scheme: "sp", privileges: { /* … */ } },
  { scheme: "hm", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

app.whenReady().then(() => {
  protocol.handle("hm", serveHermes);
});
```

`serveHermes(request)`:

1. **Checks the origin.** Only `sp://` apps, the live app (`https://app.spacify.se`) and, in
   development, the Vite dev server may use hm:// — anything else (a YouTube iframe, a link preview)
   gets **403**. The origin comes from the `Origin` header, else the referrer.
2. **Answers CORS preflights** (`OPTIONS`) itself, allowing `GET, POST, PUT, PATCH, DELETE, SUB, PUB`.
3. **Waits for the page** to say it answers hm:// (up to 20 s after a load), else **503**.
4. **Forwards** `{id, url, method, headers, body}` to the main window over IPC and returns a
   `Response` whose body streams the chunks the page sends back. Cancelling the body (ending a SUB)
   tells the page to stop. A reload fails open requests with 502.

## The preload bridge

```js title="electron/preload.cjs"
contextBridge.exposeInMainWorld("spacifyDesktop", {
  // …
  hermes: {
    onRequest: (listener) => /* spacify:hm-request */,
    onCancel: (listener) => /* spacify:hm-cancel */,
    respond: (id, head) => ipcRenderer.send("spacify:hm-response", id, head),
    chunk: (id, text) => ipcRenderer.send("spacify:hm-chunk", id, text),
    end: (id, error) => ipcRenderer.send("spacify:hm-end", id, error),
    ready: () => ipcRenderer.send("spacify:hm-ready"),
  },
});
```

Gondol types it as `ElectronHermesBridge` (`gondol/shell/desktopApp.ts`, read with
`electronHermesBridge()`). The main process only accepts these messages from the main window's top
frame on a trusted origin, like its other IPC.

## The page

`installHermes()` sees the bridge, answers each request with `hermesFetch()` (so SUB streams its
server-sent events through), and calls `ready()`. Nothing else to do: `AppShell` installs it.

## Using it from an sp:// app

```html
<script>
  const ideas = await fetch("hm://ideas/idea?limit=5").then((r) => r.json());

  const events = await fetch("hm://ideas/idea", { method: "SUB" });
  // read events.body as text/event-stream
</script>
```

The page answering is the main window, signed in as its user, so the sp:// app acts as that user.
