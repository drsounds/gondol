import { z } from "zod/v4";
import { SITE_ASPECTS, SITE_ROLES } from "../sites/capabilities";
import { appSettingSchema, appSettingsSchema } from "../settings/schema";
import { settingsProblems } from "../settings/tree";
import { appApiSchema } from "../api/openapi";
import { appFunctionsSchema, appMcpSchema } from "../api/functions";
import { MEDIA_EXTENSION_PATTERN, MEDIA_KIND_PATTERN, MEDIA_MIME_PATTERN } from "../media/kinds";

/**
 * The schema of an app's `manifest.json`: everything an app declares about itself as data, checked
 * when the app is defined (defineApp) so a broken manifest fails loudly instead of quietly hiding a
 * feature. `manifest.schema.json` next to this file is generated from it (`bun run manifest-schema`)
 * for editors: point a manifest's `$schema` at it.
 *
 * What a manifest declares, the shell reads without knowing any app (see ./contributions.ts): the
 * features and their paths, palette actions, the root navigation items, the create picker's items,
 * the search page's browse tiles, the app's entity types (addresses, tile art, where their rows
 * live), its settings (../settings/schema.ts), its HTTP API (../api/openapi.ts), the server functions it lets
 * other code call and what it offers AI models over MCP (../api/functions.ts). Code an app needs (pages, widgets, actions that do more than navigate) is attached in its
 * index.ts with defineApp.
 */

/** Text in every locale the app ships; `en` is required. */
const localized = z
  .object({ en: z.string().min(1) })
  .catchall(z.string())
  .meta({ description: "Text per locale (`en` required, e.g. `sv`)." });

/** A key of the host app's message catalogue (its i18n), e.g. `nav.ideas`. */
const messageKey = z.string().min(1).meta({ description: "A key of the host app's message catalogue (e.g. `nav.ideas`)." });

const iconName = z.string().min(1).meta({ description: "A glyph of the bungalow icon font (IconName)." });

/** An in-app path: `/ideas/new`. */
const appPath = z.string().regex(/^\/[\w\-./]*$/, "must start with / and hold only path characters");

/** An in-app path with a `{key}` placeholder for the row's key: `/ideas/{key}/edit`. */
const keyTemplate = z.string().regex(/^\/[\w\-./]*\{key\}[\w\-./]*$/, "must start with / and contain {key}");

const id = z.string().regex(/^[A-Za-z0-9][\w.-]*$/, "letters, digits, -, _ and . only");

const capability = {
  roles: z.array(z.enum(SITE_ROLES)).optional().meta({ description: "Who it is for; a site offers it when the roles overlap." }),
  aspects: z.array(z.enum(SITE_ASPECTS)).optional().meta({ description: "What kind of work it does; a site offers it when the aspects overlap." }),
};

/**
 * A palette action (the actions menu, keyboard shortcuts). With `navigate` it goes to that path;
 * without, the app's index.ts implements it (defineApp's `actions`).
 */
export const manifestActionSchema = z
  .object({
    id,
    title: z.string().min(1),
    description: z.string().optional(),
    category: z.string().optional(),
    iconName: iconName.optional(),
    shortcut: z.string().optional().meta({ description: "e.g. `Mod+Alt+N` (Mod is ⌘ on macOS, Ctrl elsewhere)." }),
    keywords: z.array(z.string()).optional(),
    navigate: appPath.optional().meta({ description: "Where the action goes. Without it, defineApp's `actions` must implement it." }),
    ...capability,
  })
  .strict();

/** An item of the create picker (the plus button): it opens `path`, or runs the app's action `action`. */
export const manifestCreateItemSchema = z
  .object({
    key: id.meta({ description: "Unique among create items; also its `create-<key>` tour target." }),
    entityType: z.string().optional().meta({ description: "The entity type it creates, when it differs from `key` (sites hide types they don't show)." }),
    label: messageKey,
    section: messageKey.meta({ description: "The area it belongs to, shown next to the label." }),
    iconName,
    path: appPath.optional(),
    action: id.optional().meta({ description: "An action id of this app to run instead of opening a path." }),
    order: z.number().optional().meta({ description: "Position in the picker (ascending)." }),
  })
  .strict()
  .refine((item) => !!item.path !== !!item.action, "a create item needs exactly one of `path` and `action`");

