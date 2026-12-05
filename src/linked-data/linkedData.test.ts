import { describe, expect, test } from "bun:test";
import { servedLinkedData, wantsLinkedData } from "../../supabase/functions/_shared/deliveryLinkedData";
import { keptLinkedData } from "../resolvers/delivery";
import type { DeliveryPackage } from "../resolvers/deliveryTypes";
import { completeFromJsonLd, packageToJsonLd, resolveResultFromJsonLd, searchHitsFromJsonLd } from "../resolvers/linkedData";
import type { ResolverEntity } from "../resolvers/types";
import { externalUriType, readIdentifiers } from "./identifiers";
import type { LinkedDataMapping } from "./mapping";
import { jsonLdFromHtml, parseJsonLd, readJsonLd, textOf, valuesOf } from "./parse";
import { durationSeconds } from "./read";
import { entityToJsonLd, isoDuration } from "./write";

const release: LinkedDataMapping = {
  type: "release",
  schemaType: ["MusicAlbum", "MusicRelease"],
  reads: ["MusicRelease", "MusicAlbum"],
  properties: {
    releaseType: { property: "albumReleaseType", values: { album: "AlbumRelease", single: "SingleRelease" } },
    releasedOn: { property: "datePublished", kind: "date" },
    catalogNumber: "catalogNumber",
    label: { property: "recordLabel", node: "Organization" },
    tracks: { property: "track", items: { type: "recording" } },
  },
  credits: { performer: "byArtist" },
  related: { recordLabel: { relation: "label", type: "label" } },
  fields: (data) => ({ catalog_number: data.catalogNumber }),
  facets: (data) => ({ label: String(data.label ?? "") }),
};

const recording: LinkedDataMapping = {
  type: "recording",
  schemaType: "MusicRecording",
  properties: { durationSeconds: { property: "duration", kind: "duration" } },
  credits: { performer: "byArtist" },
};

const mappings = [release, recording];

const entity: ResolverEntity = { uri: "spacify:release:1", type: "release", id: "1", name: "Waterloo" };

const pack: DeliveryPackage = {
  title: "Waterloo",
  data: {
    type: "release",
    title: "Waterloo",
    releaseType: "album",
    releasedOn: "1974-03-04",
    catalogNumber: "POLS 252",
    label: "Polar",
    distributor: null,
    mood: { tags: ["pop"] },
    plays: 3,
    credits: [
      { name: "ABBA", role: "performer" },
      { name: "Michael B. Tretow", role: "mixer" },
    ],
    tracks: [
      { number: 1, title: "Waterloo", type: "recording", durationSeconds: 166, file: "track-01", externalIds: [{ type: "isrc", label: "", value: "SEAYD7401010" }] },
      { number: 2, title: "Watch Out", file: null },
    ],
  },
  refs: {
    ids: [
      { type: "upc", label: "", value: "042284208421" },
      { type: "custom", label: "Catalogue", value: "A-1" },
    ],
    uris: [
      { type: "Discogs", value: "https://www.discogs.com/release/1" },
      { type: "Fan page", value: "https://abba.example.com/waterloo" },
      { type: "Website", value: "https://abbasite.example.com" },
    ],
  },
  files: [
    { key: "cover", role: "cover", name: "cover.jpg", mimeType: "image/jpeg", url: "https://cdn.example.com/cover.jpg" },
    { key: "track-01", role: "audio", name: "01.flac", mimeType: "audio/flac", sizeBytes: 5, url: "https://cdn.example.com/01.flac" },
  ],
};

