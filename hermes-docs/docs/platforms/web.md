---
sidebar_position: 1
title: Browser
---

# Browser

In a browser there is no way to register a new URL scheme for `fetch`, so gondol patches the page's
own `fetch` (`installHermesFetch()`, done by `AppShell` through `installHermes()`):

```js
await fetch("hm://ideas/idea"); // answered in the page by hermesFetch()
await fetch("https://example.com/"); // untouched
```

This covers the page itself and any code in it (built-in, remote and App Studio apps). It doesn't
cover other documents: iframes, `<img src="hm://…">`, `EventSource`, service workers.

Links work too: a click on `<a href="hm://ideas/idea/my-first-idea">` opens the idea's page in the
app instead of asking the browser to open an unknown scheme.

The same applies in **Tauri** (the desktop app's other shell): the patched `fetch` and links work,
there is no native `hm` scheme handler.
