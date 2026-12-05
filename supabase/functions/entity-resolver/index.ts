// The resolvers app's server side (gondol/builtin/resolvers, docs/guide/resolvers.md): entity
// resolvers run in the browser, and every HTTP request they make comes here, so their API keys
// never reach the browser.
//
// POST body: { resolverId, url, method?, headers?, body? }
//   → { status, statusText, headers: { content-type, … }, body } (the upstream's answer, any status)
//
// It reads the `entity_resolvers` row as the signed-in user (RLS: only their own), looks its kind
// (`<app>.<resolver>`) up in resolvers.json (written by gondol-api from the apps' manifests), only
// calls HTTPS addresses on the hosts that manifest declares (redirects too), fills in
// `{{secret.<key>}}` in the URL, header values and body with the row's secrets (read with the
// service role from `entity_resolver_secrets`) and redacts them from the answer.
//
// With `file: { url | storage: { bucket, path }, name, mimeType }` it is a transfer (upstream sync):
// the function reads the file itself (../_shared/resolverFiles.ts) and sends it to `url` with PUT,
// POST or PATCH, as the body or, with `multipart: { field?, fields? }`, as multipart/form-data. The
// answer also says `transferred: { bytes, sha256 }`. Redirects aren't followed.
import { createClient } from "npm:@supabase/supabase-js@2";
import registry from "../_shared/gondol-api/resolvers.json" with { type: "json" };
import { fillSecrets, outgoingHeaders, placeholderKeys, redactSecrets, urlProblem, type ResolverRegistryEntry } from "../_shared/resolverProxy.ts";
import { openFile, type FileSource } from "../_shared/resolverFiles.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-spacify-workspace",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
};

const deno = (globalThis as typeof globalThis & {
  Deno: {
    env: { get: (name: string) => string | undefined };
    serve: (handler: (request: Request) => Promise<Response>) => void;
    resolveDns: (host: string, type: "A" | "AAAA") => Promise<string[]>;
  };
}).Deno;

const resolvers = (registry as { resolvers?: Record<string, ResolverRegistryEntry> }).resolvers ?? {};

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const MAX_BODY = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const KEPT_HEADERS = ["content-type", "etag", "last-modified", "cache-control", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset", "link", "location"];
const TRANSFER_METHODS = new Set(["PUT", "POST", "PATCH"]);
/** Files up to this size are held in memory, which gives them a checksum; larger ones are streamed. */
const BUFFERED_TRANSFER = 32 * 1024 * 1024;
const TRANSFER_TIMEOUT = 5 * 60_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const resolveHost = async (host: string) =>
  (await Promise.all((["A", "AAAA"] as const).map((type) => deno.resolveDns(host, type).catch(() => [] as string[])))).flat();

interface TransferInput {
  file: FileSource & { name?: unknown; mimeType?: unknown };
  multipart?: { field?: string; fields?: Record<string, string> };
}

/** Reads at most `max` bytes of a stream. */
async function readBytes(stream: ReadableStream<Uint8Array>, max: number, tooLarge: string): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error(tooLarge);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return all;
}

