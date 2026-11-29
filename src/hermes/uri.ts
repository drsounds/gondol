/**
 * hm:// URIs, gondol's take on Spotify's Hermes addresses (./hermes.ts):
 *
 *   hm://<app>                         the app: its entity types and functions
 *   hm://<app>/<entity>[/<key>]        an entity type of the app, or one row of it (slug, identifier or id)
 *   hm://<app>/<function>              one of the app's server functions (manifest `functions`)
 *
 * `<app>` is the app's id (or slug); `<entity>` its entity type, the type's public slug
 * (calendar-event) or plural (books). The query string carries options (list filters, a
 * function's input on GET). Pure, so the shells and tests can use it without the registry.
 */

export const HERMES_SCHEME = "hm:";

/** Methods: HTTP's, plus SUB (listen for messages on a URI) and PUB (send one to its listeners). */
export const HERMES_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "SUB", "PUB"] as const;
export type HermesMethod = (typeof HERMES_METHODS)[number];

export type ParsedHermesUri = {
  /** The URI as given. */
  uri: string;
  /** `<app>`, lower case. */
  app: string;
  /** The path's segments after the app, decoded and without empty ones. */
  segments: string[];
  /** The query string's values; a name that repeats keeps its last value. */
  query: Record<string, string>;
};

export function isHermesUri(value: unknown): value is string {
  return typeof value === "string" && value.slice(0, HERMES_SCHEME.length).toLowerCase() === HERMES_SCHEME;
}

/** Splits an hm:// URI; null when it isn't one, or names no app. */
export function parseHermesUri(uri: string): ParsedHermesUri | null {
  if (!isHermesUri(uri) || !/^hm:\/\/[^/?#]/i.test(uri)) return null;
  // Parse as https so every runtime splits host and path the same way (custom schemes vary).
  let url: URL;
  try {
    url = new URL(`https:${uri.slice(HERMES_SCHEME.length)}`);
  } catch {
    return null;
  }
  const app = url.hostname.toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(app)) return null;
  const segments: string[] = [];
  for (const part of url.pathname.split("/")) {
    if (!part) continue;
    try {
      segments.push(decodeURIComponent(part));
    } catch {
      return null;
    }
  }
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, name) => {
    query[name] = value;
  });
  return { uri, app, segments, query };
}

/** Builds an hm:// URI from its parts. */
export function toHermesUri(app: string, ...segments: string[]): string {
  return `hm://${app.toLowerCase()}${segments.map((segment) => `/${encodeURIComponent(segment)}`).join("")}`;
}

/** A method name in upper case, or null when Hermes has no such method. */
export function hermesMethod(value: string | undefined | null): HermesMethod | null {
  const method = (value ?? "GET").toUpperCase();
  return (HERMES_METHODS as readonly string[]).includes(method) ? (method as HermesMethod) : null;
}

/** The HTTP status a Postgres/PostgREST error code stands for (entity_api_* raise P0002, 22023, …). */
export function statusForDatabaseError(code: string | undefined | null): number {
  if (!code) return 500;
  if (code === "P0002" || code === "PGRST116") return 404;
  if (code === "42501") return 403;
  if (code === "23505") return 409;
  if (code === "22023" || code === "22P02" || code.startsWith("23") || code === "22007" || code === "22008") return 422;
  if (code === "PGRST301" || code === "PGRST302") return 401;
  if (code.startsWith("PGRST")) return 400;
  return 500;
}

/** Values from a query string for the entity API: numbers, booleans, JSON and lists where they fit. */
export function queryValue(value: string): unknown {
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (/^[[{]/.test(value)) {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

/** A spacify:/entity URI's type and id (`<scheme>:<type>:<id>`), as event_log names its subjects. */
export function splitSubjectUri(uri: string): { type: string; id: string } | null {
  const match = /^[a-z][a-z0-9+.-]*:(?:cvinna:)?([a-z_]+):([^:]+)$/i.exec(uri);
  return match ? { type: match[1].toLowerCase(), id: match[2] } : null;
}

/** A message as a server-sent event (what SUB answers through fetch and the shells' hm:// handlers). */
export function sseEvent(data: unknown, event = "message"): string {
  const lines = JSON.stringify(data).split("\n");
  return `event: ${event}\n${lines.map((line) => `data: ${line}`).join("\n")}\n\n`;
}
