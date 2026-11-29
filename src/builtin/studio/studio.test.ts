import { describe, expect, test } from "bun:test";
import manifest from "./manifest.json";
import { parseManifest } from "../../apps/manifest";
import { buildA2uiState, parseA2ui } from "../../genui/a2ui";
import { coerceRecordValues, keyFromName, liteCreateTargets, missingFields, pageCreateTypes, pageDataModel, relatedRecordUris } from "./models/studio";
import { buildAgentPrompt, userActionPrompt } from "./models/prompts";
import { sampleDocument } from "./models/samples";
import type { LiteAppTree, LiteEntityType, LitePage, LiteRecord } from "./models/types";

const stamp = { user_id: "u", created_at: "2026-10-24T00:00:00Z", updated_at: "2026-10-24T00:00:00Z" };
const plant: LiteEntityType = {
  ...stamp,
  id: "t1",
  app_id: "a1",
  key: "plant",
  name: "Plant",
  plural_name: "Plants",
  icon_name: null,
  title_field: null,
  position: 0,
  fields: [
    { key: "name", type: "text", required: true },
    { key: "water_every", type: "integer" },
    { key: "indoor", type: "boolean" },
    { key: "tags", type: "multiselect", options: ["a", "b"] },
  ],
};
const app: LiteAppTree = {
  ...stamp,
  id: "a1",
  identifier: "abc",
  slug: "plants",
  name: "Plants",
  description: null,
  icon_name: null,
  hue: null,
  in_menu: true,
  menu_order: null,
  instructions: "Track my plants",
  builder_uri: null,
  soft_deleted_at: null,
  pages: [{ ...stamp, id: "p1", app_id: "a1", key: "list", title: "List", icon_name: null, position: 0, in_menu: true, format: "a2ui", document: [] }],
  types: [plant],
  relations: [],
};
const record: LiteRecord = { ...stamp, id: "r1", identifier: "r1i", slug: "fern", app_id: "a1", type_id: "t1", title: "Fern", data: { name: "Fern" }, soft_deleted_at: null };

describe("studio", () => {
  test("its manifest is valid, with a tool per function", () => {
    const parsed = parseManifest(manifest);
    expect(Object.keys(parsed.functions ?? {}).length).toBe(parsed.mcp?.tools?.length ?? 0);
  });

  test("a page's data model has the app, its types and records by type", () => {
    const data = pageDataModel(app, app.pages[0], [record]);
    const [fern] = (data.records as Record<string, Array<{ title: string; uri: string }>>).plant;
    expect(fern).toMatchObject({ title: "Fern", name: "Fern", key: "fern" });
    expect(fern.uri).toEndWith(":lite_record:r1");
    expect((data.page as { key: string }).key).toBe("list");
  });

  test("form values become typed record data, and required fields are checked", () => {
    const values = coerceRecordValues(plant, { name: "Fern", water_every: "3.7", indoor: "on", tags: "a, b" });
    expect(values).toEqual({ name: "Fern", water_every: 3, indoor: true, tags: ["a", "b"] });
    expect(missingFields(plant, { water_every: 3 }).map((f) => f.key)).toEqual(["name"]);
  });

  test("record relations resolve to entity URIs without duplicates", () => {
    expect(
      relatedRecordUris(
        { pots: ["p1", "p2"], owner: "u1", ignored: 5 },
        [
          { key: "pots", to_type_id: "pot-type", to_entity_type: null },
          { key: "owner", to_type_id: null, to_entity_type: "person" },
          { key: "ignored", to_type_id: null, to_entity_type: "person" },
        ],
      ),
    ).toEqual(["gondol:lite_record:p1", "gondol:lite_record:p2", "gondol:person:u1"]);
  });

  test("record relations accept matching entity URIs as well as IDs", () => {
    expect(
      relatedRecordUris(
        { pots: ["p1", "gondol:lite_record:p1", "gondol:lite_record:p2", "gondol:person:p3"], owner: ["gondol:person:u1", "https://example.com", "gondol:person:bad/id"] },
        [
          { key: "pots", to_type_id: "pot-type", to_entity_type: null },
          { key: "owner", to_type_id: null, to_entity_type: "person" },
        ],
      ),
    ).toEqual(["gondol:lite_record:p1", "gondol:lite_record:p2", "gondol:person:u1"]);
  });

  test("a page offers New for the types it shows, unless a RecordList already does", () => {
    const pot: LiteEntityType = { ...plant, id: "t2", key: "pot", name: "Pot", plural_name: "Pots" };
    const two: LiteAppTree = { ...app, types: [plant, pot] };
    const page = (document: LitePage["document"]): LitePage => ({ ...app.pages[0], document });
    const keys = (document: LitePage["document"]) => pageCreateTypes(two, page(document)).map((type) => type.key);
    expect(keys([])).toEqual(["plant", "pot"]);
    expect(keys([{ surfaceUpdate: { surfaceId: "main", components: [{ id: "l", component: { List: { children: { template: { dataBinding: "/records/pot" } } } } }] } }])).toEqual(["pot"]);
    expect(keys(sampleDocument("a2ui", two, "Plants"))).toEqual([]);
    expect(keys(sampleDocument("open_json_ui", two, "Plants"))).toEqual([]);
    expect(keys(["<button onclick=\"run('new_record', {type: 'pot'})\">"])).toEqual(["pot"]);
  });

  test("every type of an app with pages is in the create picker, on the page that shows it", () => {
    const pot: LiteEntityType = { ...plant, id: "t2", key: "pot", name: "Pot", plural_name: "Pots" };
    const potsPage: LitePage = { ...app.pages[0], id: "p2", key: "pots", position: 1, document: sampleDocument("a2ui", { name: "Pots", types: [pot] }, "Pots") };
    const targets = liteCreateTargets([{ ...app, types: [plant, pot], pages: [...app.pages, potsPage] }, { ...app, id: "a2", pages: [] }]);
    expect(targets.map((target) => [target.name, target.appName, target.path])).toEqual([
      ["Plant", "Plants", "/lite/plants/list/records/new/plant"],
      ["Pot", "Plants", "/lite/plants/pots/records/new/pot"],
    ]);
  });

  test("keys from names", () => {
    expect(keyFromName("Mina växter")).toBe("mina-vaxter");
    expect(keyFromName("Water every (days)", "_")).toBe("water_every_days");
    expect(keyFromName("3 rooms")).toBe("x-3-rooms");
  });

  test("the sample A2UI page renders the type's list and form", () => {
    const state = buildA2uiState(parseA2ui(sampleDocument("a2ui", app, "Plants")));
    const surface = state.main;
    expect(surface.root).toBe("root");
    expect(Object.values(surface.components).some((c) => "RecordList" in c.component)).toBe(true);
  });

  test("prompts carry the request and, when changing an app, the app", () => {
    expect(buildAgentPrompt({ request: "A plant tracker" })).toContain("A plant tracker");
    const change = buildAgentPrompt({ request: "Add a page", app });
    expect(change).toContain('"slug": "plants"');
    expect(change).toContain("Track my plants");
    expect(userActionPrompt(app, app.pages[0], { userAction: { name: "water" } })).toContain('"water"');
  });
});
