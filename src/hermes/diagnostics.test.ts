import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { clearDiagnostics, diagnosticEntries, onDiagnostics, recordDiagnostic } from "./diagnostics";
import { createSupabaseFetch } from "../supabase/fetch";

const originalDocument = globalThis.document;
let enabled = false;
beforeEach(() => {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: { hasAttribute: () => enabled } },
  });
});

const entry = { time: "now", transport: "Hermes" as const, method: "GET", target: ["hm://", "user", ":", "password", "@app/items?token=value#fragment"].join(""), status: 200, duration: 5 };

afterEach(() => {
  enabled = false;
  clearDiagnostics();
  Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
});

describe("communication diagnostics", () => {
  test("records only in developer mode and strips credentials, query and fragment", () => {
    recordDiagnostic(entry);
    expect(diagnosticEntries()).toEqual([]);
    enabled = true;
    recordDiagnostic(entry);
    expect(diagnosticEntries()[0].target).toBe("hm://app/items");
  });

  test("bounds history and isolates observer failures", () => {
    enabled = true;
    const unsubscribe = onDiagnostics(() => { throw new Error("observer"); });
    for (let i = 0; i < 205; i++) recordDiagnostic({ ...entry, duration: i });
    unsubscribe();
    expect(diagnosticEntries()).toHaveLength(200);
    expect(diagnosticEntries()[0].duration).toBe(5);
  });

  test("does not retain invalid URI input", () => {
    enabled = true;
    recordDiagnostic({ ...entry, target: "secret" });
    expect(diagnosticEntries()[0].target).toBe("[invalid URI]");
  });

  test("reports Supabase requests as hm:// traffic without query parameters", async () => {
    enabled = true;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (() => Promise.resolve(new Response(null, { status: 204 }))) as typeof fetch;
    try {
      await createSupabaseFetch("key")("https://example.test/rest/v1/items?select=secret");
      expect(diagnosticEntries()).toMatchObject([
        { transport: "Supabase", method: "GET", target: "hm://supabase/rest/v1/items", status: 204 },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