/** A tile of the search page's "Browse all" grid; it opens the feature's path unless it names its own. */
export const manifestBrowseTileSchema = z
  .object({
    label: messageKey,
    iconName,
    hue: z.number().min(0).max(360),
    path: appPath.optional(),
    order: z.number().optional().meta({ description: "Position in the grid (ascending)." }),
  })
  .strict();

/**
 * An item of the shell's own navigation (the top of the sidebar and the phone tab bar, next to
 * Home and Search), rather than the app's section. It opens the feature's path unless it names its
 * own, and goes with the feature (activation, sites).
 */
export const manifestNavItemSchema = z
  .object({
    label: messageKey,
    iconName: iconName.meta({ description: "A glyph, or `@saved` for the saved-to-library glyph the user picked." }),
    order: z.number().meta({ description: "Position among the shell's items: Home is 0, Search 20." }),
    path: appPath.optional(),
    tourId: z.string().optional().meta({ description: "Its `data-tour` key (defaults to nav-<feature id>)." }),
    tour: z
      .object({ title: messageKey, body: messageKey })
      .strict()
      .optional()
      .meta({ description: "A step of the first-run walkthrough, pointing at the item." }),
    drawer: z.boolean().optional().meta({ description: "Also in the phones' menu drawer." }),
    tab: z.boolean().optional().meta({ description: "A root tab: the palette's Go to … actions and Mod+<n> shortcuts." }),
    extra: z.boolean().optional().meta({ description: "Desktop sidebar only, not the phone tab bar." }),
    mobileOnly: z.boolean().optional(),
    afterAdd: z.boolean().optional().meta({ description: "After the plus button in the phone tab bar." }),
  })
  .strict();

export const manifestFeatureSchema = z
  .object({
    id,
    name: localized,
    description: localized.optional(),
    path: z.string().regex(/^[\w\-./]+$/, "a path without the leading /"),
    aliases: z.array(z.string()).optional().meta({ description: "Other paths that open the feature." }),
    iconName: iconName.optional(),
    developerOnly: z.boolean().optional().meta({ description: "Only in the menu while developer mode is on (still routable)." }),
    hiddenFromNav: z.boolean().optional().meta({ description: "Routable, but left out of the app's menu section." }),
    entityTypes: z
      .array(z.string())
      .optional()
      .meta({ description: "Entity types whose rows belong to this feature when its path doesn't hold their edit sheet or page." }),
    actions: z.array(manifestActionSchema).optional(),
    create: z.array(manifestCreateItemSchema).optional(),
    browse: manifestBrowseTileSchema.optional(),
    nav: manifestNavItemSchema.optional(),
    ...capability,
  })
  .strict();

/**
 * Where a type's rows live and how to name one: `label` is a column, or columns joined by
 * `separator` (or the first with a value, with `first`).
 */
export const manifestEntitySourceSchema = z
  .object({
    table: z.string().min(1),
    columns: z.string().min(1).meta({ description: "The select list, e.g. `id, name`." }),
    label: z.union([z.string(), z.array(z.string()).min(1)]),
    separator: z.string().optional().meta({ description: "Between label columns (default a space)." }),
    first: z.boolean().optional().meta({ description: "Use the first label column with a value instead of joining them." }),
    prefix: z.record(z.string(), z.string()).optional().meta({ description: "Text before a column's value, e.g. `{ \"entry_number\": \"#\" }`." }),
  })
  .strict();

/** An entity type the app owns: its public addresses, its tile art and where its rows live. */
export const manifestEntitySchema = z
  .object({
    slug: z.string().nullable().meta({ description: "The singular public segment (/<slug>/<key>); null for none." }),
    view: keyTemplate.optional().meta({ description: "The row's own page, e.g. `/boards/{key}`; else the generic entity view." }),
    edit: keyTemplate.optional().meta({ description: "The row's edit sheet, e.g. `/ideas/{key}/edit`." }),
    plural: z.string().optional().meta({ description: "The plural segment of its shelf sub-view, when adding -s is wrong (media)." }),
    sheet: z.boolean().optional().meta({ description: "Opens in a sheet the app owns rather than a route (registerEntitySheetOpener)." }),
    art: z.object({ iconName, hue: z.number().min(0).max(360), shape: z.enum(["square", "round"]).optional() }).strict().optional(),
    source: manifestEntitySourceSchema.optional(),
  })
  .strict();

