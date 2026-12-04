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
import { createClient } from "npm:@supabase/supabase-js@2";
import registry from "../_shared/gondol-api/resolvers.json" with { type: "json" };
import { fillSecrets, outgoingHeaders, placeholderKeys, redactSecrets, urlProblem, type ResolverRegistryEntry } from "../_shared/resolverProxy.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-spacify-workspace",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Origin": "*",
};

const deno = (globalThis as typeof globalThis & {
  Deno: { env: { get: (name: string) => string | undefined }; serve: (handler: (request: Request) => Promise<Response>) => void };
}).Deno;

const resolvers = (registry as { resolvers?: Record<string, ResolverRegistryEntry> }).resolvers ?? {};

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const MAX_BODY = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const KEPT_HEADERS = ["content-type", "etag", "last-modified", "cache-control", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset", "link"];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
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

  let input: { resolverId?: unknown; url?: unknown; method?: unknown; headers?: unknown; body?: unknown };
  try {
    input = await request.json();
  } catch {
    return json({ error: "Not JSON" }, 400);
  }
  if (typeof input.resolverId !== "string" || typeof input.url !== "string") return json({ error: "resolverId and url are required" }, 422);
  const method = typeof input.method === "string" ? input.method.toUpperCase() : "GET";
  if (!METHODS.has(method)) return json({ error: `Method ${method} isn't allowed` }, 422);
  if (input.body !== undefined && input.body !== null && typeof input.body !== "string") return json({ error: "body must be a string" }, 422);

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
    const kept: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = response.headers.get(name);
      if (value) kept[name] = redactSecrets(value, secrets);
    }
    return json({ status: response.status, statusText: response.statusText, headers: kept, body: text });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json({ error: `The request failed: ${redactSecrets(message, secrets)}` }, 502);
  }
});