/** The body (and what it adds to the headers) a transfer sends: the file, read from where it is. */
async function transferBody(input: TransferInput, headers: Record<string, string>, secrets: Record<string, string>, supabaseUrl: string) {
  const maxBytes = Number(deno.env.get("RESOLVER_MAX_TRANSFER_BYTES")) || 100 * 1024 * 1024;
  const tooLarge = `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`;
  const allowedHosts = (deno.env.get("RESOLVER_FILE_HOSTS") ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const source = await openFile(input.file, {
    supabaseUrl,
    resolve: resolveHost,
    allowedHosts,
    headers: { "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(TRANSFER_TIMEOUT),
  });
  if (!source.ok || !source.body) {
    await source.body?.cancel();
    throw new Error(`The file couldn't be read (${source.status})`);
  }
  const length = Number(source.headers.get("content-length")) || null;
  if (length && length > maxBytes) {
    await source.body.cancel();
    throw new Error(tooLarge);
  }
  const mimeType = (typeof input.file.mimeType === "string" && input.file.mimeType) || source.headers.get("content-type") || "application/octet-stream";
  const named = (name: string) => Object.keys(headers).find((h) => h.toLowerCase() === name);
  if (!input.multipart && length && length > BUFFERED_TRANSFER) {
    if (!named("content-type")) headers["Content-Type"] = mimeType;
    headers["Content-Length"] = String(length);
    return { body: source.body as BodyInit, transferred: { bytes: length, sha256: null as string | null } };
  }
  const bytes = await readBytes(source.body, maxBytes, tooLarge);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const transferred = { bytes: bytes.byteLength, sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("") as string | null };
  if (!input.multipart) {
    if (!named("content-type")) headers["Content-Type"] = mimeType;
    return { body: bytes as BodyInit, transferred };
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(input.multipart.fields ?? {})) {
    if (typeof value === "string") form.append(key, fillSecrets(value, secrets));
  }
  const name = typeof input.file.name === "string" && input.file.name ? input.file.name : "file";
  form.append(input.multipart.field || "file", new Blob([bytes], { type: mimeType }), name);
  // fetch() writes the boundary into its own Content-Type.
  const contentType = named("content-type");
  if (contentType) delete headers[contentType];
  return { body: form as BodyInit, transferred };
}

/** Reads at most MAX_BODY bytes of a response as text. */
async function readLimited(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new Error("The answer is larger than 5 MB");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

function keptHeaders(response: Response, secrets: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const value = response.headers.get(name);
    if (value) kept[name] = redactSecrets(value, secrets);
  }
  return kept;
}

deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  const supabaseUrl = deno.env.get("SUPABASE_URL");
  const anon = deno.env.get("SUPABASE_ANON_KEY");
  const serviceRole = deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anon || !serviceRole) return json({ error: "The entity-resolver function isn't configured (SUPABASE_SERVICE_ROLE_KEY)" }, 500);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const asUser = createClient(supabaseUrl, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  const { data: user } = await asUser.auth.getUser(token);
  if (!user?.user) return json({ error: "Sign in first" }, 401);

  let input: { resolverId?: unknown; url?: unknown; method?: unknown; headers?: unknown; body?: unknown; file?: unknown; multipart?: unknown };
  try {
    input = await request.json();
  } catch {
    return json({ error: "Not JSON" }, 400);
  }
  if (typeof input.resolverId !== "string" || typeof input.url !== "string") return json({ error: "resolverId and url are required" }, 422);
  const method = typeof input.method === "string" ? input.method.toUpperCase() : "GET";
  if (!METHODS.has(method)) return json({ error: `Method ${method} isn't allowed` }, 422);
  if (input.body !== undefined && input.body !== null && typeof input.body !== "string") return json({ error: "body must be a string" }, 422);
  const transfer = input.file && typeof input.file === "object" ? ({ file: input.file, multipart: input.multipart ?? undefined } as TransferInput) : null;
  if (transfer && !TRANSFER_METHODS.has(method)) return json({ error: "A file is sent with PUT, POST or PATCH" }, 422);

  // The row, as the user sees it: only their own.
  const { data: row, error: rowError } = await asUser
    .from("entity_resolvers")
    .select("id, user_id, app_id, resolver, enabled")
    .eq("id", input.resolverId)
    .maybeSingle();
  if (rowError) return json({ error: rowError.message }, 500);
  if (!row || row.user_id !== user.user.id) return json({ error: "No such resolver" }, 404);
  if (!row.enabled) return json({ error: "The resolver is turned off" }, 409);
  const entry = resolvers[`${row.app_id}.${row.resolver}`];
  if (!entry) return json({ error: `No app on this server declares the resolver ${row.app_id}.${row.resolver}` }, 404);

  const firstProblem = urlProblem(input.url, entry);
  if (firstProblem) return json({ error: firstProblem }, 403);

  // Only the secrets the request names are read.
  const named = new Set([
    ...placeholderKeys(input.url),
    ...Object.values((input.headers as Record<string, unknown>) ?? {}).flatMap((v) => (typeof v === "string" ? placeholderKeys(v) : [])),
    ...(typeof input.body === "string" ? placeholderKeys(input.body) : []),
    ...Object.values(transfer?.multipart?.fields ?? {}).flatMap((v) => (typeof v === "string" ? placeholderKeys(v) : [])),
  ]);
  for (const key of named) if (!entry.secrets.includes(key)) return json({ error: `The resolver declares no secret "${key}"` }, 422);
  const secrets: Record<string, string> = {};
  if (named.size) {
    const admin = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });
    const { data, error } = await admin
      .from("entity_resolver_secrets")
      .select("key, value")
      .eq("resolver_id", row.id)
      .eq("user_id", user.user.id)
      .in("key", [...named]);
    if (error) return json({ error: error.message }, 500);
    for (const secret of data ?? []) secrets[secret.key as string] = secret.value as string;
  }

  let url: string;
  let headers: Record<string, string>;
  let body: string | undefined;
  try {
    url = fillSecrets(input.url, secrets, encodeURIComponent);
    headers = outgoingHeaders(input.headers as Record<string, unknown> | undefined, secrets);
    body = typeof input.body === "string" ? fillSecrets(input.body, secrets) : undefined;
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 422);
  }
  if (!Object.keys(headers).some((h) => h.toLowerCase() === "user-agent")) headers["User-Agent"] = "gondol-entity-resolver/1.0";

  if (transfer) {
    try {
      const { body: file, transferred } = await transferBody(transfer, headers, secrets, supabaseUrl);
      // A stream can't be sent twice, and a file must not follow where nobody checked: no redirects.
      const response = await fetch(url, { method, headers, body: file, redirect: "manual", signal: AbortSignal.timeout(TRANSFER_TIMEOUT) });
      const text = redactSecrets(await readLimited(response), secrets);
      return json({ status: response.status, statusText: response.statusText, headers: keptHeaders(response, secrets), body: text, transferred });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return json({ error: `The transfer failed: ${redactSecrets(message, secrets)}` }, 502);
    }
  }

  try {
    let response: Response | null = null;
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(current, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) break;
      // Redirects stay on the resolver's hosts, so secrets in headers never go elsewhere.
      const next = new URL(location, current).toString();
      const problem = urlProblem(next, entry);
      if (problem) return json({ error: `Redirected away: ${problem}` }, 502);
      await response.body?.cancel();
      current = next;
      if (hop === MAX_REDIRECTS) return json({ error: "Too many redirects" }, 502);
    }
    if (!response) return json({ error: "No answer" }, 502);
    const text = method === "HEAD" ? "" : redactSecrets(await readLimited(response), secrets);
    return json({ status: response.status, statusText: response.statusText, headers: keptHeaders(response, secrets), body: text });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json({ error: `The request failed: ${redactSecrets(message, secrets)}` }, 502);
  }
});
