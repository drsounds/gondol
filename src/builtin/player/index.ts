import { defineApp, lazyWidget } from "../../apps/defineApp";
import { playback } from "../../playback/coordinator";
import { playerHost } from "../../playback/playerHost";
import { PlayerHostSync, PlayerStage } from "../../playback/PlayerStage";
import manifest from "./manifest.json";
import { PlaybackHost } from "./components/PlaybackHost";
import { MusicPlayer } from "./models/musicPlayer";
import { toggleNowPlaying } from "./models/nowPlaying";

/**
 * The player app, built into gondol: the player views of the player host (playback/playerHost.ts)
 * and Bungalow's multi-service playback as its `music` player. Every app's players (manifest
 * `players` and `playables`) show in its views: the player bar (bottom), Now playing (the
 * full-screen player, always mounted and shown with visibility), the dock at the bottom of the
 * desktop menu where the shown player's component runs, and the stage that keeps every player's
 * component mounted while the host moves it between the page, Now playing, the dock and out of
 * sight. The music player plays musik: URIs, links and entities (playbackHostHook) through the
 * services other apps bring (the yt-music-service app's YouTube, any app's manifest `services`),
 * resolving each item at play time and asking "Play with…" the first time (playback/coordinator.ts). `/music-services` lists the services and the accounts they're signed
 * in with (`external_service_accounts`); `playback_resolutions` keeps the "always" choices.
 *
 * Switch it on like the others: `configureGondol({ apps: [...apps, playerApp, ytMusicServiceApp] })`.
 * Its tables are in docs/guide/playback.md.
 */
const hasQueue = () => playerHost.hasSession();

export const playerApp = defineApp({
  manifest,
  pages: {
    "music-services": () => import("./features/music-services/src/pages/MusicServicesPage").then((m) => m.MusicServicesPage),
  },
  actions: {
    // While nothing is in the queue the keys stay the page's (Space scrolls, Shift+→ selects).
    "player.toggle": { perform: () => playerHost.toggle(), when: hasQueue },
    "player.next": { perform: () => playerHost.next(), when: hasQueue },
    "player.previous": { perform: () => playerHost.previous(), when: hasQueue },
    "player.seekForward": { perform: () => playerHost.seekBy(5000), when: hasQueue },
    "player.seekBack": { perform: () => playerHost.seekBy(-5000), when: hasQueue },
    "player.volumeUp": () => playerHost.setVolume((playerHost.shown()?.getState().volume ?? 0) + 0.1),
    "player.volumeDown": () => playerHost.setVolume((playerHost.shown()?.getState().volume ?? 0) - 0.1),
    "player.mute": () => playerHost.toggleMute(),
    "player.shuffle": () => playerHost.toggleShuffle(),
    "player.repeat": () => playerHost.cycleRepeat(),
    "player.nowPlaying": { perform: () => toggleNowPlaying(), when: hasQueue },
    "player.playWith": { perform: () => void playback.playWith(), when: () => playback.getSnapshot().queue.length > 0 },
  },
  players: {
    music: (definition) => new MusicPlayer(definition),
  },
  widgets: {
    Providers: [PlaybackHost, PlayerHostSync],
    bottomWidgets: [lazyWidget(() => import("./components/PlayerBar").then((m) => m.PlayerBar))],
    sidebarBottomWidgets: [lazyWidget(() => import("./components/ServiceDock").then((m) => m.ServiceDock))],
    overlayWidgets: [
      // The stage first: it keeps every player's component, which the host then moves to the
      // slots in Now playing, the dock and pages.
      PlayerStage,
      lazyWidget(() => import("./components/NowPlayingView").then((m) => m.NowPlayingView)),
      lazyWidget(() => import("./components/PlayWithSheet").then((m) => m.PlayWithSheet)),
    ],
  },
});

export default playerApp;