/** Capability aspects a service can implement (services/service.ts, playback/types.ts). */
export const SERVICE_ASPECTS = ["media", "music", "catalogue", "auth"] as const;

const serviceIdentity = {
  id,
  name: z.union([z.string().min(1), localized]),
};

const privacyServiceFields = {
  provider: z.string().optional().meta({ description: "The legal entity behind it, when it differs from `name`." }),
  category: z.string().min(1).default("necessary").meta({ description: "Its consent category: `necessary` (no consent needed), `analytics`, or one the host configures." }),
  countries: z
    .array(z.string().regex(/^([A-Z]{2}|EU|EEA)$/, "an ISO 3166-1 alpha-2 code, EU or EEA"))
    .min(1)
    .meta({ description: "Where it stores or processes data: ISO 3166-1 alpha-2 codes (SE, US), or EU/EEA." }),
  domains: z
    .array(z.string().regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, "a host name, optionally *.example.com"))
    .optional()
    .meta({ description: "Domains the app contacts for it." }),
  purpose: localized,
  data: localized.optional().meta({ description: "Which personal data it gets." }),
  legalBasis: z.enum(["consent", "contract", "legitimateInterest", "legalObligation"]).optional(),
  transfer: localized.optional().meta({ description: "How transfers outside the EU/EEA are safeguarded." }),
  policyUrl: z.string().url().optional(),
  storage: z
    .array(
      z
        .object({
          name: z.string().min(1),
          kind: z.enum(["cookie", "localStorage", "sessionStorage", "indexedDB"]),
          purpose: localized,
          duration: localized,
        })
        .strict(),
    )
    .optional()
    .meta({ description: "Cookies and storage it sets in the browser." }),
};

const runtimeServiceFields = {
  description: localized.optional(),
  aspects: z
    .array(z.enum(SERVICE_ASPECTS))
    .min(1)
    .meta({ description: "What it can do: `media` (play, pause, seek), `music` (resolve musik: URIs), `catalogue` (search), `auth` (sign in and out)." }),
  iconName: iconName.optional(),
  hosts: z.array(z.string().min(1)).optional().meta({ description: "Web hosts whose links it plays as they are, e.g. `youtube.com`." }),
  schemes: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*:/, "a URI prefix such as `youtube:`")).optional().meta({ description: "URI prefixes it plays as they are." }),
  surface: z.string().url().optional().meta({ description: "An http(s) page that runs the service in an iframe (gondol's service protocol, docs/guide/playback.md)." }),
};

/**
 * A content type the app adds to the host's media library (../media/contentTypes.ts): what is
 * stored for its files, its name and icon, and how a file is recognised as one. defineApp's
 * `mediaPreviews` can attach the component that draws it.
 */
export const manifestMediaTypeSchema = z
  .object({
    kind: z
      .string()
      .regex(MEDIA_KIND_PATTERN, "lower-case letters, digits, - and _, starting with a letter, at most 40 characters")
      .meta({ description: "What the library stores for a file of this type (`media.kind`), e.g. `model3d`. Keep it stable." }),
    label: localized.meta({ description: "The name of one file of this type (\"3D model\")." }),
    plural: localized.optional().meta({ description: "The library filter's text (\"3D models\"); `label` when left out." }),
    iconName,
    mimeTypes: z
      .array(z.string().regex(MEDIA_MIME_PATTERN, "a MIME type such as `model/gltf-binary`, or a family such as `model/*`"))
      .optional()
      .meta({ description: "MIME types its files have, exact or a family (`model/*`)." }),
    extensions: z
      .array(z.string().regex(MEDIA_EXTENSION_PATTERN, "an extension without the dot, lower case, e.g. `glb`"))
      .optional()
      .meta({ description: "File extensions without the dot, for files and links whose MIME type says nothing." }),
    upload: z.boolean().optional().meta({ description: "Whether its files can be uploaded (default true)." }),
    link: z.boolean().optional().meta({ description: "Whether links to its files can be saved (default true)." }),
    order: z.number().optional().meta({ description: "Position in the library's filters and type list (ascending)." }),
    feature: id.optional().meta({ description: "The feature it goes with: a site that doesn't offer that feature doesn't get the type." }),
  })
  .strict()
  .refine((type) => (type.mimeTypes?.length ?? 0) + (type.extensions?.length ?? 0) > 0, {
    message: "needs at least one MIME type or extension",
  });

