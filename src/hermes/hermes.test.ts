import { describe, expect, test } from "bun:test";
import { registerApps } from "../apps/registry";
import type { InternalAppBundle } from "../apps/types";
import { registerEntityRoutes } from "../entities/uri";
import { hermesViewPath, resolveHermesUri } from "./hermes";
import { hermesMethod, isHermesUri, parseHermesUri, queryValue, splitSubjectUri, sseEvent, statusForDatabaseError, toHermesUri } from "./uri";

describe("hm:// URIs", () => {
  test("splits app, segments and query", () => {
    expect(parseHermesUri("hm://Ideas/idea/my%20idea?limit=5&desc=true")).toEqual({
      uri: "hm://Ideas/idea/my%20idea?limit=5&desc=true",
      app: "ideas",
      segments: ["idea", "my idea"],
      query: { limit: "5", desc: "true" },
    });
    expect(parseHermesUri("hm://ideas")?.segments).toEqual([]);
    expect(parseHermesUri("hm://ideas/")?.segments).toEqual([]);
  });

  test("refuses other schemes and hosts that aren't app ids", () => {
    expect(parseHermesUri("https://ideas/idea")).toBeNull();
    expect(parseHermesUri("hm:///idea")).toBeNull();
    expect(isHermesUri("HM://ideas")).toBe(true);
    expect(isHermesUri("spacify:idea:1")).toBe(false);
  });

  test("builds URIs and reads methods", () => {
    expect(toHermesUri("Ideas", "idea", "a b")).toBe("hm://ideas/idea/a%20b");
    expect(hermesMethod("sub")).toBe("SUB");
    expect(hermesMethod(undefined)).toBe("GET");
    expect(hermesMethod("TRACE")).toBeNull();
  });

  test("maps database errors to statuses", () => {
    expect(statusForDatabaseError("P0002")).toBe(404);
    expect(statusForDatabaseError("22023")).toBe(422);
    expect(statusForDatabaseError("23505")).toBe(409);
    expect(statusForDatabaseError("42501")).toBe(403);
    expect(statusForDatabaseError("XX000")).toBe(500);
  });

  test("query values, subject URIs and events", () => {
    expect(queryValue("10")).toBe(10);
    expect(queryValue("false")).toBe(false);
    expect(queryValue('[{"field":"status","op":"eq","value":"new"}]')).toEqual([{ field: "status", op: "eq", value: "new" }]);
    expect(queryValue("hello")).toBe("hello");
    expect(splitSubjectUri("spacify:calendar_event:0b3c")).toEqual({ type: "calendar_event", id: "0b3c" });
    expect(sseEvent({ a: 1 })).toBe('event: message\ndata: {"a":1}\n\n');
  });
});

const app = {
  id: "ideas",
  slug: "ideas",
  name: "Ideas",
  description: "",
  iconName: "idea",
  defaultFeatureId: "list",
  dependencies: [],
  isInternal: true,
  features: [{ id: "list", path: "ideas" }],
  manifest: {
    features: [{ id: "list", path: "ideas" }],
    entities: { idea: { slug: "idea", edit: "/ideas/{key}/edit" } },
    functions: { create_idea: { description: "Creates an idea", rpc: "api_create_idea" } },
  },
} as unknown as InternalAppBundle;

describe("resolving hm:// URIs", () => {
  registerApps([app]);
  registerEntityRoutes({ idea: { slug: "idea", edit: (key: string) => `/ideas/${key}/edit` } } as never);
  const resolve = (uri: string) => resolveHermesUri(parseHermesUri(uri)!);

  test("an app, its entity types (by type, slug or plural) and rows", () => {
    expect(resolve("hm://ideas")?.kind).toBe("app");
    expect(resolve("hm://ideas/idea")).toMatchObject({ kind: "entity", type: "idea", key: null });
    expect(resolve("hm://ideas/ideas/my-idea")).toMatchObject({ kind: "entity", type: "idea", key: "my-idea", rest: [] });
    expect(resolve("hm://ideas/idea/x/restore")).toMatchObject({ kind: "entity", key: "x", rest: ["restore"] });
  });

  test("functions by name, in kebab case too", () => {
    expect(resolve("hm://ideas/create_idea")).toMatchObject({ kind: "function", name: "create_idea" });
    expect(resolve("hm://ideas/create-idea")).toMatchObject({ kind: "function", name: "create_idea" });
  });

  test("anything else under an app is a topic; unknown apps are nothing", () => {
    expect(resolve("hm://ideas/board/news")).toMatchObject({ kind: "topic", path: ["board", "news"] });
    expect(resolve("hm://nope/idea")).toBeNull();
  });

  test("links open the entity's view or the app's page", () => {
    expect(hermesViewPath("hm://ideas")).toBe("/ideas");
    expect(hermesViewPath("hm://ideas/idea")).toBe("/ideas");
    expect(hermesViewPath("hm://ideas/idea/abc")).toBe("/entity/idea/abc");
    expect(hermesViewPath("hm://ideas/create_idea")).toBeNull();
  });
});
