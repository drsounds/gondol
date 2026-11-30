import type { RealtimeChannel } from "@supabase/supabase-js";
import { AppRouterError, callAppFunction } from "../api/client";
import type { AppFunction } from "../api/functions";
import { getAppActivation } from "../apps/hooks";
import { getInternalApp, getInternalApps } from "../apps/registry";
import type { InternalAppBundle } from "../apps/types";
import { entitySectionSlug, entityTypeSlug, entityViewPath, registeredEntityTypes, type EntityType } from "../entities/uri";
import { entityTypeFeature, getCurrentSite, siteAllowsApp, siteShowsType } from "../sites/sites";
import { supabase } from "../supabase/client";
import { recordDiagnostic } from "./diagnostics";
import {
  hermesMethod,
  parseHermesUri,
  queryValue,
  splitSubjectUri,
  statusForDatabaseError,
  toHermesUri,
  type HermesMethod,
  type ParsedHermesUri,
} from "./uri";

/**
 * Hermes for gondol: one request/response API over every app's entities and server functions,
 * addressed by hm:// URIs (./uri.ts), after the protocol Spotify's clients speak to their backend.
 * Besides HTTP's verbs it has SUB, PUB and server-originated NOTIFY messages.
 *
 *   GET    hm://<app>                    the app: its entity types and functions
 *   GET    hm://<app>/<entity>           list rows (?q, where, match, order_by, desc, limit, offset, fields, include_deleted; ?describe for the type's fields)
 *   POST   hm://<app>/<entity>           create one (the body is its values)
 *   GET    hm://<app>/<entity>/<key>     one row with its relations (?relations=false without)
 *   PUT    hm://<app>/<entity>/<key>     change it (PATCH too)
 *   DELETE hm://<app>/<entity>/<key>     to the trash (?permanent=true for good)
 *   POST   hm://<app>/<entity>/<key>/restore
 *   GET|POST hm://<app>/<function>       run the app's server function (input: query or body)
 *   SUB    any of them                   PUB messages sent to the URI, and for entities their changes
 *   PUB    hm://<app>/<anything>         a message to the URI's listeners (the signed-in user's devices)
 *
 * Entities go through the entity API (entity_api_* Postgres functions) and functions through the
 * app router, both as the signed-in user, so row level security decides; apps the site leaves out
 * or the user switched off, and entity types the site doesn't show, are 404s, never saying why.
 * The shells hand the same requests over: `fetch("hm://…")` in the page (./fetch.ts), Electron's
 * hm:// protocol handler and the Android app's hm:// links (./install.ts).
 */

export type { HermesMethod };

export type HermesRequest = {
  uri: string;
  method?: HermesMethod | string;
  headers?: Record<string, string>;
  /** JSON-able; a string is parsed as JSON when it is some. */
  body?: unknown;
  signal?: AbortSignal;
};

export type HermesResponse = {
  uri: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: unknown;
};

/** What SUB delivers: a PUB to the URI, or a NOTIFY for an entity change. */
export type HermesMessage = {
  uri: string;
  method: "PUB" | "NOTIFY";
  source: "publish" | "entity";
  headers: Record<string, string>;
  body: unknown;
  receivedAt: string;
};

/** A change of an entity, as a SUB on it (or its type, or its app) receives it in `body`. */
export type HermesEntityEvent = {
  event: "created" | "updated" | "deleted" | "linked" | "unlinked" | string;
  entity: string;
  type: string;
  attribute: string | null;
  value: unknown;
  oldValue: unknown;
  objectUri: string | null;
  actorUri: string | null;
  occurredAt: string;
};

export type HermesListener = (message: HermesMessage) => void;

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  422: "Unprocessable Content",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

export class HermesError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly uri?: string,
  ) {
    super(message);
    this.name = "HermesError";
  }
}

function respond(uri: string, status: number, body: unknown, headers: Record<string, string> = {}): HermesResponse {
  return { uri, status, statusText: STATUS_TEXT[status] ?? "", headers: { "content-type": "application/json", ...headers }, body };
}

function problem(uri: string, status: number, detail: string): HermesResponse {
  return respond(uri, status, { title: STATUS_TEXT[status] ?? "Error", status, detail: status >= 500 ? "Internal server error" : detail });
}

// ── Resolving a URI ─────────────────────────────────────────────────────────────────────────────