/**
 * A player the app brings (../playback/player.ts): its code is defineApp's `players` entry of the
 * same id, a class implementing the Player interface (usually extending BasePlayer).
 */
export const manifestPlayerSchema = z
  .object({
    id,
    name: z.union([z.string().min(1), localized]),
    iconName: iconName.optional(),
    exclusive: z.boolean().optional().meta({ description: "Whether it pauses (and is paused by) the other exclusive players; default true. A timer isn't exclusive." }),
    surface: z
      .enum(["move", "overlay", "none"])
      .optional()
      .meta({ description: "How its component goes from the page to Now playing and the dock: `move` (the element is moved; media keep playing), `overlay` (laid over the place; for iframes that must never reload) or `none` (nothing to show). Default `none`." }),
    showIdle: z.boolean().optional().meta({ description: "Whether the bar shows it while nothing plays (a loaded task)." }),
  })
  .strict();

/**
 * What a player plays (../playback/playables.ts): entities of some types, media library files of
 * some kinds, URIs with some schemes or links to some hosts. `player` can be another app's.
 */
export const manifestPlayableSchema = z
  .object({
    player: id.meta({ description: "The player's id (this app's `players` entry, or another app's)." }),
    entityTypes: z.array(z.string().min(1)).optional().meta({ description: "Entity types it plays (`episode`)." }),
    mediaKinds: z.array(z.string().regex(MEDIA_KIND_PATTERN)).optional().meta({ description: "Media library kinds it plays (`video`, `audio`)." }),
    schemes: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*:/, "a URI prefix such as `musik:`")).optional().meta({ description: "URI prefixes it plays (`musik:`)." }),
    hosts: z.array(z.string().min(1)).optional().meta({ description: "Web hosts whose links it plays (`youtube.com`)." }),
    order: z.number().optional().meta({ description: "Earlier declarations win (ascending); the default is 0." }),
  })
  .strict()
  .refine((p) => (p.entityTypes?.length ?? 0) + (p.mediaKinds?.length ?? 0) + (p.schemes?.length ?? 0) + (p.hosts?.length ?? 0) > 0, {
    message: "needs entityTypes, mediaKinds, schemes or hosts",
  });

/** An API key or other secret a resolver needs (`{{secret.<key>}}` in its requests); written only, never read back. */
export const manifestResolverSecretSchema = z
  .object({
    key: id.meta({ description: "Unique within the resolver; requests name it as `{{secret.<key>}}`." }),
    label: localized,
    description: localized.optional(),
    required: z.boolean().optional().meta({ description: "Whether resolving needs it (default false)." }),
  })
  .strict();

/**
 * An entity resolver the app brings (../resolvers/types.ts): it looks an entity up in an external
 * source through the entity's external URIs and ids (Wikidata, MusicBrainz, Discogs, …). Its code
 * is defineApp's `resolvers` entry of the same id, a class implementing EntityResolverService
 * (usually extending BaseEntityResolver). Users set one up (its `fields` and `secrets`) as an
 * `entity_resolvers` row from the app's settings; every run is an `entity_resolutions` row.
 */
export const manifestResolverConstraintSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-zA-Z0-9_]*$/, "a key such as publisher"),
    type: z.enum(["text", "range"]).meta({ description: "`text`: the result must contain one of the user's values; `range`: a number between the user's from and to." }),
    label: localized,
    description: localized.optional(),
    entityTypes: z.array(z.string().min(1)).optional().meta({ description: "The entity types it applies to; every type the resolver resolves when left out." }),
  })
  .strict();

