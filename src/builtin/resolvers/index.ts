import { answer } from "../../apps/contributions";
import { defineApp, lazyWidget } from "../../apps/defineApp";
import { searchSectionsHook } from "../../apps/shellHooks";
import manifest from "./manifest.json";

const ExternalResults = lazyWidget(() => import("./components/ExternalResults").then((m) => m.ExternalResults));
const ResolverSyncRunner = lazyWidget(() => import("./components/ResolverSyncRunner").then((m) => m.ResolverSyncRunner));
const ResolveSheetHost = lazyWidget(() => import("./components/ResolveSheet").then((m) => m.ResolveSheetHost));
const DeliverSheetHost = lazyWidget(() => import("./components/DeliverSheet").then((m) => m.DeliverSheetHost));

/**
 * The resolvers app, built into gondol: where the user sets up the entity resolvers other apps
 * bring (their manifests' `resolvers`, code in defineApp's `resolvers`; see gondol/resolvers and
 * docs/guide/resolvers.md) and sees every run.
 *
 * - `/entity-resolvers` lists the user's `entity_resolvers` (a resolver kind, a name, its API
 *   fields and its write-only API keys); `/entity-resolvers/new` and `/entity-resolvers/<key>/edit`
 *   are the routed sheets. Each app's settings (AppSettingsPanel) lists its own resolvers too.
 * - "Resolve…" in an entity's "⋯" menu (ActionMenu adds it while a resolver runs on the type)
 *   opens a sheet that runs them on the entity's external URIs and ids and shows its history.
 * - `/search` also lists what resolvers with a `search()` find in their sources, to import.
 * - `/entity-resolutions` is the history: every `entity_resolutions` row, with its revision and
 *   what changed.
 * - A resolver with `syncTypes` and conditions set bulk syncs everything that meets them, by hand or
 *   on a schedule (gondol/resolvers/sync); the app runs the queued syncs when no server does.
 *
 * - A resolver with `deliveryTypes` delivers entities upstream with their media files ("Deliver…"):
 *   transferred to its source, or published at its public or protected endpoints, which the
 *   `entity-delivery` edge function serves. `/entity-deliveries` lists every `entity_deliveries` row
 *   (gondol/resolvers/delivery).
 *
 * Requests go through the `entity-resolver` edge function (`gondol-api --builtin resolvers
 * --functions …` writes it), which adds the secrets and only calls the hosts a manifest declares.
 * The host answers `useExternalRefs` (registerEntityExtensions) with the entities' external ids and
 * URIs. Switch it on like the others: `gondolApps({ builtin: ["resolvers"] })`.
 */
export const resolversApp = defineApp({
  manifest,
  pages: {
    resolvers: () => import("./features/resolvers/src/pages/EntityResolversPage").then((m) => m.EntityResolversPage),
    resolutions: () => import("./features/resolutions/src/pages/EntityResolutionsPage").then((m) => m.EntityResolutionsPage),
    deliveries: () => import("./features/deliveries/src/pages/EntityDeliveriesPage").then((m) => m.EntityDeliveriesPage),
  },
  widgets: {
    // The "Resolve…" and "Deliver…" sheets, opened from any entity's "⋯" menu, and the runner of bulk syncs.
    overlayWidgets: [ResolveSheetHost, DeliverSheetHost, ResolverSyncRunner],
  },
  // What the user's resolvers find in their sources, under the search page's results.
  resolutions: [answer(searchSectionsHook, { id: "resolvers.external", Component: ExternalResults })],
});

export default resolversApp;
