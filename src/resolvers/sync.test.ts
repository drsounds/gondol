import { describe, expect, test } from "bun:test";
import { SYNC_MAX_FAILURES, syncableTypes, walkResolverSync, type ResolverSyncProgress, type ResolverSyncSteps } from "./sync";
import type { ResolverBrowsePage, ResolverSearchHit } from "./types";

const definition = {
  syncTypes: ["book", "release"],
  constraints: [
    { key: "publisher", type: "text" as const, label: "Publisher", entityTypes: ["book"] },
    { key: "year", type: "range" as const, label: "Year" },
  ],
};

const hit = (title: string, year = 2000, type = "book"): ResolverSearchHit => ({
  type,
  title,
  externalUri: { type: "Test", value: `https://example.com/${title}` },
  facets: { year, publisher: "Polar" },
});

const pages: Record<string, ResolverBrowsePage> = {
  first: { hits: [hit("a"), hit("old", 1900), hit("b")], next: "second" },
  second: { hits: [hit("c"), hit("d")], next: null },
};

function steps(overrides: Partial<ResolverSyncSteps> = {}) {
  const synced: string[] = [];
  const all: ResolverSyncSteps = {
    browse: async (_type, _constraints, cursor) => pages[cursor ?? "first"],
    sync: async (h) => {
      synced.push(h.title);
      return h.title === "b" ? "unchanged" : "created";
    },
    save: async () => true,
    shouldYield: () => false,
    ...overrides,
  };
  return { synced, all };
}

const walk = (s: ResolverSyncSteps, limit = 100, start?: ResolverSyncProgress) =>
  walkResolverSync({ definition, constraints: { year: { min: 1950 } }, types: ["book"], limit, start, steps: s });

describe("syncableTypes", () => {
  test("only types the user has constraints for", () => {
    expect(syncableTypes({ entity_types: null, constraints: {} }, definition)).toEqual([]);
    expect(syncableTypes({ entity_types: null, constraints: { publisher: ["Polar"] } }, definition)).toEqual(["book"]);
    expect(syncableTypes({ entity_types: null, constraints: { year: { min: 1 } } }, definition)).toEqual(["book", "release"]);
    expect(syncableTypes({ entity_types: ["release"], constraints: { year: { min: 1 } } }, definition)).toEqual(["release"]);
    expect(syncableTypes({ entity_types: null, constraints: { publisher: ["  "] } }, definition)).toEqual([]);
  });
});

describe("walkResolverSync", () => {
  test("walks every page and drops what is outside the constraints", async () => {
    const { synced, all } = steps();
    const { outcome, progress } = await walk(all);
    expect(outcome).toBe("done");
    expect(synced).toEqual(["a", "b", "c", "d"]);
    expect(progress.counts).toEqual({ found: 5, created: 3, updated: 0, unchanged: 1, outside: 1, failed: 0 });
  });

  test("the limit counts only what was added or looked up", async () => {
    const { synced, all } = steps();
    await walk(all, 2);
    expect(synced).toEqual(["a", "b", "c"]);
  });

  test("a yielded sync goes on where it was", async () => {
    let left = 3;
    const first = steps({ shouldYield: () => left-- <= 0 });
    const stopped = await walk(first.all);
    expect(stopped.outcome).toBe("yield");
    const second = steps();
    const done = await walk(second.all, 100, structuredClone(stopped.progress));
    expect([...first.synced, ...second.synced]).toEqual(["a", "b", "c", "d"]);
    expect(done.progress.counts.found).toBe(5);
  });

  test("goes past an empty page, but not for ever", async () => {
    const skipping = steps({ browse: async (_t, _c, cursor) => (cursor ? { hits: [hit("late")], next: null } : { hits: [], next: "more" }) });
    await walk(skipping.all);
    expect(skipping.synced).toEqual(["late"]);
    let page = 0;
    const endless = steps({ browse: async () => ({ hits: [], next: String(++page) }) });
    expect((await walk(endless.all)).outcome).toBe("done");
    expect(page).toBe(20);
  });

  test("stops when cancelled", async () => {
    const { synced, all } = steps({ save: async () => false });
    expect((await walk(all)).outcome).toBe("cancelled");
    expect(synced).toEqual(["a"]);
  });

  test("gives up after too many failures in a row", async () => {
    const { all } = steps({
      browse: async () => ({ hits: Array.from({ length: 20 }, (_, i) => hit(`x${i}`)), next: null }),
      sync: async () => {
        throw new Error("down");
      },
    });
    await expect(walk(all)).rejects.toThrow(`${SYNC_MAX_FAILURES} in a row failed`);
  });
});