describe("writing", () => {
  const document = packageToJsonLd(entity, pack, { mappings });

  test("says an entity in schema.org's terms", () => {
    expect(document["@type"]).toEqual(["MusicAlbum", "MusicRelease"]);
    expect(document["@id"]).toBe("spacify:release:1");
    expect(document.name).toBe("Waterloo");
    expect(document.albumReleaseType).toBe("https://schema.org/AlbumRelease");
    expect(document.recordLabel).toEqual({ "@type": "Organization", name: "Polar" });
    expect(document.byArtist).toEqual({ name: "ABBA" });
    expect(document.contributor).toEqual({ "@type": "Role", roleName: "mixer", contributor: { name: "Michael B. Tretow" } });
    expect(document.gtin12).toBe("042284208421");
    expect(document.url).toBe("https://abbasite.example.com");
    expect(document.image).toMatchObject({ "@type": "ImageObject", contentUrl: "https://cdn.example.com/cover.jpg" });
  });

  test("puts a track's file on the track", () => {
    const tracks = document.track as Record<string, unknown>[];
    expect(tracks[0]).toMatchObject({ "@type": "MusicRecording", position: 1, duration: "PT2M46S", isrcCode: "SEAYD7401010" });
    expect(tracks[0]!.associatedMedia).toMatchObject({ "@type": "AudioObject", contentUrl: "https://cdn.example.com/01.flac", contentSize: "5" });
    expect(document.associatedMedia).toBeUndefined();
  });

  test("a type no app maps is a Thing with its data kept", () => {
    const thing = entityToJsonLd({ type: "gadget", title: "G", data: { size: 2, description: "d" } }, { mappings });
    expect(thing).toMatchObject({ "@type": "Thing", name: "G", description: "d", "gondol:size": 2 });
  });

  test("reads back what it wrote", () => {
    const result = resolveResultFromJsonLd(JSON.stringify(document), { entityType: "release", mappings });
    expect(result.status).toBe("resolved");
    expect(result.title).toBe("Waterloo");
    expect(result.data).toMatchObject({ releaseType: "album", releasedOn: "1974-03-04", catalogNumber: "POLS 252", label: "Polar", mood: { tags: ["pop"] }, plays: 3 });
    expect(result.data!.credits).toEqual([
      { name: "ABBA", role: "performer" },
      { name: "Michael B. Tretow", role: "mixer" },
    ]);
    expect(result.data!.tracks).toEqual([
      { number: 1, title: "Waterloo", type: "recording", durationSeconds: 166, file: "track-01", externalIds: [{ type: "isrc", label: "", value: "SEAYD7401010" }] },
      { number: 2, title: "Watch Out", type: "recording" },
    ]);
    expect(result.discovered!.ids).toEqual(expect.arrayContaining(pack.refs!.ids));
    expect(result.discovered!.uris).toEqual(expect.arrayContaining(pack.refs!.uris));
  });
});

const page = `<html><head>
<script type="application/ld+json">{ broken</script>
<script type="application/ld+json">
{ "@context": "http://schema.org", "@graph": [
  { "@type": "WebSite", "name": "Shop" },
  { "@type": "MusicAlbum", "@id": "https://shop.example.com/albums/1", "name": "Arrival",
    "byArtist": { "@id": "#abba" }, "recordLabel": { "@type": "Organization", "name": "Polar", "sameAs": "https://www.wikidata.org/wiki/Q1" },
    "datePublished": "1976-10-11T00:00:00Z", "gtin13": "0042284208421",
    "track": { "@type": "ItemList", "itemListElement": [
      { "@type": "ListItem", "position": 2, "item": { "@type": "MusicRecording", "name": "Dancing Queen", "duration": "PT3M52S" } },
      { "@type": "ListItem", "position": 1, "item": { "@type": "MusicRecording", "name": "When I Kissed the Teacher" } } ] } },
  { "@type": "MusicGroup", "@id": "#abba", "name": "ABBA", "sameAs": "https://isni.org/isni/0000000121469813" }
] }
</script></head></html>`;

describe("reading a source", () => {
  test("finds the entity among a page's nodes", () => {
    const result = resolveResultFromJsonLd(page, { entityType: "release", mappings });
    expect(result.externalUri).toBe("https://shop.example.com/albums/1");
    expect(result.data).toMatchObject({ title: "Arrival", releasedOn: "1976-10-11", label: "Polar" });
    expect((result.data!.tracks as { title: string }[]).map((t) => t.title)).toEqual(["When I Kissed the Teacher", "Dancing Queen"]);
    expect(result.discovered!.ids).toEqual([{ type: "upc", label: "", value: "042284208421" }]);
    expect(result.related).toEqual([
      { relation: "label", type: "label", name: "Polar", uris: [{ type: "Wikidata", value: "https://www.wikidata.org/wiki/Q1" }] },
      {
        relation: "credit",
        type: "creator",
        role: "performer",
        name: "ABBA",
        kind: "group",
        uris: [{ type: "ISNI", value: "https://isni.org/isni/0000000121469813" }],
        ids: [{ type: "isni", label: "", value: "0000000121469813" }],
      },
    ]);
    expect(result.facets).toEqual({ label: "Polar" });
  });

  test("answers not_found for a document without one", () => {
    expect(resolveResultFromJsonLd(page, { entityType: "gadget", mappings }).status).toBe("not_found");
    expect(resolveResultFromJsonLd("<html></html>", { entityType: "release", mappings }).status).toBe("not_found");
    expect(() => readJsonLd("nonsense")).toThrow("Not a JSON-LD document");
  });

  test("lists hits, without an item list's tracks", () => {
    const hits = searchHitsFromJsonLd(page, { types: ["release", "recording"], mappings });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: "release", title: "Arrival", subtitle: "ABBA", externalUri: { type: "shop.example.com", value: "https://shop.example.com/albums/1" } });
  });

  test("fills in what a result leaves out, keeping what it says", () => {
    const result = completeFromJsonLd({ status: "resolved", title: "Mine", data: { label: "Own" }, jsonLd: page }, "release", undefined, { mappings });
    expect(result.title).toBe("Mine");
    expect(result.data).toMatchObject({ label: "Own", releasedOn: "1976-10-11" });
    expect("jsonLd" in result).toBe(false);
    expect(completeFromJsonLd({ status: "not_found", jsonLd: page }, "release", undefined, { mappings })).toEqual({ status: "not_found" });
  });
});

