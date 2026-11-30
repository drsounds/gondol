import { hermesRequest, subscribeHermes, HermesError, type HermesRequest } from "./hermes";
import { isHermesUri, sseEvent } from "./uri";

/**
 * Hermes through the Fetch API: `hermesFetch("hm://ideas/idea", { method: "POST", body })`
 * answers with a real Response (JSON), and SUB with a stream of server-sent events
 * (`event: message`, one per HermesMessage) that runs until the body is cancelled or the signal
 * aborts. installHermesFetch() makes the page's own `fetch` take hm:// URLs; the Electron shell's
 * hm:// protocol handler forwards other pages' requests here too (./install.ts).
 */

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

async function bodyOf(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  const body = init?.body ?? (typeof Request !== "undefined" && input instanceof Request && !init ? await input.text() : undefined);
  if (body == null) return undefined;
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return Object.fromEntries(body);
  if (typeof Blob !== "undefined" && body instanceof Blob) return await body.text();
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body as ArrayBuffer);
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    return Object.fromEntries([...body.entries()].filter(([, value]) => typeof value === "string"));
  }
  throw new HermesError("hm:// takes JSON or text bodies", 422);
}

function headersOf(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  const headers = new Headers(init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined));
  return Object.fromEntries(headers.entries());
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 || body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A SUB as a stream of server-sent events; errors before listening are plain problem responses. */
async function subscribeStream(uri: string, signal?: AbortSignal | null): Promise<Response> {
  const encoder = new TextEncoder();
  let push: ((chunk: string) => void) | null = null;
  const queued: string[] = [];
  let stop: (() => void) | null = null;
  try {
    stop = await subscribeHermes(uri, (message) => {
      const chunk = sseEvent(message);
      if (push) push(chunk);
      else queued.push(chunk);
    });
  } catch (error) {
    const status = error instanceof HermesError ? error.status : 500;
    const detail = error instanceof HermesError && status < 500 ? error.message : "Internal server error";
    return json(status, { title: "Error", status, detail });
  }
  const end = () => {
    stop?.();
    stop = null;
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (chunk) => controller.enqueue(encoder.encode(chunk));
      push(`: subscribed to ${uri}\n\n`);
      queued.splice(0).forEach(push);
      signal?.addEventListener("abort", () => {
        end();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
    },
    cancel: end,
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}

/** fetch() for hm:// URIs. */
export async function hermesFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const uri = urlOf(input);
  const method = (init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
  const signal = init?.signal ?? (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined);
  if (method === "SUB") return subscribeStream(uri, signal);
  let body: unknown;
  try {
    body = await bodyOf(input, init);
  } catch (error) {
    const status = error instanceof HermesError ? error.status : 400;
    const detail = error instanceof HermesError && status < 500 ? error.message : "Could not read request body";
    return json(status, { title: "Error", status, detail });
  }
  const request: HermesRequest = { uri, method, headers: headersOf(input, init), body, signal: signal ?? undefined };
  const response = await hermesRequest(request);
  return json(response.status, response.body, response.headers);
}

let installed: typeof fetch | null = null;

/** Lets the page's `fetch` take hm:// URLs (every other URL goes on as before). Returns the undo. */
export function installHermesFetch(): () => void {
  if (typeof window === "undefined" || installed) return () => {};
  const original = window.fetch.bind(window);
  installed = original;
  const patched: typeof fetch = (input, init) => (isHermesUri(urlOf(input)) ? hermesFetch(input, init) : original(input, init));
  window.fetch = patched;
  return () => {
    if (window.fetch === patched && installed) window.fetch = installed;
    installed = null;
  };
}
