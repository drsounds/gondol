# Playback and music services

Gondol plays music through **music services**, apps that each bring one service (YouTube first),
with the multi-service architecture of [Bungalow](https://github.com/drsounds/bungalow): items are
named by what they are (`musik:` URIs, by ISRC or by title and artist), every music service is asked
what it has for them, and the user picks, once or for good, which match plays ("Play with…").

Two apps do this:

- `player` (`gondol/builtin/player`): the player bar along the bottom, the **service dock** at the
  bottom of the desktop menu (the active service's own player, like the album art in early Spotify),
  **Now playing** (full screen, with the queue), "Play with…", the Music services page
  (`/music-services`) and the playback shortcuts. It owns the entity type `external_service_account`.
- `yt-music-service` (`gondol/builtin/yt-music-service`, depends on `player`): YouTube as a music
  service. It plays YouTube links and finds candidates for musik: items with the `yt-music-service`
  edge function (the YouTube Data API with the user's own key, else YouTube's search page).

```ts
import { playerApp } from "gondol/builtin/player";
import { ytMusicServiceApp } from "gondol/builtin/yt-music-service";
configureGondol({ apps: [...myApps, playerApp, ytMusicServiceApp] });
// or: gondolApps({ dir: "apps", builtin: ["player", "yt-music-service"] });
```

`gondol-api --builtin …,yt-music-service --functions supabase/functions` copies the edge function.

## Services, aspects and concepts

Bungalow's service architecture is part of the apps framework (`gondol/services/*`):

| Bungalow | Gondol |
| --- | --- |
| `Aspect`, `AspectManager` | `Aspect` (`{ id, name }`) and `AspectManager<T>` (`services/aspect.ts`): a registry with `register`, `get`, `all` and `subscribe`. |
| `Service`, lifecycle | `Service` (`services/service.ts`): an aspect with `aspects` (what it implements), `appId` and `onCreate`/`onStart`/`onStop`/`onDestroy`. |
| `ServiceManager.getServices(aspect)` | `serviceManager.getServices(musicAspect)`; in components `useServices(aspect)` and `useServicesList()` (`services/ConceptsHost.tsx`). |
| `Concept`, `ConceptContext` | An app's `concept` (`onActivate(context)` / `onDeactivate()`), and its `services`. `ConceptManager` activates them while the app is on and unregisters everything it added when it goes off. |
| `Feature`, `FeatureManager` | App features, also registered in `featureManager` as `<app>.<feature>`. |

A service aspect is a typed token: `defineServiceAspect<MusicService>("music")`. The playback ones
(`gondol/playback/types`) are `media` (play, pause, seek, `loadUri`, events, an optional player
surface), `music` (`findCandidates(request)`, then load by URI, ISRC or title and artist), `auth`
(`login`, `logout`, `getAccount`) and `catalogue` (`search`).

An app declares its services in its manifest and implements them in `defineApp`:

```json
{
  "services": [
    {
      "id": "youtube",
      "name": "YouTube",
      "aspects": ["media", "music", "auth"],
      "hosts": ["youtube.com", "youtu.be"],
      "schemes": ["youtube:"]
    }
  ]
}
```

```ts
export const myApp = defineApp({
  manifest,
  services: { youtube: (definition) => new YouTubeService(definition) },
});
```

`BaseMediaService` (`gondol/playback/support`) does the listener bookkeeping and `canPlayUri` from
`hosts` and `schemes`. A service with a `surface` URL in its manifest and no implementation runs in
an iframe of that page, the way apps ran in early Spotify: gondol drives it over `postMessage`
(`gondol/playback/surfaceService`, which documents the messages: `load`, `play`, `seek`,
`findCandidates`, `login`, … and `state`, `position`, `track`, `session`, … back).

## musik: URIs

`gondol/playback/musikUri` ports Bungalow's RFC-0002 URIs: `musik:isrc:<ISRC>`,
`musik:artist:<artist>:release:<release>[:track:<n>]:name:<name>`, `musik:track?name=…&artist_name=…`,
and identities of works (`iswc`), releases (`upc`), artists (`isni`, `ipi`, `artist`) and facets
(`genre`, `mood`). `parseMusikUri`, `formatMusikUri`, `musikLabel` and `isPlayableMusikUri` are the
helpers; old `spacify:recording:isrc:` URIs parse too. Recordings (an ISRC or a name) play; the
others are kept and shown but aren't one playable item.

## The coordinator

`playback` (`gondol/playback/coordinator`) is Bungalow's `PlaybackCoordinator`: one queue, one
active service, one snapshot (`usePlayback()`, `usePlaybackSelector()`).

1. `requestFor(uri)` turns a URI into a `PlayRequest`: musik: by its identity, a link a service
   plays as it is, else whatever the host answers to `playbackHostHook` (`toPlayRequest(uri)`, for
   its own entities: a recording with an ISRC).
2. Playing an item asks the service that plays it as it is, else the saved choice, else every music
   service (`gatherMatches`). One match plays; several open "Play with…" when the user pressed play,
   and the first plays when the queue moves on by itself.
3. "Always play this with this match" saves the choice (`playback_resolutions`), so the item plays
   straight away next time; "Play with…" in the bar or Now playing changes it.

`playQueue(requests, index, context)`, `enqueue(requests, next)`, `playAt`, `toggle`, `next`,
`previous`, `seek`, `seekBy`, `setVolume`, `toggleMute`, `toggleShuffle` and `cycleRepeat` drive it.

Hosts can also answer `playbackHostHook.relatedUris(uri)` with related entity URIs. Playback follows
these relations recursively, including registered players, and stops on cycles. For a media asset
whose player matches a `mediaKinds` declaration, return a `PlayItem` with its URI, title, `mediaKind`
and any player-specific `data` instead of a bare URI. Gondol does not own the host's media library,
so the host supplies those asset relationships and metadata.
Playlist queues currently contain music-service requests; a player-backed media item starts on its
own rather than joining that queue.

## Players and playables

Music is one **player** among others. Any app can bring players, for its own entities and for any
media library kind, and the player app's bar, dock and Now playing show whichever is active. An app
declares them in its manifest:

```json
{
  "players": [
    { "id": "content", "name": { "en": "Play", "sv": "Play" }, "iconName": "tv", "surface": "move" }
  ],
  "playables": [
    { "player": "content", "entityTypes": ["episode", "segment", "video", "recording"] },
    { "player": "content", "mediaKinds": ["video", "audio"] }
  ]
}
```

- `players[]`: `id` (unique across apps), `name`, `iconName`, `exclusive` (default true: players
  with sound pause each other; a timer sets false), `surface` (how its component gets around: `move`,
  `overlay` or `none`, see below) and `showIdle` (the bar shows it while nothing plays, when it has
  an item loaded, like a paused task).
- `playables[]`: a `player` (this app's or another's: the yt-music-service app declares YouTube's
  hosts for the player app's `music` player) and any of `entityTypes`, `mediaKinds`, `schemes` and
  `hosts`. The first match wins, by `order` (ascending), then registration order; when none matches,
  every player's `canPlay(uri)` is asked.

The code is a class implementing `Player` (`gondol/playback/player`), usually extending
`BasePlayer`, which has a default for every virtual function but `load`:

```ts
import { BasePlayer, type LoadOptions, type PlayItem } from "gondol/playback/player";

class ContentPlayer extends BasePlayer {
  capabilities = { seek: true, next: false, previous: true, volume: true, shuffle: false, repeat: false };
  readonly Component = ContentPlayerView; // the video, mounted once and moved around

  async resolve(uri: string) { /* look the entity up: title, image, file */ }
  load(item: PlayItem, options: LoadOptions) { this.setState({ item, status: options.autoPlay === false ? "paused" : "loading" }); }
  play() { this.media?.play(); }
  pause() { this.media?.pause(); }
  seek(ms: number) { if (this.media) this.media.currentTime = ms / 1000; }
}

defineApp({ manifest, pages, players: { content: (definition) => new ContentPlayer(definition) } });
// A bundle built by hand: resolutions: playerResolutions(manifest.id, manifest.players, manifest.playables, { content: … })
```

| Virtual function | Default (`BasePlayer`) | Called when |
| --- | --- | --- |
| `resolve(uri, hint)` | `{ uri, title }` | Playing by URI: turn it into a `PlayItem` (title, subtitle, image, `path`, `data`). |
| `load(item, { autoPlay, startMs })` | (required) | Playing, or cueing (`autoPlay: false`, a page showing its player before it plays). |
| `play`, `pause`, `stop`, `seek(ms)` | no-op, `stop` pauses | The transport, the keys, the bar. |
| `setVolume`, `toggleMute`, `next`, `previous`, `toggleShuffle`, `cycleRepeat` | state only, `previous` seeks to 0 | Shown per `capabilities`. |
| `canPlay(uri)` | none | No declaration matched (music: links its services play). |
| `statusLine(t)` | none | The line under the title ("Playing on YouTube"). |
| `onActivate()` | no-op | It became the active player. |
| `onDeactivate(next)` | exclusive players pause | Another one became active. |
| `onPlaceChanged(place)` | no-op | Its component moved (`page`, `stage`, `dock`, `hidden`). |
| `onDestroy()` | `stop()` | Its app went off. |

A player tells the host what happens with `setState({ status, item, positionMs, durationMs, … })`;
one that starts playing by itself (a playlist's button, a timer started on another device) becomes
the active one. Its own components, all optional: `Component` (what it shows), `Bar` (replaces the
generic bar), `BarExtras` (buttons in it, "Play with…"), `NowPlaying` (replaces Now playing; always
mounted, shown while `open`), `NowPlayingAside` (the queue) and `DockExtras` (an account).

Anywhere else: `playerHost.play(uriOrItem, options)` (`gondol/playback/playerHost`), `playerHost.canPlay(uri)`,
the transport (`toggle`, `next`, `seekBy`, …, on the shown player), `seekItem(uri, ms)`, and in
components `usePlayerHost()`, `useShownPlayer()` and `usePlayerState(player)` (`gondol/playback/PlayerStage`).

## Where the player is

A player with a component gets **one element** for its life, which the player stage (the player
app's overlay widget) renders the component into with a portal, so React never remounts it. The
host puts that element in the best place there is:

1. Now playing's stage, while it's open and the player is the one shown,
2. the page slot for its item: `<PlayerSlot item={…} autoPlay/>` on the entity's page,
3. the dock at the bottom of the desktop menu, while it's the one shown,
4. else a hidden parking layer, where it keeps playing out of sight (the phone, with the bar).

So leaving an episode's page while it plays hands the video to the dock (desktop) or the parking
layer (phones, where the bar is a mini player and Now playing's stage shows it), and coming back
to the page puts it back in the page, never interrupted. `move` players' elements are moved, in the
same task as the slot's ref callback (a media element moved within one task doesn't pause), with
`moveBefore` where the browser has it, which keeps even iframes alive. `overlay` players (music,
for YouTube's iframe) stay in the fixed layer and are laid over their place each frame, clipped to
the scrolling area. `PlayerSlot` cues the item when its player is free, so the page shows the real
player before it plays, and shows a poster with a play button while the player plays something else.
Where many slots share a view (a board of cards), pass `cue={false}`: each shows its poster and play
button until it is played.

Now playing is always mounted and shown with `visibility` (and `inert`), never by mounting it, for
the same reason.

## Accounts and sessions

A service that signs in implements `auth`. Its sessions are `external_service_accounts` rows
(spacify type `external_service_account`, private to their owner, never shared with a workspace):
`service_id`, `name`, `external_id`, `image_url`, `status` (`signed_in`/`signed_out`, one signed-in
account per service), `signed_in_at`, `signed_out_at` and `has_secret`. A token or API key goes
through `set_external_service_account_secret(p_account_id, p_secret)` into
`external_service_account_secrets`, which only edge functions read with the service role. The Music
services page signs services in and out (`/music-services/<service>/sign-in`) and lists the accounts
(`/music-services/accounts/new`, `/music-services/accounts/<key>/edit`).

The host's database needs these tables, `playback_resolutions` (`user_id`, `request_key`,
`service_id`, `candidate_uri`, `title`, `artist`, `by_isrc`; unique per user and key) and, for
playlists, `musik:` allowed in `playlist_items.uri`.

## Shortcuts

Like Spotify's web player: Space plays or pauses, Alt+Shift+→/← next and previous, Shift+→/← seeks
5 s, Alt+Shift+↑/↓ volume, Alt+Shift+M mutes, Alt+S shuffle, Alt+R repeat, Alt+Shift+R opens Now
playing and Alt+Shift+P "Play with…". They are palette actions, listed in the shortcuts help (`?`).