/** An address a resolver can publish a delivery at, for the external source to fetch (../resolvers/delivery.ts). */
export const manifestResolverEndpointSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, "an id such as feed"),
    name: localized,
    description: localized.optional(),
    access: z.enum(["public", "protected"]).meta({ description: "`public`: anyone with the unguessable address reads it; `protected`: it also takes an access key the user makes and hands over." }),
  })
  .strict();

export const manifestResolverSchema = z
  .object({
    id,
    name: z.union([z.string().min(1), localized]),
    description: localized.optional(),
    iconName: iconName.optional(),
    entityTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "Entity types it resolves (`creator`, `release`); every type when left out." }),
    uriTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "External URI types it reads (the free-text `type` of an external URI, e.g. `Wikidata`), case-insensitive." }),
    uriPrefixes: z
      .array(z.string().regex(/^[a-z][a-z0-9+.-]*:\S*$/i, "a URI prefix such as `https://www.wikidata.org/`"))
      .optional()
      .meta({ description: "External URIs it reads, by prefix (`https://www.wikidata.org/wiki/`, `spotify:`)." }),
    idTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "External id types it reads (`isbn`, `isrc`, `upc`, …; a custom id by its label)." }),
    hosts: z
      .array(z.string().regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, "a host name, optionally *.example.com"))
      .meta({ description: "The HTTPS hosts its requests and transfers may go to; the server sends secrets nowhere else. Empty only for a resolver that doesn't resolve and only publishes at its own endpoints." }),
    resolves: z.boolean().optional().meta({ description: "False for a resolver that only delivers upstream: it has no \"Resolve…\"." }),
    fields: z
      .array(appSettingSchema)
      .optional()
      .meta({ description: "API fields the user fills in (a user agent, a language, a base URL, …), typed like app settings; `scope` is ignored." }),
    secrets: z.array(manifestResolverSecretSchema).optional().meta({ description: "API keys and other secrets, written only." }),
    related: z
      .array(z.string().regex(/^[a-z][a-z0-9_]*$/, "a relation name such as credit"))
      .optional()
      .meta({ description: "The relations its results list as `related` entities (`credit`: creators credited on the entity), which runs can sync." }),
    constraints: z
      .array(manifestResolverConstraintSchema)
      .optional()
      .meta({ description: "What the user can narrow its results by (a publisher, a label, a year range, …); results report matching `facets`." }),
    searchTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "Entity types its `search()` finds, shown on the search page for the user to import." }),
    syncTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "Entity types its `browse()` lists within the user's constraints, which a bulk sync imports (by hand or on a schedule)." }),
    deliveryTypes: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "Entity types it delivers upstream, with their media files: its `deliver()` transfers them to the source, or they are published at one of its `endpoints`." }),
    endpoints: z
      .array(manifestResolverEndpointSchema)
      .optional()
      .meta({ description: "Public or protected addresses a delivery can be published at, for the source to fetch." }),
    order: z.number().optional().meta({ description: "Position among the resolvers (ascending)." }),
  })
  .strict();

/** A service used for privacy reporting, runtime capabilities, or both. */
export const manifestServiceSchema = z.union([
  z.object({ ...serviceIdentity, ...privacyServiceFields }).strict(),
  z.object({ ...serviceIdentity, ...runtimeServiceFields }).strict(),
  z.object({ ...serviceIdentity, ...privacyServiceFields, ...runtimeServiceFields }).strict(),
]);

const componentId = z.string().regex(/^[A-Za-z0-9][\w-]*$/, "letters, digits, - and _ only");

/**
 * A setting of a view component (customize/components.ts), edited in the element's settings sheet:
 * text, a number, a switch, a choice, or entities picked with the EntityPicker (`entity`, a spacify:
 * URI or several).
 */
