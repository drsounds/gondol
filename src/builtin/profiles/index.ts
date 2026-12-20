import { defineApp } from "../../apps/defineApp";
import manifest from "./manifest.json";

/**
 * The profiles app, built into gondol: optional public or private user profiles (`profiles`: a
 * username, a display name, a bio, a round profile image and a header image). A profile's
 * address is `<scheme>:user:<id>` and `/user/<username>`; following someone is saving their
 * profile to the library, and followers, following and playlists can each be kept private.
 * A site turns profiles on or off with the apps it offers (`sites.enabled_apps`).
 *
 * It needs the library and playlists apps: `gondolApps({ builtin: ["library", "playlists", "profiles"] })`.
 * Its tables and functions are in docs/guide/profiles.md.
 */
export const profilesApp = defineApp({
  manifest,
  pages: {
    profiles: () => import("./features/profiles/src/pages/ProfilesPage").then((m) => m.ProfilesPage),
  },
});

export default profilesApp;