describe("parsing", () => {
  test("reads whatever way a document spells schema.org", () => {
    for (const input of [
      { "@context": { s: "https://schema.org/" }, "@type": "s:Book", "s:name": "A" },
      [{ "@type": ["http://schema.org/Book"], "http://schema.org/name": [{ "@value": "A" }] }],
      { "@context": { "@vocab": "http://schema.org/", titel: "name" }, "@type": "Book", titel: "A" },
    ]) {
      const [node] = parseJsonLd(input).roots;
      expect(node!.types).toEqual(["Book"]);
      expect(textOf(valuesOf(node!, "name")[0])).toBe("A");
    }
  });

  test("prefers the language asked for", () => {
    const input = { name: [{ "@value": "Book", "@language": "en" }, { "@value": "Bok", "@language": "sv" }] };
    expect(textOf(valuesOf(parseJsonLd(input, { languages: ["sv"] }).roots[0]!, "name")[0])).toBe("Bok");
  });

  test("survives cycles and unsafe keys", () => {
    const document = parseJsonLd(JSON.parse('{"@graph":[{"@id":"a","knows":{"@id":"b"},"__proto__":"x"},{"@id":"b","knows":{"@id":"a"}}]}'));
    expect(document.nodes).toHaveLength(2);
    expect(Object.keys(document.nodes[0]!.props)).toEqual(["knows"]);
  });

  test("skips a page's broken blocks", () => {
    expect(jsonLdFromHtml(page)).toHaveLength(1);
  });

  test("reads identifiers however they are given", () => {
    const [node] = parseJsonLd({
      isbn: "978-91-29-69770-4",
      identifier: ["urn:isrc:SE-AYD-74-01010", "12345", { "@type": "PropertyValue", propertyID: "IPI", value: "00014 107338" }],
    }).roots;
    expect(readIdentifiers(node!)).toEqual([
      { type: "isbn", label: "", value: "9789129697704" },
      { type: "isrc", label: "", value: "SEAYD7401010" },
      { type: "ipi", label: "", value: "00014107338" },
    ]);
    expect(externalUriType("spotify:track:1")).toBe("spotify");
    expect(externalUriType("https://sv.wikipedia.org/wiki/ABBA")).toBe("Wikipedia");
  });

  test("converts durations", () => {
    expect(isoDuration(0)).toBe("PT0S");
    expect(isoDuration(3723)).toBe("PT1H2M3S");
    expect(durationSeconds("P1DT1S")).toBe(86401);
    expect(durationSeconds("3:32")).toBe(212);
    expect(durationSeconds("soon")).toBeUndefined();
  });
});

describe("endpoints", () => {
  test("keep files by reference and serve only those there are", () => {
    const kept = keptLinkedData(entity, pack);
    expect(JSON.stringify(kept)).not.toContain("cdn.example.com");
    const served = servedLinkedData(kept, new Map([["track-01", { url: "https://api.example.com/files/track-01", sha256: "ab" }]])) as Record<string, unknown>;
    expect(served.image).toBeUndefined();
    expect(JSON.stringify(served)).toContain('"contentUrl":"https://api.example.com/files/track-01"');
    expect(JSON.stringify(served)).toContain('"sha256":"ab"');
    expect(JSON.stringify(served)).not.toContain("gondol-file:cover");
  });

  test("are asked for JSON-LD by header or query", () => {
    expect(wantsLinkedData(new URL("https://x/t"), "application/ld+json")).toBe(true);
    expect(wantsLinkedData(new URL("https://x/t?format=jsonld"), null)).toBe(true);
    expect(wantsLinkedData(new URL("https://x/t?format=json"), "application/ld+json")).toBe(false);
    expect(wantsLinkedData(new URL("https://x/t"), "*/*")).toBe(false);
  });
});
