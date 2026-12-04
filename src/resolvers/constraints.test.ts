import { describe, expect, test } from "bun:test";
import { parseManifest } from "../apps/manifest";
import { constraintsFor, failedConstraints, matchesConstraint } from "./constraints";
import { resolverDefinition } from "./registry";
import { hitRefs, rowSearchTypes } from "./search";

const manifest = parseManifest({
  id: "kb",
  slug: "kb",
  name: { en: "KB" },
  description: { en: "KB" },
  iconName: "globe",
  defaultFeatureId: "kb",
  features: [{ id: "kb", name: { en: "KB" }, description: { en: "KB" }, path: "kb", iconName: "globe" }],
  resolvers: [
    {
      id: "libris",
      name: "Libris",
      hosts: ["libris.kb.se"],
      searchTypes: ["book", "release"],
      constraints: [
        { key: "publisher", type: "text", label: { en: "Publisher" }, entityTypes: ["book"] },
        { key: "year", type: "range", label: { en: "Year" } },
      ],
    },
  ],
});
const definition = resolverDefinition("kb", manifest.resolvers![0]);

describe("constraints", () => {
  test("only the declared, filled-in ones that apply to the type", () => {
    const values = { publisher: [" Polar ", ""], year: { min: 1970 }, other: ["x"] };
    expect(constraintsFor(definition, values, "book")).toEqual({ publisher: ["Polar"], year: { min: 1970 } });
    expect(constraintsFor(definition, values, "release")).toEqual({ year: { min: 1970 } });
    expect(constraintsFor(definition, { publisher: [""], year: {} }, "book")).toEqual({});
    // Of the wrong kind, e.g. left over from an older manifest.
    expect(constraintsFor(definition, { publisher: { min: 1 }, year: ["1970"] }, "book")).toEqual({});
    expect(constraintsFor(definition, null, "book")).toEqual({});
  });

  test("text: contains any of them, whatever the case; ranges include their ends", () => {
    expect(matchesConstraint(["polar", "sonet"], ["Polar Music"])).toBe(true);
    expect(matchesConstraint(["rabén  & sjögren"], "Rabén & Sjögren")).toBe(true);
    expect(matchesConstraint(["polar"], ["Sonet"])).toBe(false);
    expect(matchesConstraint({ min: 1970, max: 1980 }, 1980)).toBe(true);
    expect(matchesConstraint({ min: 1970 }, "1969")).toBe(false);
    expect(matchesConstraint({ max: 1980 }, "")).toBe(false);
  });

  test("a missing facet fails", () => {
    expect(failedConstraints({ publisher: ["Polar"], year: { min: 1970 } }, { year: 1976 })).toEqual(["publisher"]);
    expect(failedConstraints({}, undefined)).toEqual([]);
  });

  test("duplicate keys are refused", () => {
    const constraint = { key: "year", type: "range" as const, label: { en: "Year" } };
    expect(() =>
      parseManifest({ ...JSON.parse(JSON.stringify(manifest)), resolvers: [{ id: "x", name: "X", hosts: ["x.se"], constraints: [constraint, constraint] }] }),
    ).toThrow(/duplicate constraint key/);
  });
});

describe("search", () => {
  test("a set-up resolver searches its search types, narrowed by the row", () => {
    const row = { enabled: true, search_enabled: true, entity_types: null };
    expect(rowSearchTypes(row, definition)).toEqual(["book", "release"]);
    expect(rowSearchTypes({ ...row, entity_types: ["release"] }, definition)).toEqual(["release"]);
    expect(rowSearchTypes({ ...row, search_enabled: false }, definition)).toEqual([]);
    expect(rowSearchTypes({ ...row, enabled: false }, definition)).toEqual([]);
  });

  test("a hit's address comes first among its refs, once", () => {
    const externalUri = { type: "Libris", value: "https://libris.kb.se/x#it" };
    expect(hitRefs({ type: "book", title: "B", externalUri, refs: { uris: [externalUri, { type: "Wikidata", value: "https://www.wikidata.org/wiki/Q1" }] } })).toEqual({
      uris: [externalUri, { type: "Wikidata", value: "https://www.wikidata.org/wiki/Q1" }],
      ids: [],
    });
  });
});
