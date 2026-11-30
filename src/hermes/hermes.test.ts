import { describe, expect, test } from "bun:test";
import { registerApps } from "../apps/registry";
import type { InternalAppBundle } from "../apps/types";
import { registerEntityRoutes } from "../entities/uri";
import { setSupabaseClient } from "../supabase/client";
import { hermesRequest, hermesViewPath, publishHermes, resolveHermesUri, subscribeHermes, type HermesMessage } from "./hermes";
import { hermesFetch } from "./fetch";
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
    expect(hermesMethod("notify")).toBe("NOTIFY");
    expect(hermesMethod(undefined)).toBe("GET");
    expect(hermesMethod("TRACE")).toBeNull();
  });

  describe("Hermes realtime notifications", () => {
    let userId = "user-a";
    let waitForRow: Promise<void> | null = null;
    let delayRemoval = false;
    let sessionFailure: unknown = null;
    let rpcFailure: { code: string; message: string } | null = null;
    const finishRemovals: (() => void)[] = [];
    const channels: {
      name: string;
      handler?: (payload: { new: Record<string, unknown> }) => void;
      removed: boolean;
      on: (type: string, filter: unknown, handler: (payload: { new: Record<string, unknown> }) => void) => unknown;
      subscribe: (callback?: (status: string) => void) => unknown;
      send: () => Promise<void>;
    }[] = [];
    const client = {
      auth: { getSession: async () => {
        if (sessionFailure) throw sessionFailure;
        return { data: { session: { user: { id: userId } } } };
      } },
      rpc: async () => {
        await waitForRow;
        if (rpcFailure) return { data: null, error: rpcFailure };
        return { data: { id: "row-1" }, error: null };
      },
      channel: (name: string) => {
        const channel = {
          name,
          removed: false,
          handler: undefined as ((payload: { new: Record<string, unknown> }) => void) | undefined,
          on(type: string, _filter: unknown, handler: (payload: { new: Record<string, unknown> }) => void) {
            if (type === "postgres_changes") this.handler = handler;
            return this;
          },
          subscribe(callback?: (status: string) => void) {
            callback?.("SUBSCRIBED");
            return this;
          },
          send: async () => {},
        };
        channels.push(channel);
        return channel;
      },
      removeChannel: async (channel: { name: string; removed: boolean }) => {
        if (delayRemoval && channel.name.startsWith("hm-events:")) {
          await new Promise<void>((resolve) => finishRemovals.push(resolve));
        }
        channel.removed = true;
      },
    };
    setSupabaseClient(client as never);

    const event = (id = "row-1", type = "idea") => ({
      subject_uri: `spacify:${type}:${id}`,
      predicate: "updated",
      attribute: "title",
      value: '"New title"',
      old_value: '"Old title"',
      occurred_at: "2026-01-01T00:00:00Z",
    });
    const emit = (user: string, row: Record<string, unknown>) => {
      const channel = [...channels].reverse().find((candidate) => candidate.name.startsWith(`hm-events:${user}:`) && !candidate.removed);
      expect(channel?.handler).toBeDefined();
      channel!.handler!({ new: row });
    };

    test("pushes matching changes as NOTIFY and preserves PUB and cleanup", async () => {
      const appMessages: HermesMessage[] = [];
      const typeMessages: HermesMessage[] = [];
      const rowMessages: HermesMessage[] = [];
      const stopApp = await subscribeHermes("hm://ideas", (message) => appMessages.push(message));
      const stopType = await subscribeHermes("hm://ideas/idea", (message) => typeMessages.push(message));
      const stopRow = await subscribeHermes("hm://ideas/idea/my-idea", (message) => rowMessages.push(message));

      emit(userId, event("other"));
      emit(userId, event("row-1", "other_type"));
      emit(userId, event());
      expect(appMessages).toHaveLength(2);
      expect(typeMessages).toHaveLength(2);
      expect(rowMessages).toHaveLength(1);
      expect(rowMessages[0]).toMatchObject({
        uri: "hm://ideas/idea/my-idea",
        method: "NOTIFY",
        source: "entity",
        body: { event: "updated", entity: "spacify:idea:row-1", attribute: "title", value: "New title", oldValue: "Old title" },
      });

      await publishHermes("hm://ideas/idea/row-1", { typing: true });
      expect(rowMessages[1]).toMatchObject({ method: "PUB", source: "publish", body: { typing: true } });
      expect((await hermesRequest({ uri: "hm://ideas/idea", method: "NOTIFY" })).status).toBe(405);
      stopRow();
      stopRow();
      emit(userId, event());
      expect(rowMessages).toHaveLength(2);
      stopType();
      stopApp();
      expect(channels.filter((channel) => !channel.removed)).toHaveLength(0);
    });

    test("streams NOTIFY on the existing SUB response and stops on cancellation", async () => {
      const response = await hermesFetch("hm://ideas/idea", { method: "SUB" });
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      expect(decoder.decode((await reader.read()).value)).toContain(": subscribed");
      emit(userId, event());
      const chunk = decoder.decode((await reader.read()).value);
      expect(chunk).toStartWith("event: message\n");
      expect(JSON.parse(chunk.split("data: ")[1])).toMatchObject({ method: "NOTIFY", source: "entity", uri: "hm://ideas/idea" });
      await reader.cancel();
      expect(channels.filter((channel) => !channel.removed)).toHaveLength(0);
    });

    test("hides unexpected session failures from requests and subscriptions", async () => {
      sessionFailure = new Error("private stack\n    at internal/path.ts:42");
      try {
        const request = await hermesFetch("hm://ideas/idea");
        expect(request.status).toBe(500);
        expect(await request.json()).toMatchObject({ detail: "Internal server error" });
        const subscription = await hermesFetch("hm://ideas/idea", { method: "SUB" });
        expect(subscription.status).toBe(500);
        expect(await subscription.json()).toMatchObject({ detail: "Internal server error" });
        const controller = new AbortController();
        controller.abort();
        await expect(hermesRequest({ uri: "hm://ideas/idea", signal: controller.signal })).rejects.toBe(sessionFailure);
      } finally {
        sessionFailure = null;
      }
    });

    test("hides database server errors but preserves client error details", async () => {
      try {
        rpcFailure = { code: "XX000", message: "private stack\n    at database" };
        const failure = await hermesFetch("hm://ideas/idea");
        expect(failure.status).toBe(500);
        expect(await failure.json()).toMatchObject({ detail: "Internal server error" });
        const failedSubscription = await hermesFetch("hm://ideas/idea/my-idea", { method: "SUB" });
        expect(failedSubscription.status).toBe(500);
        expect(await failedSubscription.json()).toMatchObject({ detail: "Internal server error" });
        rpcFailure = { code: "P0002", message: "Not found" };
        const missing = await hermesFetch("hm://ideas/idea");
        expect(missing.status).toBe(404);
        expect(await missing.json()).toMatchObject({ detail: "Not found" });
        const missingSubscription = await hermesFetch("hm://ideas/idea/my-idea", { method: "SUB" });
        expect(missingSubscription.status).toBe(404);
        expect(await missingSubscription.json()).toMatchObject({ detail: "Not found" });
      } finally {
        rpcFailure = null;
      }
    });

    test("hides unexpected body read errors and preserves validation errors", async () => {
      const body = new Blob(["data"]);
      body.text = async () => { throw new Error("private stack\n    at body reader"); };
      const failure = await hermesFetch("hm://ideas/idea", { method: "POST", body });
      expect(failure.status).toBe(400);
      expect(await failure.json()).toMatchObject({ detail: "Could not read request body" });
      const invalid = await hermesFetch("hm://ideas/idea", { method: "POST", body: new ReadableStream() });
      expect(invalid.status).toBe(422);
      expect(await invalid.json()).toMatchObject({ detail: "hm:// takes JSON or text bodies" });
    });

    test("does not deliver one user's changes to a previous user's listeners", async () => {
      const previous: HermesMessage[] = [];
      const current: HermesMessage[] = [];
      const stopPrevious = await subscribeHermes("hm://ideas/idea", (message) => previous.push(message));
      userId = "user-b";
      const stopCurrent = await subscribeHermes("hm://ideas/idea", (message) => current.push(message));
      emit(userId, event());
      expect(previous).toHaveLength(0);
      expect(current).toHaveLength(1);
      stopCurrent();
      expect(channels.filter((channel) => channel.name.startsWith("hm-events:user-b:") && !channel.removed)).toHaveLength(0);
      stopPrevious();
      userId = "user-a";
    });

    test("rejects a delayed subscription after the session changes", async () => {
      let finishRow!: () => void;
      waitForRow = new Promise<void>((resolve) => { finishRow = resolve; });
      const delayed = subscribeHermes("hm://ideas/idea/my-idea", () => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
      userId = "user-b";
      const messages: HermesMessage[] = [];
      const stop = await subscribeHermes("hm://ideas/idea", (message) => messages.push(message));
      finishRow();
      await expect(delayed).rejects.toMatchObject({ status: 401 });
      waitForRow = null;
      emit(userId, event());
      expect(messages).toHaveLength(1);
      stop();
      userId = "user-a";
    });

    test("uses a fresh event channel while the previous channel is closing", async () => {
      delayRemoval = true;
      const stop = await subscribeHermes("hm://ideas/idea", () => {});
      const first = channels.at(-1)!;
      stop();
      const messages: HermesMessage[] = [];
      const stopAgain = await subscribeHermes("hm://ideas/idea", (message) => messages.push(message));
      const second = channels.at(-1)!;
      expect(second.name).not.toBe(first.name);
      first.handler!({ new: event() });
      emit(userId, event());
      expect(messages).toHaveLength(1);
      stopAgain();
      delayRemoval = false;
      finishRemovals.splice(0).forEach((finish) => finish());
      await Promise.resolve();
    });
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
