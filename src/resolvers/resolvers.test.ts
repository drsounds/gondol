import { describe, expect, test } from "bun:test";
import { parseManifest } from "../apps/manifest";
import { BaseEntityResolver, declaredTargets, resolvesEntityType } from "./BaseEntityResolver";
import { resolverDefinition, resolverResolutions } from "./registry";
import { targetKey, type ResolveResult } from "./types";
import { syncRelatedEntities, type RelatedSyncer } from "./related";
import { fillSecrets, hostAllowed, outgoingHeaders, placeholderKeys, redactSecrets, urlProblem } from "../../supabase/functions/_shared/resolverProxy";

const baseManifest = {
  id: "creators",
  slug: "creators",
  name: { en: "Creators" },
  description: { en: "People" },
  iconName: "user",
  defaultFeatureId: "creators",
  features: [{ id: "creators", name: { en: "Creators" }, path: "creators" }],
};

const wikidata = {
  id: "wikidata",
  name: "Wikidata",
  entityTypes: ["creator", "organization"],
  uriTypes: ["Wikidata"],
  uriPrefixes: ["https://www.wikidata.org/"],
  idTypes: ["isni"],
  hosts: ["www.wikidata.org"],
  fields: [{ key: "language", label: { en: "Language" }, type: "string", default: "en" }],
  secrets: [{ key: "token", label: { en: "Token" } }],
};

class Echo extends BaseEntityResolver {
  async resolve(): Promise<ResolveResult> {
    return { status: "resolved", data: {} };
  }
}