export const manifestComponentPropSchema = z
  .object({
    key: z.string().regex(/^[A-Za-z][\w]*$/, "letters, digits and _ only"),
    type: z.enum(["text", "longText", "number", "checkbox", "select", "entity"]),
    label: localized,
    description: localized.optional(),
    required: z.boolean().optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    options: z
      .array(z.object({ value: z.string(), label: localized }).strict())
      .optional()
      .meta({ description: "The choices of a `select`." }),
    entityTypes: z.array(z.string()).optional().meta({ description: "For `entity`: the types that can be picked (default any)." }),
    multiple: z.boolean().optional().meta({ description: "For `entity`: several entities, a list of URIs." }),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .strict();

/**
 * A component users can place in customizable views ("Add element"): its code is defineApp's
 * `components`, by id. Its id in layouts is `<app>.<id>`.
 */
export const manifestComponentSchema = z
  .object({
    id: componentId,
    name: localized,
    description: localized.optional(),
    iconName: iconName.optional(),
    feature: id.optional().meta({ description: "The feature it belongs to (sites and app activation); default the app's defaultFeatureId." }),
    views: z
      .array(z.string().min(1))
      .optional()
      .meta({ description: "The views it can be placed in: ids, or prefixes ending in `*` (`entity:*`). Default every view." }),
    props: z.array(manifestComponentPropSchema).optional(),
    order: z.number().optional().meta({ description: "Position in the Add element picker (ascending)." }),
  })
  .strict();

/** An element of a declared view: a component (this app's `id`, or another's `<app>.<id>`) with its settings. */
export const manifestViewElementSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][\w.:-]*$/, "letters, digits, -, _, . and : only"),
    component: z.string().min(1),
    title: localized.optional(),
    props: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/**
 * A view the app declares as data: elements made of components, which users customize like any
 * view and can start a custom view from. Its id is `<app>.<id>`.
 */
export const manifestViewSchema = z
  .object({
    id: componentId,
    name: localized,
    description: localized.optional(),
    iconName: iconName.optional(),
    feature: id.optional(),
    elements: z.array(manifestViewElementSchema).min(1),
  })
  .strict();

