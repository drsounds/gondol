// The resolvers app's delivery endpoints (gondol/builtin/resolvers, docs/guide/resolvers.md,
// "Delivering upstream"): where external sources fetch what a user published to them. Callers have
// no account, so it takes no Supabase token (verify_jwt = false).
//
//   GET /entity-delivery/<token>              the latest delivery: its data, ids and files (JSON), or
//                                             as schema.org JSON-LD with `Accept: application/ld+json`
//                                             (or `?format=jsonld`)
//   GET /entity-delivery/<token>/files/<key>  one of its files (HEAD and Range too)
//
// The token names the endpoint. A protected endpoint also takes its access key, as
// `Authorization: Bearer <key>` or as the password of basic authentication. What may be served is
// decided by the database (resolve_delivery_endpoint(), the host's, for the service role only);
// files are read here and passed on, so their own addresses aren't handed out.
import { createClient } from "npm:@supabase/supabase-js@2";
import { openFile } from "../_shared/resolverFiles.ts";
import { servedLinkedData, wantsLinkedData } from "../_shared/deliveryLinkedData.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "accept, authorization, range",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "content-length, content-range, accept-ranges, content-disposition",
};

const deno = (globalThis as typeof globalThis & {
  Deno: {
    env: { get: (name: string) => string | undefined };
    serve: (handler: (request: Request) => Promise<Response>) => void;
    resolveDns: (host: string, type: "A" | "AAAA") => Promise<string[]>;
  };
}).Deno;

const resolveHost = async (host: string) =>
  (await Promise.all((["A", "AAAA"] as const).map((type) => deno.resolveDns(host, type).catch(() => [] as string[])))).flat();

interface ServedFile {
  key: string;
  role: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  sha256?: string;
  entityUri?: string;
  url?: string;
  storage?: { bucket: string; path: string };
}

interface Resolved {
  status: 200 | 401 | 404;
  delivery?: {
    entity_type: string;
    title: string | null;
    revision: number;
    delivered_at: string;
    data: Record<string, unknown>;
    files: ServedFile[];
    external_ids: unknown[];
    external_uris: unknown[];
    /** The delivery as JSON-LD, files by reference; absent for deliveries made before it was kept. */
    linked_data?: unknown;
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
}

/** The access key the caller sends, or null. */
function accessKey(request: Request): string | null {
  const header = request.headers.get("Authorization") ?? "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (bearer) return bearer;
  const basic = /^Basic\s+(\S+)$/i.exec(header)?.[1];
  if (!basic) return null;
  try {
    const decoded = atob(basic);
    return decoded.slice(decoded.indexOf(":") + 1) || null;
  } catch {
    return null;
  }
}

deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Use GET" }, 405);
  const supabaseUrl = deno.env.get("SUPABASE_URL");
  const serviceRole = deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRole) return json({ error: "The entity-delivery function isn't configured (SUPABASE_SERVICE_ROLE_KEY)" }, 500);

  const parts = new URL(request.url).pathname.split("/").filter(Boolean);
  const at = parts.lastIndexOf("entity-delivery");
  const [token, files, key, ...rest] = parts.slice(at + 1);
  if (!token || !/^[0-9a-f]{64}$/.test(token) || (files !== undefined && (files !== "files" || !key)) || rest.length) return json({ error: "Not found" }, 404);

  const admin = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });
  // Only a file's first request counts as a fetch of the delivery.
  const { data, error } = await admin.rpc("resolve_delivery_endpoint", { p_token: token, p_key: accessKey(request), p_count: !files });
  if (error) {
    console.error("[entity-delivery]", error.message);
    return json({ error: "Something went wrong" }, 500);
  }
  const resolved = data as Resolved;
  if (resolved.status === 401) return json({ error: "An access key is needed" }, 401, { "WWW-Authenticate": 'Basic realm="delivery", Bearer' });
  const delivery = resolved.delivery;
  if (resolved.status !== 200 || !delivery) return json({ error: "Not found" }, 404);

  const publicUrl = deno.env.get("SUPABASE_PUBLIC_URL")?.replace(/\/+$/, "");
  // Without the public address, links are relative to the endpoint's.
  const base = publicUrl ? `${publicUrl}/functions/v1/entity-delivery/${token}` : token;
  if (!files && wantsLinkedData(new URL(request.url), request.headers.get("Accept"))) {
    if (!delivery.linked_data) return json({ error: "This delivery has no JSON-LD; deliver it again" }, 406, { Vary: "Accept" });
    const served = new Map(delivery.files.map((f) => [f.key, { url: `${base}/files/${encodeURIComponent(f.key)}`, sha256: f.sha256 }]));
    return json(servedLinkedData(delivery.linked_data, served), 200, { "Content-Type": "application/ld+json", Vary: "Accept" });
  }
  if (!files) {
    return json({
      type: delivery.entity_type,
      title: delivery.title,
      revision: delivery.revision,
      deliveredAt: delivery.delivered_at,
      data: delivery.data,
      externalIds: delivery.external_ids,
      externalUris: delivery.external_uris,
      files: delivery.files.map(({ key, role, name, mimeType, sizeBytes, sha256, entityUri }) => ({
        key,
        role,
        name,
        mimeType,
        sizeBytes,
        sha256,
        entityUri,
        url: `${base}/files/${encodeURIComponent(key)}`,
      })),
    }, 200, { Vary: "Accept" });
  }

  // File keys are plain (letters, digits, `_.-`), so the path's segment is the key.
  const file = delivery.files.find((f) => f.key === key);
  if (!file) return json({ error: "Not found" }, 404);
  const headers: Record<string, string> = { "Accept-Encoding": "identity" };
  const range = request.headers.get("Range");
  if (range) headers["Range"] = range;
  const allowedHosts = (deno.env.get("RESOLVER_FILE_HOSTS") ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  try {
    const source = await openFile(file, { supabaseUrl, resolve: resolveHost, allowedHosts, headers, method: request.method === "HEAD" ? "HEAD" : "GET" });
    if (!source.ok) {
      await source.body?.cancel();
      return json({ error: "The file couldn't be read" }, source.status === 416 ? 416 : 502);
    }
    const mimeType = file.mimeType && /^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType) ? file.mimeType : (source.headers.get("content-type") ?? "application/octet-stream");
    const out: Record<string, string> = {
      ...corsHeaders,
      "Content-Type": mimeType,
      // The files are users' own: never let a browser run one on this origin.
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, no-store",
    };
    for (const name of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
      const value = source.headers.get(name);
      if (value) out[name] = value;
    }
    return new Response(source.body, { status: source.status, headers: out });
  } catch (failure) {
    console.error("[entity-delivery]", failure instanceof Error ? failure.message : failure);
    return json({ error: "The file couldn't be read" }, 502);
  }
});
