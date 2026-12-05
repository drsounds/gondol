// How the entity-resolver and entity-delivery edge functions read a delivery's files (gondol/resolvers,
// docs/guide/resolvers.md, "Delivering upstream"). A file is named by the user's own rows, so only
// the project's public storage and public https addresses are ever read. Pure apart from the fetch
// and DNS functions it is given, so tests share it.

/** Where a delivery's file is read from. */
export interface FileSource {
  url?: string;
  storage?: { bucket: string; path: string };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

/** Whether an IP address isn't one on the public internet. IPv6 outside global unicast counts as private. */
export function isPrivateAddress(address: string): boolean {
  if (!address.includes(":")) return isPrivateIpv4(address);
  const value = address.toLowerCase().split("%")[0]!;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped) return isPrivateIpv4(mapped[1]!);
  const groups = value.split(":");
  const first = Number.parseInt(groups[0] || "0", 16);
  const second = Number.parseInt(groups[1] || "0", 16);
  // 6to4 addresses carry an IPv4 address; refuse them all rather than decode it.
  if (first === 0x2002) return true;
  return first < 0x2000 || first >= 0x3fff || (first === 0x2001 && (second < 0x0200 || second === 0x0db8));
}

const isIpLiteral = (host: string) => /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith("[");

/** The reason a file's address may not be read, going by the address alone, or null. */
export function fileUrlProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Not a URL";
  }
  if (parsed.protocol !== "https:") return "Only https:// files can be read";
  if (parsed.username || parsed.password) return "Addresses with credentials can't be read";
  if (parsed.port && parsed.port !== "443") return "Only the default HTTPS port can be read";
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (isIpLiteral(host)) return isPrivateAddress(host.replace(/^\[|\]$/g, "")) ? `${host} isn't a public address` : null;
  if (!host.includes(".") || /(^|\.)(localhost|local|internal)$/.test(host)) return `${host} isn't a public host`;
  return null;
}

/** The address of a file in the project's public storage, or null for names that aren't one. */
export function storageObjectUrl(supabaseUrl: string, storage: { bucket: string; path: string }): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(storage.bucket)) return null;
  const segments = storage.path.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${storage.bucket}/${segments.map(encodeURIComponent).join("/")}`;
}

export interface FileReadOptions {
  /** The project's address as the function reaches it (SUPABASE_URL). */
  supabaseUrl: string;
  /** The IP addresses of a host name. */
  resolve: (host: string) => Promise<string[]>;
  /** Hosts read without the address check (the project's own public address, a private mirror). */
  allowedHosts?: readonly string[];
  fetch?: typeof fetch;
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

const MAX_REDIRECTS = 3;

/** Reads a delivery's file: from the project's storage, else from its public https address (redirects checked too). */
export async function openFile(source: FileSource, options: FileReadOptions): Promise<Response> {
  const send = options.fetch ?? fetch;
  const init: RequestInit = { method: options.method ?? "GET", headers: options.headers, redirect: "manual", signal: options.signal };
  if (source.storage) {
    const url = storageObjectUrl(options.supabaseUrl, source.storage);
    if (!url) throw new Error("Not a file in storage");
    return send(url, init);
  }
  if (!source.url) throw new Error("The file has no address");
  let current = source.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = fileUrlProblem(current);
    const host = problem === "Not a URL" ? "" : new URL(current).hostname.toLowerCase();
    if (!options.allowedHosts?.includes(host)) {
      if (problem) throw new Error(problem);
      if (!isIpLiteral(host)) {
        const addresses = await options.resolve(host);
        if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error(`${host} isn't a public host`);
      }
    }
    const response = await send(current, init);
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return response;
    await response.body?.cancel();
    current = new URL(location, current).toString();
  }
  throw new Error("Too many redirects");
}