export const appManifestSchema = z
  .object({
    $schema: z.string().optional(),
    id,
    slug: id,
    name: localized,
    description: localized,
    iconName,
    defaultFeatureId: id,
    dependencies: z.array(id).default([]).meta({ description: "Apps this one needs; they are built and enabled with it." }),
    defaultActive: z.boolean().optional().meta({ description: "Whether it is on before the user switches it (default true)." }),
    ...capability,
    features: z.array(manifestFeatureSchema).min(1),
    entities: z.record(z.string(), manifestEntitySchema).optional(),
    staticPaths: z
      .array(appPath)
      .optional()
      .meta({ description: "Static sub-routes under a list that are never a row's key (/calendar/events)." }),
    uuidPaths: z
      .array(appPath)
      .optional()
      .meta({ description: "Path prefixes whose uuids stay uuids (a person's id), not swapped for slugs." }),
    menuAspects: z
      .record(z.string(), z.array(z.enum(SITE_ASPECTS)))
      .optional()
      .meta({ description: "The aspect of the app's ActionMenu items by key, for keys gondol doesn't know." }),
    settings: appSettingsSchema.optional(),
    services: z
      .array(manifestServiceSchema)
      .optional()
      .meta({ description: "Third-party services the app uses that store or process personal data, for cookie consent and the privacy policy." }),
    mediaTypes: z
      .array(manifestMediaTypeSchema)
      .optional()
      .meta({ description: "Content types the app adds to the host's media library: images, videos, audio and PDFs are the host's; 3D models, subtitles, fonts, … can be an app's." }),
    players: z
      .array(manifestPlayerSchema)
      .optional()
      .meta({ description: "Players the app brings (code in defineApp's `players`): what plays its entities and files, in the page, the bar, the dock and Now playing." }),
    playables: z
      .array(manifestPlayableSchema)
      .optional()
      .meta({ description: "What players play: entity types, media library kinds, URI schemes and web hosts, each to a player (this app's or another's)." }),
    resolvers: z
      .array(manifestResolverSchema)
      .optional()
      .meta({ description: "Entity resolvers the app brings (code in defineApp's `resolvers`): what looks its entities up in external sources through their external URIs and ids." }),
    api: appApiSchema.optional(),
    functions: appFunctionsSchema.optional(),
    mcp: appMcpSchema.optional(),
    components: z
      .array(manifestComponentSchema)
      .optional()
      .meta({ description: "Components users can place in customizable views (code in defineApp's `components`)." }),
    views: z
      .array(manifestViewSchema)
      .optional()
      .meta({ description: "Views made of components, declared as data; users customize them and start custom views from them." }),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const componentIds = new Set<string>();
    for (const [index, component] of (manifest.components ?? []).entries()) {
      if (componentIds.has(component.id)) ctx.addIssue({ code: "custom", path: ["components", index, "id"], message: `duplicate component id "${component.id}"` });
      componentIds.add(component.id);
      if (component.feature && !manifest.features.some((f) => f.id === component.feature)) {
        ctx.addIssue({ code: "custom", path: ["components", index, "feature"], message: `no feature "${component.feature}"` });
      }
    }
    for (const [index, view] of (manifest.views ?? []).entries()) {
      for (const [e, element] of view.elements.entries()) {
        if (!element.component.includes(".") && !componentIds.has(element.component)) {
          ctx.addIssue({ code: "custom", path: ["views", index, "elements", e, "component"], message: `no component "${element.component}" in this app` });
        }
      }
    }
    const features = new Set<string>();
    const actions = new Set<string>();
    const createKeys = new Set<string>();
    for (const [index, feature] of manifest.features.entries()) {
      if (features.has(feature.id)) ctx.addIssue({ code: "custom", path: ["features", index, "id"], message: `duplicate feature id "${feature.id}"` });
      features.add(feature.id);
      for (const [a, action] of (feature.actions ?? []).entries()) {
        if (actions.has(action.id)) ctx.addIssue({ code: "custom", path: ["features", index, "actions", a, "id"], message: `duplicate action id "${action.id}"` });
        actions.add(action.id);
      }
      for (const [c, item] of (feature.create ?? []).entries()) {
        if (createKeys.has(item.key)) ctx.addIssue({ code: "custom", path: ["features", index, "create", c, "key"], message: `duplicate create key "${item.key}"` });
        createKeys.add(item.key);
      }
    }
    if (!features.has(manifest.defaultFeatureId)) {
      ctx.addIssue({ code: "custom", path: ["defaultFeatureId"], message: `no feature "${manifest.defaultFeatureId}"` });
    }
    for (const problem of manifest.settings ? settingsProblems(manifest.settings) : []) {
      ctx.addIssue({ code: "custom", path: ["settings", ...problem.path], message: problem.message });
    }
    for (const [index, tool] of (manifest.mcp?.tools ?? []).entries()) {
      if (tool.function && !manifest.functions?.[tool.function]) {
        ctx.addIssue({ code: "custom", path: ["mcp", "tools", index, "function"], message: `no function "${tool.function}" in this app` });
      }
    }
    const services = new Set<string>();
    for (const [index, service] of (manifest.services ?? []).entries()) {
      if (services.has(service.id)) ctx.addIssue({ code: "custom", path: ["services", index, "id"], message: `duplicate service id "${service.id}"` });
      services.add(service.id);
    }
    const players = new Set<string>();
    for (const [index, player] of (manifest.players ?? []).entries()) {
      if (players.has(player.id)) ctx.addIssue({ code: "custom", path: ["players", index, "id"], message: `duplicate player id "${player.id}"` });
      players.add(player.id);
    }
    const resolvers = new Set<string>();
    for (const [index, resolver] of (manifest.resolvers ?? []).entries()) {
      if (resolvers.has(resolver.id)) ctx.addIssue({ code: "custom", path: ["resolvers", index, "id"], message: `duplicate resolver id "${resolver.id}"` });
      resolvers.add(resolver.id);
      const keys = new Set<string>();
      for (const [f, field] of (resolver.fields ?? []).entries()) {
        if (keys.has(field.key)) ctx.addIssue({ code: "custom", path: ["resolvers", index, "fields", f, "key"], message: `duplicate field key "${field.key}"` });
        keys.add(field.key);
      }
      const endpoints = new Set<string>();
      for (const [e, endpoint] of (resolver.endpoints ?? []).entries()) {
        if (endpoints.has(endpoint.id)) ctx.addIssue({ code: "custom", path: ["resolvers", index, "endpoints", e, "id"], message: `duplicate endpoint id "${endpoint.id}"` });
        endpoints.add(endpoint.id);
      }
      if (resolver.endpoints?.length && !resolver.deliveryTypes?.length) ctx.addIssue({ code: "custom", path: ["resolvers", index, "endpoints"], message: "endpoints need deliveryTypes" });
      if (!resolver.hosts.length && (resolver.resolves !== false || !resolver.endpoints?.length)) {
        ctx.addIssue({ code: "custom", path: ["resolvers", index, "hosts"], message: "needs a host, unless it only publishes at endpoints (resolves: false)" });
      }
      const constraints = new Set<string>();
      for (const [c, constraint] of (resolver.constraints ?? []).entries()) {
        if (constraints.has(constraint.key)) ctx.addIssue({ code: "custom", path: ["resolvers", index, "constraints", c, "key"], message: `duplicate constraint key "${constraint.key}"` });
        constraints.add(constraint.key);
      }
      const secrets = new Set<string>();
      for (const [k, secret] of (resolver.secrets ?? []).entries()) {
        if (secrets.has(secret.key)) ctx.addIssue({ code: "custom", path: ["resolvers", index, "secrets", k, "key"], message: `duplicate secret key "${secret.key}"` });
        secrets.add(secret.key);
      }
    }
    const mediaKinds = new Set<string>();
    for (const [index, type] of (manifest.mediaTypes ?? []).entries()) {
      if (mediaKinds.has(type.kind)) ctx.addIssue({ code: "custom", path: ["mediaTypes", index, "kind"], message: `duplicate media kind "${type.kind}"` });
      mediaKinds.add(type.kind);
      if (type.feature && !features.has(type.feature)) ctx.addIssue({ code: "custom", path: ["mediaTypes", index, "feature"], message: `no feature "${type.feature}"` });
    }
    if (manifest.dependencies.includes(manifest.id)) {
      ctx.addIssue({ code: "custom", path: ["dependencies"], message: "an app can't depend on itself" });
    }
    for (const [index, feature] of manifest.features.entries()) {
      for (const [c, item] of (feature.create ?? []).entries()) {
        if (item.action && !actions.has(item.action)) {
          ctx.addIssue({ code: "custom", path: ["features", index, "create", c, "action"], message: `no action "${item.action}" in this app` });
        }
      }
    }
  });