export type HermesTarget =
  | { kind: "app"; app: InternalAppBundle }
  | { kind: "entity"; app: InternalAppBundle; type: string; key: string | null; rest: string[] }
  | { kind: "function"; app: InternalAppBundle; name: string; fn: AppFunction | null }
  /** Anything else under an app: only a SUB/PUB topic. */
  | { kind: "topic"; app: InternalAppBundle; path: string[] };

const dependencies = (id: string) => getInternalApp(id)?.dependencies ?? [];

/** The registered app an hm:// host names (its id or slug) that is on here, or null. */
export function hermesApp(name: string): InternalAppBundle | null {
  const wanted = name.toLowerCase();
  const app = getInternalApps().find((candidate) => candidate.id.toLowerCase() === wanted || candidate.slug?.toLowerCase() === wanted);
  if (!app) return null;
  if (!siteAllowsApp(getCurrentSite(), app.id, dependencies)) return null;
  if (!getAppActivation(app.id, app.defaultActive ?? true)) return null;
  return app;
}

/** The entity types an app owns: its manifest's `entities`, its features' `entityTypes`, and the types whose pages are its. */
export function hermesAppEntityTypes(app: InternalAppBundle): string[] {
  const types = new Set<string>(Object.keys(app.manifest.entities ?? {}));
  for (const feature of app.manifest.features) feature.entityTypes?.forEach((type) => types.add(type));
  for (const type of registeredEntityTypes()) if (entityTypeFeature(type)?.app.id === app.id) types.add(type);
  return [...types];
}

function matchesType(segment: string, type: string): boolean {
  const wanted = segment.toLowerCase();
  return (
    type === wanted ||
    type === wanted.replace(/-/g, "_") ||
    entityTypeSlug(type as EntityType) === wanted ||
    entitySectionSlug(type as EntityType) === wanted
  );
}

function appFunction(app: InternalAppBundle, segment: string): { name: string; fn: AppFunction | null } | null {
  const functions = app.manifest.functions ?? {};
  const snake = segment.toLowerCase().replace(/-/g, "_");
  for (const [name, fn] of Object.entries(functions)) {
    if (name === segment || name === snake || fn.function === segment) return { name, fn };
  }
  // A remote app's backend functions, when its manifest didn't come with them.
  if (app.remote?.functions.includes(segment)) return { name: segment, fn: null };
  return null;
}

/** What an hm:// URI points at here, or null (404). Entity types the site doesn't show are null too. */
export function resolveHermesUri(parsed: ParsedHermesUri): HermesTarget | null {
  const app = hermesApp(parsed.app);
  if (!app) return null;
  const [first, ...rest] = parsed.segments;
  if (!first) return { kind: "app", app };
  const type = hermesAppEntityTypes(app).find((candidate) => matchesType(first, candidate));
  if (type) {
    if (!siteShowsType(getCurrentSite(), type)) return null;
    const [key = null, ...more] = rest;
    return { kind: "entity", app, type, key, rest: more };
  }
  const fn = rest.length === 0 ? appFunction(app, first) : null;
  if (fn) return { kind: "function", app, ...fn };
  return { kind: "topic", app, path: parsed.segments };
}

/**
 * The in-app page an hm:// URI stands for (an entity's view, the page listing a type, the app's
 * start page), for links: an hm:// link opened from another app, or clicked in the page. Null for
 * functions and unknown URIs.
 */
export function hermesViewPath(uri: string): string | null {
  const parsed = parseHermesUri(uri);
  const target = parsed && resolveHermesUri(parsed);
  if (!target) return null;
  const featurePath = (path: string) => `/${path.replace(/^\/+/, "")}`;
  if (target.kind === "app") {
    const feature = target.app.features.find((f) => f.id === target.app.defaultFeatureId) ?? target.app.features[0];
    return feature ? featurePath(feature.path) : null;
  }
  if (target.kind === "entity") {
    if (target.key) return entityViewPath(target.type as EntityType, target.key);
    const owner = entityTypeFeature(target.type);
    return owner ? featurePath(owner.feature.path) : null;
  }
  return null;
}

// ── Requests ────────────────────────────────────────────────────────────────────────────────────

