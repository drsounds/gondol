// A delivery's JSON-LD as an endpoint serves it (../entity-delivery). It is kept with its files
// named by key (`gondol-file:<key>`), which become the endpoint's addresses here; a file that isn't
// served (left out of the delivery, or restricted since) is dropped from the document.

export const FILE_REFERENCE = "gondol-file:";

export interface ServedReference {
  url: string;
  sha256?: string;
}

const DROP = Symbol("drop");

const keyOf = (value: unknown) => (typeof value === "string" && value.startsWith(FILE_REFERENCE) ? value.slice(FILE_REFERENCE.length) : null);

function rewrite(value: unknown, files: ReadonlyMap<string, ServedReference>, depth: number): unknown {
  if (depth > 60) return DROP;
  if (Array.isArray(value)) return value.map((v) => rewrite(v, files, depth + 1)).filter((v) => v !== DROP);
  const key = keyOf(value);
  if (key !== null) return files.get(key)?.url ?? DROP;
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  // A media object of a file that isn't served goes whole.
  const reference = keyOf(source.contentUrl);
  if (reference !== null && !files.has(reference)) return DROP;
  const entries: [string, unknown][] = [];
  for (const [property, child] of Object.entries(source)) {
    const next = rewrite(child, files, depth + 1);
    if (next === DROP || (Array.isArray(child) && child.length && Array.isArray(next) && !next.length)) continue;
    entries.push([property, next]);
  }
  const sha256 = reference === null ? undefined : files.get(reference)?.sha256;
  if (sha256) entries.push(["sha256", sha256]);
  return Object.fromEntries(entries);
}

/** The document with the served files' addresses in place of their references. */
export function servedLinkedData(document: unknown, files: ReadonlyMap<string, ServedReference>): unknown {
  const served = rewrite(document, files, 0);
  return served === DROP ? null : served;
}

/** Whether a request asks for JSON-LD: `?format=jsonld`, or an Accept header naming it. */
export function wantsLinkedData(url: URL, accept: string | null): boolean {
  const format = url.searchParams.get("format");
  if (format) return format === "jsonld";
  return /\bapplication\/ld\+json\b/i.test(accept ?? "");
}
