# The profiles app

Gondol's `profiles` app gives users an optional public or private profile: a unique **username**, a
display name, a bio, a round profile image and a header image. It depends on the
[library](./library.md) and [playlists](./playlists.md) apps.

```ts
import { profilesApp } from "gondol/builtin/profiles";
configureGondol({ apps: [...myApps, libraryApp, playlistsApp, profilesApp] });
```

**Per site.** A site turns profiles on or off like any app, with the apps it offers
(`sites.enabled_apps`); a site without the app has no `/profiles` and no `/user/<username>`.

## Pages

| Path | |
| --- | --- |
| `/profiles` | The profiles visible to the user, and "My profile" / "Create my profile". |
| `/profiles/<username>` (publicly `/user/<username>`) | The profile: `EntityHeader` with the header image behind a round profile image, follower and following counts, Follow, the bio and the user's playlists. |
| `/profiles/<username>/followers`, `/following` | Those lists. |
| `/profiles/new`, `/profiles/<username>/edit` | The sheet: username, name, bio, images, public or private, and what is shown. |

The entity type is `user` (`<scheme>:user:<id>`); a profile's `id` is its account's id, so the URI is
the same one streams use for the subject. Addresses use the username as slug.

## Following

Following someone is saving their profile to the library (`saved_items`), so the Follow button,
the toolbar's like and "Save to library" in a row menu are the same thing, and the people you follow
are in Your Library. Followers are the accounts that saved the URI; following are the profiles an
account saved. A private profile can't be followed.

## Privacy

`profiles.is_public` decides whether others can find and open the profile at all (a private one is
only visible to its owner). Each of `show_followers`, `show_following` and `show_playlists` hides
that part from everyone else (the counts too); the owner always sees everything. Another user's
images, counts, lists and playlists are read through SECURITY DEFINER functions that apply these:

- `profile_page(p_key, p_prefix)` → jsonb (profile, avatar/header locations, counts, `own`)
- `profile_people(p_key, p_kind, p_prefix)` → jsonb list of followers or following
- `profile_playlists(p_key)` → the playlists to show

`p_prefix` is `<scheme>:user:`. The host's migration creates the table (RLS: select own or public;
write own), these functions, and adds the type to search (`search_entities()`).