async function signedIn(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

function parseBody(body: unknown): unknown {
  if (typeof body !== "string") return body ?? null;
  const text = body.trim();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return body;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

async function rpc(uri: string, name: string, args: Record<string, unknown>, status = 200): Promise<HermesResponse> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) return problem(uri, statusForDatabaseError(error.code), error.message);
  return respond(uri, status, data);
}

function listArgs(type: string, query: Record<string, string>): Record<string, unknown> {
  const args: Record<string, unknown> = { p_type: type, p_allowed_types: [type] };
  const where = query.where ?? query.conditions;
  if (where) args.p_conditions = queryValue(where);
  if (query.match) args.p_match = query.match;
  if (query.q ?? query.query) args.p_query = query.q ?? query.query;
  if (query.order_by ?? query.orderBy) args.p_order_by = query.order_by ?? query.orderBy;
  if (query.desc ?? query.descending) args.p_descending = queryValue(query.desc ?? query.descending) === true;
  if (query.limit) args.p_limit = Number(query.limit);
  if (query.offset) args.p_offset = Number(query.offset);
  if (query.include_deleted) args.p_include_deleted = queryValue(query.include_deleted) === true;
  if (query.fields) args.p_fields = query.fields.split(",").map((field) => field.trim()).filter(Boolean);
  return args;
}

async function entityRequest(uri: string, method: HermesMethod, target: Extract<HermesTarget, { kind: "entity" }>, query: Record<string, string>, body: unknown): Promise<HermesResponse> {
  const { type, key, rest } = target;
  const keyArgs = { p_type: type, p_key: key, p_allowed_types: [type] };
  if (!key) {
    if (method === "GET") {
      if ("describe" in query) return rpc(uri, "entity_api_describe", { p_type: type, p_allowed_types: [type] });
      return rpc(uri, "entity_api_list", listArgs(type, query));
    }
    if (method === "POST") {
      if (!isRecord(body)) return problem(uri, 422, "Send the new entity's values as a JSON object");
      return rpc(uri, "entity_api_create", { p_type: type, p_values: body, p_allowed_types: [type] }, 201);
    }
    return problem(uri, 405, `${method} isn't allowed on a list of entities (GET, POST, SUB, PUB)`);
  }
  if (rest.length) {
    if (rest.length === 1 && rest[0] === "restore" && method === "POST") return rpc(uri, "entity_api_restore", keyArgs);
    return problem(uri, 404, `Nothing at ${uri}`);
  }
  switch (method) {
    case "GET":
      return rpc(uri, "entity_api_get", { ...keyArgs, p_relations: queryValue(query.relations ?? "true") !== false });
    case "PUT":
    case "PATCH":
      if (!isRecord(body)) return problem(uri, 422, "Send the values to change as a JSON object");
      return rpc(uri, "entity_api_update", { ...keyArgs, p_values: body });
    case "DELETE":
      return rpc(uri, "entity_api_delete", { ...keyArgs, p_permanent: queryValue(query.permanent ?? "false") === true });
    default:
      return problem(uri, 405, `${method} isn't allowed on an entity (GET, PUT, PATCH, DELETE, SUB, PUB)`);
  }
}