/** An app's manifest.json, as validated (appManifestSchema). */
export type AppManifest = z.infer<typeof appManifestSchema>;
export type AppManifestFeature = AppManifest["features"][number];
export type ManifestAction = z.infer<typeof manifestActionSchema>;
export type ManifestCreateItem = z.infer<typeof manifestCreateItemSchema>;
export type ManifestBrowseTile = z.infer<typeof manifestBrowseTileSchema>;
export type ManifestNavItem = z.infer<typeof manifestNavItemSchema>;
export type ManifestEntity = z.infer<typeof manifestEntitySchema>;
export type ManifestEntitySource = z.infer<typeof manifestEntitySourceSchema>;
export type ManifestService = z.infer<typeof manifestServiceSchema>;
export type ManifestMediaTypeEntry = z.infer<typeof manifestMediaTypeSchema>;
export type ManifestPlayer = z.infer<typeof manifestPlayerSchema>;
export type ManifestPlayable = z.infer<typeof manifestPlayableSchema>;
export type ManifestResolver = z.infer<typeof manifestResolverSchema>;
export type ManifestResolverConstraint = z.infer<typeof manifestResolverConstraintSchema>;
export type ManifestResolverSecret = z.infer<typeof manifestResolverSecretSchema>;
export type ManifestResolverEndpoint = z.infer<typeof manifestResolverEndpointSchema>;
export type ManifestComponent = z.infer<typeof manifestComponentSchema>;
export type ManifestComponentProp = z.infer<typeof manifestComponentPropSchema>;
export type ManifestView = z.infer<typeof manifestViewSchema>;

/** Validates a manifest.json, throwing an error that names the app and every problem. */
export function parseManifest(json: unknown): AppManifest {
  const result = appManifestSchema.safeParse(json);
  if (result.success) return result.data;
  const appId = typeof json === "object" && json && "id" in json ? String((json as { id: unknown }).id) : "?";
  const problems = result.error.issues.map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`).join("\n");
  throw new Error(`Invalid manifest.json of app "${appId}":\n${problems}`);
}
