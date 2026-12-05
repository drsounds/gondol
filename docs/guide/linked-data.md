# Linked data (JSON-LD and schema.org)

`gondol/linked-data` writes entities as [schema.org](https://schema.org) JSON-LD and reads them back.
It is the interchange format of [entity resolvers](./resolvers.md): what is delivered **upstream**
can be handed over as JSON-LD, and what a source says **downstream** in JSON-LD becomes a
resolution, a search hit or an import without code of its own.

## Mapping a type

The app that owns a type says how it maps, for its bundle's `resolutions`:

```ts
import { linkedDataResolution } from "gondol/linked-data/mapping";

linkedDataResolution({
  type: "book",
  schemaType: "Book",
  reads: ["Book", "Audiobook"],
  properties: {
    subtitle: "alternativeHeadline",
    releasedOn: { property: "datePublished", kind: "date" },
    publisher: { property: "publisher", node: "Organization" },
    pages: { property: "numberOfPages", kind: "integer" },
  },
  credits: { illustrator: "illustrator" },
  related: { publisher: { relation: "publisher", type: "organization" } },
  fields: (data) => ({ subtitle: data.subtitle, pages: data.pages }),
});
```

The keys of `properties` are the keys of the data resolvers already exchange (a delivery package's
and a resolution's `data`).

| Key | |
| --- | --- |
| `type` | The entity type. |
| `schemaType` | Its `@type`, one or several, or a function of the data. |
| `reads` | The `@type`s read as it, best first; needed when `schemaType` is a function. |
| `titleKey` | The data key that holds the name (default `title`). |
| `properties` | Data keys by property: a name, or a property object (below). |
| `credits` | Credit roles with a property of their own on this type (`{ performer: "byArtist" }`). |
| `related` | Properties whose values are other entities, listed as `related` for the [syncers](./resolvers.md#related-entities). |
| `write(node, data)`, `read(data, node)` | For what a table can't say. |
| `fields(data)` | What the host's importer and syncers take: a search hit's `data`, and a resolution's `details` related item. |
| `facets(data)` | The values resolvers' [constraints](./resolvers.md#constraints) are checked against. |

A property object takes:

| Key | |
| --- | --- |
| `property` | The schema.org term. |
| `also` | Other terms read as it. |
| `kind` | `text` (default), `date`, `integer`, `number`, `boolean`, `duration` (seconds ↔ `PT3M52S`) or `url`. |
| `node` | The value is a node of this `@type`, and the data its name. |
| `list` | The data is a list. |
| `values` | An enumeration: schema.org terms by the data's values. |
| `items` | The data is a list of entities (`{ type: "recording" }`), written and read by their own mappings. An item's `number` is its `position`, its `file` the key of one of the package's files. |

A type nothing maps is a `Thing`.

## What every type gets

| Data | JSON-LD |
| --- | --- |
| `title`, `description` | `name`, `description` |
| `credits` (`{ name, role }`, optionally `kind`, `uris`, `ids`) | `author`, `creator`, `editor`, `translator`, `producer` and the mapping's own; any other role as a `Role` under `contributor`, so no role is lost |
| External ids | `isbn`, `isrcCode`, `iswcCode`, `issn`, `gtin12` (UPC), `globalLocationNumber`; ISNI, IPI and custom ids as `identifier` `PropertyValue`s |
| External URIs | `sameAs`, a "Website" as `url` |
| Files | the cover as `image`, others as `associatedMedia` (`AudioObject`, `VideoObject`, …), a list item's on the item |
| Keys without a property, and values a property can't say | `gondol:<key>` (objects as `@json`) |

## Writing and reading

```ts
import { entityToJsonLd } from "gondol/linked-data/write";
import { packageToJsonLd, resolveResultFromJsonLd, searchHitsFromJsonLd } from "gondol/resolvers/linkedData";

const document = packageToJsonLd(entity, await collectPackage(entity));
const result = resolveResultFromJsonLd(htmlOrJson, { entityType: "book", address });
const hits = searchHitsFromJsonLd(feed, { types: ["book"] });
```

Reading takes a parsed value, JSON-LD text, or a web page with
`<script type="application/ld+json">` blocks. Among a document's nodes it takes one whose `@type`
fits the entity type, preferring the one that names the address. Hits are the document's entries,
including those of an `ItemList` or `DataFeed`.

`gondol/linked-data/parse` reads what interchange needs rather than all of JSON-LD: inline contexts
(`@vocab`, prefixes, term definitions), `@graph`, references by `@id`, `@value` / `@language`,
`@list` / `@set` and `@json`. **Remote contexts are never fetched**: schema.org's is known, and the
terms of any other are taken as schema.org's. `@reverse`, `@nest` and index maps are ignored.

## Upstream

- `deliver()` gets the package as `context.jsonLd`, with the files' public addresses.
- Every delivery keeps its document in `entity_deliveries.linked_data`, files named by key.
- A delivery endpoint serves it with `Accept: application/ld+json` (or `?format=jsonld`), the files
  as the endpoint's own addresses; files that aren't served are left out.

```sh
curl -H "Accept: application/ld+json" https://db.example.com/functions/v1/entity-delivery/<token>
```

The host adds the column (`linked_data jsonb`, writable by the owner like `data`) and has
`resolve_delivery_endpoint()` answer it as the delivery's `linked_data`. A delivery without one is
answered `406` until it is delivered again.

## Downstream

A resolver may answer with the source's document and leave the rest to the mapping. What the result
says itself wins:

```ts
return { status: "resolved", externalUri, jsonLd: await response.text() };
```

For a source that simply describes things in JSON-LD, `BaseJsonLdResolver`
(`gondol/resolvers/BaseJsonLdResolver`) is the whole resolver: declare it with its `hosts`,
`uriPrefixes` and `entityTypes`, and use the class as it is, or override `addressOf()` to look
things up by an id.

```ts
resolvers: { catalogue: (definition) => new BaseJsonLdResolver(definition) }
```

`search()` and `browse()` can return `searchHitsFromJsonLd(…)`; the host's importers get each hit's
`data` as its mapping's `fields()` gives it.
