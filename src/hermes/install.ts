import { electronHermesBridge, type ElectronHermesRequest } from "../shell/desktopApp";
import { hermesViewPath } from "./hermes";
import { hermesFetch, installHermesFetch } from "./fetch";
import { isHermesUri } from "./uri";

/**
 * Wires Hermes (./hermes.ts) into the page and the shell it runs in, once (AppShell does it):
 *
 * - `fetch("hm://…")` works in the page (./fetch.ts), in a browser, Tauri and the Android app alike.
 * - In the Electron app, its hm:// protocol handler (spacify's electron/main.js) forwards requests
 *   from every trusted page (sp:// apps, the live app) here, so apps without gondol can fetch
 *   hm:// URIs, SUB included (a text/event-stream).
 * - Clicking an `<a href="hm://…">` opens the page it stands for (hermesViewPath()); the Android
 *   app opens hm:// links from other apps the same way (openHermesLink()).
 */
export function installHermes(options: { navigate: (path: string) => void }): () => void {
  if (typeof window === "undefined") return () => {};
  const undo: (() => void)[] = [installHermesFetch()];

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.("a[href]");
    const href = anchor?.getAttribute("href");
    if (!href || !isHermesUri(href)) return;
    event.preventDefault();
    openHermesLink(href, options.navigate);
  };
  document.addEventListener("click", onClick, true);
  undo.push(() => document.removeEventListener("click", onClick, true));

  const bridge = electronHermesBridge();
  if (bridge) undo.push(serveElectron(bridge));

  return () => undo.forEach((fn) => fn());
}

/** Opens the page an hm:// link stands for; false when it stands for none here (a function, an app that is off). */
export function openHermesLink(uri: string, navigate: (path: string) => void): boolean {
  const path = hermesViewPath(uri);
  if (path) navigate(path);
  return !!path;
}

function serveElectron(bridge: NonNullable<ReturnType<typeof electronHermesBridge>>): () => void {
  const running = new Map<number, AbortController>();

  const answer = async (request: ElectronHermesRequest) => {
    const controller = new AbortController();
    running.set(request.id, controller);
    try {
      const response = await hermesFetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body ?? undefined,
        signal: controller.signal,
      });
      bridge.respond(request.id, { status: response.status, headers: Object.fromEntries(response.headers.entries()) });
      if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        controller.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}));
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bridge.chunk(request.id, decoder.decode(value, { stream: true }));
        }
      }
      bridge.end(request.id);
    } catch {
      bridge.end(request.id, controller.signal.aborted ? "Hermes request cancelled" : "Hermes request failed");
    } finally {
      running.delete(request.id);
    }
  };

  const stopRequests = bridge.onRequest((request) => void answer(request));
  const stopCancels = bridge.onCancel((id) => running.get(id)?.abort());
  bridge.ready();
  return () => {
    stopRequests();
    stopCancels();
    running.forEach((controller) => controller.abort());
    running.clear();
  };
}