describe("manifest resolvers", () => {
  test("a manifest declares resolvers", () => {
    const manifest = parseManifest({ ...baseManifest, resolvers: [wikidata] });
    expect(manifest.resolvers?.[0].hosts).toEqual(["www.wikidata.org"]);
  });

  test("duplicate ids, field keys and secret keys are refused", () => {
    expect(() => parseManifest({ ...baseManifest, resolvers: [wikidata, wikidata] })).toThrow(/duplicate resolver id/);
    expect(() => parseManifest({ ...baseManifest, resolvers: [{ ...wikidata, secrets: [wikidata.secrets[0], wikidata.secrets[0]] }] })).toThrow(/duplicate secret key/);
    expect(() => parseManifest({ ...baseManifest, resolvers: [{ ...wikidata, fields: [wikidata.fields[0], wikidata.fields[0]] }] })).toThrow(/duplicate field key/);
  });

  test("a resolver needs hosts, and hosts are host names", () => {
    expect(() => parseManifest({ ...baseManifest, resolvers: [{ ...wikidata, hosts: [] }] })).toThrow();
    expect(() => parseManifest({ ...baseManifest, resolvers: [{ ...wikidata, hosts: ["https://www.wikidata.org"] }] })).toThrow();
    expect(parseManifest({ ...baseManifest, resolvers: [{ ...wikidata, hosts: ["*.discogs.com"] }] }).resolvers?.[0].hosts).toEqual(["*.discogs.com"]);
  });

  test("every declared resolver needs code, and code needs a declaration", () => {
    const manifest = parseManifest({ ...baseManifest, resolvers: [wikidata] });
    expect(() => resolverResolutions("creators", manifest.resolvers, {})).toThrow(/has no code/);
    expect(() => resolverResolutions("creators", manifest.resolvers, { wikidata: (d) => new Echo(d), other: (d) => new Echo(d) })).toThrow(/doesn't declare/);
    const [resolution] = resolverResolutions("creators", manifest.resolvers, { wikidata: (d) => new Echo(d) });
    const value = resolution.value as { definition: { key: string; fields: unknown[]; secrets: unknown[] } };
    expect(value.definition.key).toBe("creators.wikidata");
    expect(value.definition.fields).toHaveLength(1);
  });
});

describe("targets", () => {
  const definition = resolverDefinition("creators", parseManifest({ ...baseManifest, resolvers: [wikidata] }).resolvers![0]);
  const refs = {
    uris: [
      { type: "wikidata", value: "https://www.wikidata.org/wiki/Q42" },
      { type: "Website", value: "https://www.wikidata.org/wiki/Q42" },
      { type: "Website", value: "https://example.com" },
      { type: "Link", value: "https://www.wikidata.org/wiki/Q1" },
    ],
    ids: [
      { type: "isni", label: "", value: "0000000121025829" },
      { type: "isbn", label: "", value: "9780140449136" },
      { type: "custom", label: "ISNI", value: "123" },
    ],
  };

  test("by URI type (any case), URI prefix and id type, each once", () => {
    const targets = declaredTargets(definition, refs);
    expect(targets.map((t) => targetKey(t))).toEqual([
      "https://www.wikidata.org/wiki/Q42",
      "https://www.wikidata.org/wiki/Q1",
      "isni::0000000121025829",
      "custom:ISNI:123",
    ]);
    expect(targets[2].label).toBe("ISNI 0000000121025829");
  });

  test("only on the declared entity types", () => {
    const resolver = new Echo(definition);
    expect(resolvesEntityType(definition, "creator")).toBe(true);
    expect(resolver.targets({ uri: "spacify:book:1", type: "book", id: "1" }, refs)).toEqual([]);
    expect(resolver.targets({ uri: "spacify:creator:1", type: "creator", id: "1" }, refs)).toHaveLength(4);
    expect(resolvesEntityType({ entityTypes: undefined }, "anything")).toBe(true);
  });

  test("a target without a URI or id is the entity itself", () => {
    expect(targetKey({})).toBe("entity");
  });
});

describe("the entity-resolver function's checks", () => {
  const entry = { hosts: ["api.discogs.com", "*.wikidata.org"], secrets: ["token"] };

  test("hosts", () => {
    expect(hostAllowed("api.discogs.com", entry.hosts)).toBe(true);
    expect(hostAllowed("API.discogs.com.", entry.hosts)).toBe(true);
    expect(hostAllowed("www.wikidata.org", entry.hosts)).toBe(true);
    expect(hostAllowed("wikidata.org", entry.hosts)).toBe(false);
    expect(hostAllowed("evilwikidata.org", entry.hosts)).toBe(false);
    expect(hostAllowed("discogs.com", entry.hosts)).toBe(false);
  });

  test("only https on a declared host, without credentials or other ports", () => {
    expect(urlProblem("https://api.discogs.com/releases/1", entry)).toBeNull();
    expect(urlProblem("http://api.discogs.com/releases/1", entry)).toMatch(/https/);
    expect(urlProblem("https://user:pw@api.discogs.com/", entry)).toMatch(/credentials/);
    expect(urlProblem("https://api.discogs.com:8443/", entry)).toMatch(/port/);
    expect(urlProblem("https://example.com/?u=api.discogs.com", entry)).toMatch(/isn't one of/);
    expect(urlProblem("not a url", entry)).toBe("Not a URL");
  });

  test("placeholders are filled in, encoded in URLs, and must be set", () => {
    expect(placeholderKeys("a {{secret.token}} b {{ secret.other }}")).toEqual(["token", "other"]);
    expect(fillSecrets("https://x/?k={{secret.token}}", { token: "a b&c" }, encodeURIComponent)).toBe("https://x/?k=a%20b%26c");
    expect(() => fillSecrets("{{secret.token}}", {})).toThrow(/isn't set/);
  });

  test("headers: forbidden ones dropped, secrets filled in", () => {
    expect(outgoingHeaders({ Authorization: "Discogs token={{secret.token}}", Host: "evil", Cookie: "x", "Bad Header": "y", Accept: "application/json" }, { token: "abc" })).toEqual({
      Authorization: "Discogs token=abc",
      Accept: "application/json",
    });
  });

  test("secrets echoed back are redacted", () => {
    expect(redactSecrets('{"key":"s3cr3t-value"}', { token: "s3cr3t-value" })).toBe('{"key":"[secret]"}');
  });
});

describe("syncRelatedEntities", () => {
  const entity = {
    uri: "spacify:release:1",
    type: "release",
    id: "1",
    name: "Album",
  };
  const artist = {
    relation: "credit",
    type: "creator",
    role: "performer",
    name: "Band",
    uris: [{ type: "Discogs", value: "https://www.discogs.com/artist/1" }],
  };
  const label = { relation: "label", type: "label", name: "Label" };

  test("hands each item to the syncer that handles it and keeps the order", async () => {
    const seen: string[] = [];
    const credits: RelatedSyncer = {
      relations: ["credit"],
      types: ["creator"],
      sync: async (_e, items) => {
        seen.push(...items.map((i) => i.name));
        return items.map((i) => ({
          relation: i.relation,
          type: i.type,
          role: i.role,
          name: i.name,
          action: "created" as const,
          uri: "spacify:creator:9",
        }));
      },
    };
    const done = await syncRelatedEntities(entity, [label, artist], [credits]);
    expect(seen).toEqual(["Band"]);
    expect(done.map((d) => d.action)).toEqual(["skipped", "created"]);
    expect(done[1].uri).toBe("spacify:creator:9");
  });

  test("marks a syncer's items failed when it throws, and respects entity types", async () => {
    const broken: RelatedSyncer = {
      relations: ["credit"],
      sync: async () => {
        throw new Error("boom");
      },
    };
    expect((await syncRelatedEntities(entity, [artist], [broken]))[0]).toMatchObject({ action: "failed", message: "boom" });
    const booksOnly: RelatedSyncer = {
      relations: ["credit"],
      entityTypes: ["book"],
      sync: async () => [],
    };
    expect((await syncRelatedEntities(entity, [artist], [booksOnly]))[0].action).toBe("skipped");
  });

  test("manifests declare the relations a resolver syncs", () => {
    const manifest = parseManifest({
      ...baseManifest,
      resolvers: [{ ...wikidata, related: ["credit"] }],
    });
    expect(resolverDefinition("creators", manifest.resolvers![0]).related).toEqual(["credit"]);
    expect(() =>
      parseManifest({
        ...baseManifest,
        resolvers: [{ ...wikidata, related: ["Credit!"] }],
      }),
    ).toThrow();
  });
});