async function functionRequest(uri: string, method: HermesMethod, target: Extract<HermesTarget, { kind: "function" }>, query: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<HermesResponse> {
  if (method !== "GET" && method !== "POST") return problem(uri, 405, `${method} isn't allowed on a function (GET, POST, SUB, PUB)`);
  const input: Record<string, unknown> = Object.fromEntries(Object.entries(query).map(([name, value]) => [name, queryValue(value)]));
  if (method === "POST" && body != null) {
    if (!isRecord(body)) return problem(uri, 422, "Send the function's input as a JSON object");
    Object.assign(input, body);
  }
  try {
    return respond(uri, 200, await callAppFunction(target.app.id, target.name, input, signal));
  } catch (error) {
    if (error instanceof AppRouterError) return problem(uri, error.status ?? 502, error.message);
    throw error;
  }
}

function describeApp(uri: string, app: InternalAppBundle): HermesResponse {
  const site = getCurrentSite();
  return respond(uri, 200, {
    id: app.id,
    name: app.name,
    description: app.description,
    uri: toHermesUri(app.id),
    entityTypes: hermesAppEntityTypes(app)
      .filter((type) => siteShowsType(site, type))
      .map((type) => ({ type, slug: entityTypeSlug(type as EntityType), plural: entitySectionSlug(type as EntityType), uri: toHermesUri(app.id, type) })),
    functions: Object.entries(app.manifest.functions ?? {}).map(([name, fn]) => ({
      name,
      title: fn.title,
      description: fn.description,
      readOnly: fn.readOnly ?? false,
      destructive: fn.destructive ?? false,
      uri: toHermesUri(app.id, name),
    })),
  });
}

/**
 * Sends a Hermes request and answers like a server would: errors are statuses with a problem body
 * (`{title, status, detail}`), never thrown, except an aborted signal. SUB needs a listener, so it
 * goes through subscribeHermes() (or fetch, which streams).
 */
export async function hermesRequest(request: HermesRequest): Promise<HermesResponse> {
  const start = performance.now();
  let status: number | null = null;
  try {
    const response = await dispatchHermesRequest(request);
    status = response.status;
    return response;
  } finally {
    recordDiagnostic({ time: new Date().toISOString(), transport: "Hermes", method: String(request.method ?? "GET").toUpperCase(), target: request.uri, status, duration: performance.now() - start });
  }
}

async function dispatchHermesRequest(request: HermesRequest): Promise<HermesResponse> {
  const { uri } = request;
  const method = hermesMethod(request.method);
  if (!method) return problem(uri, 405, `Hermes has no method ${String(request.method)}`);
  const parsed = parseHermesUri(uri);
  if (!parsed) return problem(uri, 400, "Not an hm:// URI (hm://<app>/<entity or function>[/<key>])");
  try {
    if (!(await signedIn())) return problem(uri, 401, "Sign in first");
    const target = resolveHermesUri(parsed);
    if (!target) return problem(uri, 404, `Nothing at ${uri}`);
    const body = parseBody(request.body);
    if (method === "SUB") return problem(uri, 400, "SUB needs a listener: use subscribeHermes(), or fetch() for a stream of events");
    if (method === "NOTIFY") return problem(uri, 405, "NOTIFY is a server-originated message");
    if (method === "PUB") {
      await publishHermes(uri, body, request.headers);
      return respond(uri, 202, null);
    }
    switch (target.kind) {
      case "app":
        return method === "GET" ? describeApp(uri, target.app) : problem(uri, 405, `${method} isn't allowed on an app (GET, SUB, PUB)`);
      case "entity":
        return await entityRequest(uri, method, target, parsed.query, body);
      case "function":
        return await functionRequest(uri, method, target, parsed.query, body, request.signal);
      case "topic":
        return problem(uri, 404, `Nothing at ${uri} (a topic only takes SUB and PUB)`);
    }
  } catch (error) {
    if (error instanceof HermesError) return problem(uri, error.status, error.message);
    if (request.signal?.aborted) throw error;
    return problem(uri, 500, "Internal server error");
  }
}

async function ok<T>(request: HermesRequest): Promise<T> {
  const response = await hermesRequest(request);
  if (response.status >= 400) {
    const detail = isRecord(response.body) && typeof response.body.detail === "string" ? response.body.detail : response.statusText;
    throw new HermesError(detail, response.status, request.uri);
  }
  return response.body as T;
}

// ── SUB and PUB ─────────────────────────────────────────────────────────────────────────────────

/** The topic a URI's PUBs travel on: the app, then the resolved path (an entity by its id). */
async function topicOf(uri: string): Promise<{ topic: string; target: HermesTarget; entityId: string | null }> {
  const parsed = parseHermesUri(uri);
  if (!parsed) throw new HermesError("Not an hm:// URI", 400, uri);
  const target = resolveHermesUri(parsed);
  if (!target) throw new HermesError(`Nothing at ${uri}`, 404, uri);
  switch (target.kind) {
    case "app":
      return { topic: target.app.id, target, entityId: null };
    case "function":
      return { topic: `${target.app.id}/${target.name}`, target, entityId: null };
    case "topic":
      return { topic: [target.app.id, ...target.path].join("/"), target, entityId: null };
    case "entity": {
      if (!target.key) return { topic: `${target.app.id}/${target.type}`, target, entityId: null };
      // One topic per row, whether it's named by slug, identifier or id.
      const { data, error } = await supabase.rpc("entity_api_get" as never, { p_type: target.type, p_key: target.key, p_relations: false, p_allowed_types: [target.type] } as never);
      if (error) throw new HermesError(error.message, statusForDatabaseError(error.code), uri);
      const row: unknown = data;
      const id = isRecord(row) ? String(row.id) : target.key;
      return { topic: [target.app.id, target.type, id, ...target.rest].join("/"), target, entityId: target.rest.length ? null : id };
    }
  }
}

type TopicEntry = { channel: RealtimeChannel | null; listeners: Set<HermesListener>; joined: Promise<RealtimeChannel | null> };
const topics = new Map<string, TopicEntry>();

const channelName = (userId: string, topic: string) => `hm:${userId}:${topic}`;

function deliver(entry: TopicEntry | undefined, message: HermesMessage) {
  entry?.listeners.forEach((listener) => {
    try {
      listener(message);
    } catch (error) {
      console.error("A Hermes listener failed", error);
    }
  });
}

/**
 * Joins a topic's private Realtime broadcast channel (only the user's own sessions may join it:
 * the realtime.messages policies of the `hm:<user id>:` topics). Listeners still hear PUBs from
 * this page when Realtime can't be reached or isn't set up.
 */
function joinTopic(userId: string, topic: string): TopicEntry {
  const name = channelName(userId, topic);
  let entry = topics.get(name);
  if (entry) return entry;
  const listeners = new Set<HermesListener>();
  const created: TopicEntry = { channel: null, listeners, joined: Promise.resolve(null) };
  created.joined = new Promise((resolve) => {
    try {
      const channel = supabase
        .channel(name, { config: { private: true, broadcast: { self: false } } })
        .on("broadcast", { event: "pub" }, ({ payload }) => {
          const message = payload as Partial<HermesMessage>;
          deliver(created, {
            uri: String(message.uri ?? ""),
            method: "PUB",
            source: "publish",
            headers: message.headers ?? {},
            body: message.body ?? null,
            receivedAt: new Date().toISOString(),
          });
        });
      created.channel = channel;
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve(channel);
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
  topics.set(name, created);
  entry = created;
  return entry;
}

function leaveTopic(name: string) {
  const entry = topics.get(name);
  if (!entry || entry.listeners.size) return;
  topics.delete(name);
  if (entry.channel) void supabase.removeChannel(entry.channel);
}

/** Sends a message to everyone listening to a URI: this page at once, the user's other sessions over Realtime. */
export async function publishHermes(uri: string, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  const userId = await signedIn();
  if (!userId) throw new HermesError("Sign in first", 401, uri);
  const { topic } = await topicOf(uri);
  const name = channelName(userId, topic);
  const message: HermesMessage = { uri, method: "PUB", source: "publish", headers, body: body ?? null, receivedAt: new Date().toISOString() };
  deliver(topics.get(name), message);
  const entry = joinTopic(userId, topic);
  const channel = await Promise.race([entry.joined, new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000))]);
  try {
    if (channel) await channel.send({ type: "broadcast", event: "pub", payload: { uri, headers, body: body ?? null } });
  } finally {
    leaveTopic(name);
  }
}

// Entity changes come from the audit trail: one channel per user on its event_log inserts.
type EntityWatch = { userId: string; uri: string; types: Set<string>; id: string | null; listener: HermesListener };
const entityWatches = new Set<EntityWatch>();
let eventChannel: { userId: string; channel: RealtimeChannel } | null = null;
let eventChannelSequence = 0;

function toEntityEvent(row: Record<string, unknown>, type: string): HermesEntityEvent {
  return {
    event: String(row.predicate ?? ""),
    entity: String(row.subject_uri ?? ""),
    type,
    attribute: (row.attribute as string | null) ?? null,
    value: parseBody(row.value),
    oldValue: parseBody(row.old_value),
    objectUri: (row.object_uri as string | null) ?? null,
    actorUri: (row.actor_uri as string | null) ?? null,
    occurredAt: String(row.occurred_at ?? new Date().toISOString()),
  };
}

function watchEntities(userId: string, watch: EntityWatch): () => void {
  if (eventChannel && eventChannel.userId !== userId) {
    void supabase.removeChannel(eventChannel.channel);
    eventChannel = null;
  }
  if (!eventChannel) {
    const channel = supabase
      .channel(`hm-events:${userId}:${eventChannelSequence++}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "event_log", filter: `user_id=eq.${userId}` }, ({ new: row }) => {
        if (eventChannel?.channel !== channel) return;
        const subject = splitSubjectUri(String((row as Record<string, unknown>).subject_uri ?? ""));
        if (!subject) return;
        for (const candidate of entityWatches) {
          if (candidate.userId !== userId || !candidate.types.has(subject.type) || (candidate.id && candidate.id !== subject.id)) continue;
          try {
            candidate.listener({
              uri: candidate.uri,
              method: "NOTIFY",
              source: "entity",
              headers: {},
              body: toEntityEvent(row as Record<string, unknown>, subject.type),
              receivedAt: new Date().toISOString(),
            });
          } catch (error) {
            console.error("A Hermes listener failed", error);
          }
        }
      })
      .subscribe();
    eventChannel = { userId, channel };
  }
  entityWatches.add(watch);
  return () => {
    entityWatches.delete(watch);
    if (eventChannel && ![...entityWatches].some((candidate) => candidate.userId === eventChannel?.userId)) {
      void supabase.removeChannel(eventChannel.channel);
      eventChannel = null;
    }
  };
}

/**
 * SUB: calls `listener` with every message PUBlished to the URI and, for an app, an entity type or
 * one entity, every change to its rows that the user can see (the audit trail's events, one per
 * changed field). Resolves once listening, with the function that stops it; rejects with a
 * HermesError (401, 404, …) like a request would.
 */
export async function subscribeHermes(uri: string, listener: HermesListener): Promise<() => void> {
  const start = performance.now();
  try {
    const stop = await subscribeHermesInternal(uri, (message) => {
      recordDiagnostic({ time: new Date().toISOString(), transport: "Hermes", method: message.method, target: message.uri, status: null, duration: 0 });
      listener(message);
    });
    recordDiagnostic({ time: new Date().toISOString(), transport: "Hermes", method: "SUB", target: uri, status: 200, duration: performance.now() - start });
    return stop;
  } catch (error) {
    recordDiagnostic({ time: new Date().toISOString(), transport: "Hermes", method: "SUB", target: uri, status: error instanceof HermesError ? error.status : null, duration: performance.now() - start });
    throw error;
  }
}

async function subscribeHermesInternal(uri: string, listener: HermesListener): Promise<() => void> {
  const userId = await signedIn();
  if (!userId) throw new HermesError("Sign in first", 401, uri);
  const { topic, target, entityId } = await topicOf(uri);
  if (await signedIn() !== userId) throw new HermesError("Session changed while subscribing", 401, uri);
  const name = channelName(userId, topic);
  const entry = joinTopic(userId, topic);
  entry.listeners.add(listener);
  let stopEntities: (() => void) | null = null;
  if (target.kind === "entity" && !target.rest.length) {
    stopEntities = watchEntities(userId, { userId, uri, types: new Set([target.type]), id: entityId, listener });
  } else if (target.kind === "app") {
    const site = getCurrentSite();
    const types = hermesAppEntityTypes(target.app).filter((type) => siteShowsType(site, type));
    if (types.length) stopEntities = watchEntities(userId, { userId, uri, types: new Set(types), id: null, listener });
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    entry.listeners.delete(listener);
    leaveTopic(name);
    stopEntities?.();
  };
}

// ── The API in one object ───────────────────────────────────────────────────────────────────────

/** Hermes as one object: `hermes.get("hm://ideas/idea")`, `hermes.sub(uri, listener)`, … (throwing HermesError on 4xx/5xx). */
export const hermes = {
  request: hermesRequest,
  get: <T = unknown>(uri: string, signal?: AbortSignal) => ok<T>({ uri, method: "GET", signal }),
  post: <T = unknown>(uri: string, body?: unknown, signal?: AbortSignal) => ok<T>({ uri, method: "POST", body, signal }),
  put: <T = unknown>(uri: string, body: unknown, signal?: AbortSignal) => ok<T>({ uri, method: "PUT", body, signal }),
  patch: <T = unknown>(uri: string, body: unknown, signal?: AbortSignal) => ok<T>({ uri, method: "PATCH", body, signal }),
  delete: <T = unknown>(uri: string, signal?: AbortSignal) => ok<T>({ uri, method: "DELETE", signal }),
  sub: subscribeHermes,
  pub: publishHermes,
  viewPath: hermesViewPath,
};
