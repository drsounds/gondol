// What the entity-resolver edge function checks and rewrites before it calls an external API for an
// entity resolver (gondol/resolvers, docs/guide/resolvers.md). Pure functions, shared with tests.

/** What the resolvers.json registry (written by gondol-api) says about one resolver. */
export interface ResolverRegistryEntry {
  /** HTTPS hosts its requests may go to; `*.example.com` matches subdomains only. */
  hosts: string[];
  /** The secret keys its manifest declares. */
  secrets: string[];
}

/** Whether `host` is one of `allowed` (exact, or a subdomain of a `*.` entry). */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((entry) => {
    const e = entry.toLowerCase();
    return e.startsWith("*.") ? h.endsWith(e.slice(1)) && h.length > e.length - 1 : h === e;
  });
}

/** The reason a URL may not be called for the resolver, or null when it may. */
export function urlProblem(url: string, entry: ResolverRegistryEntry): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Not a URL";
  }
  if (parsed.protocol !== "https:") return "Only https:// addresses can be called";
  if (parsed.username || parsed.password) return "Addresses with credentials can't be called";
  if (parsed.port && parsed.port !== "443") return "Only the default HTTPS port can be called";
  if (!hostAllowed(parsed.hostname, entry.hosts)) return `${parsed.hostname} isn't one of the resolver's hosts (${entry.hosts.join(", ")})`;
  return null;
}

const PLACEHOLDER = /\{\{\s*secret\.([A-Za-z0-9][\w.-]*)\s*\}\}/g;

/** The secret keys `text` names as `{{secret.<key>}}`. */
export function placeholderKeys(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
}

/**
 * Replaces `{{secret.<key>}}` with the secret's value. `encode` is applied to each value (URL
 * encoding inside a URL). Throws when a placeholder names a secret the user hasn't set.
 */
export function fillSecrets(text: string, secrets: Record<string, string>, encode: (value: string) => string = (v) => v): string {
  return text.replace(PLACEHOLDER, (_match, key: string) => {
    const value = secrets[key];
    if (value === undefined) throw new Error(`The secret "${key}" isn't set`);
    return encode(value);
  });
}

/** `text` with every secret value replaced by `[secret]`, so an API that echoes a key doesn't hand it back. */
export function redactSecrets(text: string, secrets: Record<string, string>): string {
  let out = text;
  for (const value of Object.values(secrets)) {
    if (value.length >= 4) out = out.split(value).join("[secret]");
  }
  return out;
}

/** Request headers a resolver may not set (the transport's, and the server's own). */
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "connection", "cookie", "transfer-encoding", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization"]);

/** The request headers to send: forbidden ones dropped, `{{secret.<key>}}` filled in. */
export function outgoingHeaders(headers: Record<string, unknown> | undefined, secrets: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value !== "string" || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || FORBIDDEN_HEADERS.has(name.toLowerCase())) continue;
    out[name] = fillSecrets(value, secrets);
  }
  return out;
}
