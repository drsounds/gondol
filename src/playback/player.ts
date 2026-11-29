import type { ComponentType } from "react";
import type { Translate } from "../i18n/i18n";
import type { PlaybackState } from "./types";

/**
 * Players: the app-pluggable side of playback. An app declares the players it brings in its
 * manifest (`players`) and what they play (`playables`: entity types, media library kinds, URI
 * schemes and web hosts), and implements each one as a class with the virtual functions below,
 * usually by extending {@link BasePlayer}. The player host (./playerHost.ts) keeps one session per
 * player, makes one of them the active one (the bar, the dock and Now playing show it), and moves
 * the player's own component between the page it was started on, Now playing, the desktop menu's
 * dock and a hidden parking place, so a video keeps playing, uninterrupted, when the user leaves
 * its page and is back on the page when they return.
 *
 * Gondol's own players: `music` (the player app: musik: URIs, links and entities through the music
 * services, YouTube's among them). Hosts add theirs (Spacify: tasks, Play's episodes and media).
 */

/** One thing a player plays, as the bar, the dock and Now playing show it. */
export interface PlayItem {
  /** What it is: an entity URI, a musik: URI, a link, a media file's URI. Also its identity. */
  uri: string;
  title: string;
  /** The line under the title (an artist, a show, a project). */
  subtitle?: string;
  imageUrl?: string | null;
  durationMs?: number;
  /** The in-app page it plays on (the episode's page): the title links there, and its slot is there. */
  path?: string;
  /** A media library kind, when it is a file (`video`, `audio`): playables can match on it. */
  mediaKind?: string;
  /** Whatever else the player needs (a file's address, a start time, a queue). */
  data?: unknown;
}

/** Where a player's component is shown right now. */
export type PlayerPlace = "page" | "stage" | "dock" | "hidden";

/** How a player's component goes from place to place. */
export type PlayerSurfaceMode =
  /**
   * Its element is moved into the place (with `moveBefore` where the browser has it, which keeps
   * even iframes running). Media elements keep playing when moved within one task.
   */
  | "move"
  /** It stays in a fixed layer and is laid over the place (iframes that must never reload). */
  | "overlay"
  /** It has nothing to show (a timer): the bar and Now playing show its art. */
  | "none";

/** What the generic controls offer for a player (each a virtual function it implements). */
export interface PlayerCapabilities {
  seek: boolean;
  next: boolean;
  previous: boolean;
  volume: boolean;
  shuffle: boolean;
  repeat: boolean;
}

export interface PlayerState {
  status: PlaybackState;
  item: PlayItem | null;
  positionMs: number;
  durationMs: number;
  /** 0–1, for players with `volume`. */
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  /** A short status line: "Playing on YouTube", "Looking for a match…". */
  source?: string;
  error?: string | null;
  /** Width / height of what its component shows (16 / 9 for video). */
  aspectRatio?: number;
}

export const IDLE_PLAYER_STATE: PlayerState = {
  status: "idle",
  item: null,
  positionMs: 0,
  durationMs: 0,
  volume: 1,
  muted: false,
  shuffle: false,
  repeat: "off",
  error: null,
};

/** Options of a load. */
export interface LoadOptions {
  /** Start playing as soon as it can (default true). */
  autoPlay?: boolean;
  /** Where to start. */
  startMs?: number;
}

/** What a player's own components get. */
export interface PlayerViewProps<P extends Player = Player> {
  player: P;
  state: PlayerState;
  /** Where the component is shown (only for `Component`). */
  place: PlayerPlace;
}

/** What a player's Now playing view gets: it is always mounted, and shown while `open`. */
export interface PlayerNowPlayingProps<P extends Player = Player> {
  player: P;
  state: PlayerState;
  open: boolean;
  close: () => void;
}

/**
 * A player: one per declaration, made when its app comes on. Everything but `load` has a default
 * in {@link BasePlayer}; override what the player can do (and say so in `capabilities`).
 */
export interface Player {
  readonly id: string;
  readonly name: string;
  readonly appId?: string;
  readonly iconName?: string;
  /** Exclusive players (anything with sound) pause each other; a timer is not exclusive. */
  readonly exclusive: boolean;
  readonly surface: PlayerSurfaceMode;
  /** Shown in the bar while nothing plays (a task player with a task loaded). */
  readonly showIdle: boolean;
  readonly capabilities: PlayerCapabilities;

  // ---- state ----------------------------------------------------------------------------------
  getState(): PlayerState;
  subscribe(listener: () => void): () => void;

  // ---- virtual functions ------------------------------------------------------------------------
  /** The status line under the title ("Playing on YouTube"); none by default. */
  statusLine?(t: Translate): string;
  /** Whether it plays `uri`, beyond its manifest's playables (a link a music service plays). */
  canPlay?(uri: string): boolean;
  /** The item for `uri` (looked up), or null when it can't play it. */
  resolve(uri: string, hint?: Partial<PlayItem>): Promise<PlayItem | null> | PlayItem | null;
  /** Loads `item`, replacing what it had, and plays unless `autoPlay` is false. */
  load(item: PlayItem, options?: LoadOptions): void | Promise<void>;
  play(): void;
  pause(): void;
  stop(): void;
  seek(positionMs: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  next(): void;
  previous(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  /** It became the active player (the bar shows it). */
  onActivate(): void;
  /** Another player became active. Exclusive players pause by default. */
  onDeactivate(next: Player | null): void;
  /** Its component was shown somewhere else (page → dock, dock → stage, …). */
  onPlaceChanged(place: PlayerPlace): void;
  /** Its app went off. */
  onDestroy(): void;

  // ---- its own components (all optional) --------------------------------------------------------
  /** What it shows (a video): mounted once, moved between places, never remounted. */
  readonly Component?: ComponentType<PlayerViewProps>;
  /** Replaces the generic player bar while it is active. */
  readonly Bar?: ComponentType<PlayerViewProps>;
  /** Extra buttons in the generic bar, left of Now playing ("Play with…"). */
  readonly BarExtras?: ComponentType<PlayerViewProps>;
  /** Replaces the generic Now playing view while it is active. */
  readonly NowPlaying?: ComponentType<PlayerNowPlayingProps>;
  /** The side column of the generic Now playing (a queue). */
  readonly NowPlayingAside?: ComponentType<PlayerViewProps>;
  /** Under the dock's head (an account to sign in with). */
  readonly DockExtras?: ComponentType<PlayerViewProps>;
}

/** What a manifest's `players` entry gives a player's code. */
export interface PlayerDefinition {
  id: string;
  name: string;
  appId: string;
  iconName?: string;
  exclusive?: boolean;
  surface?: PlayerSurfaceMode;
  showIdle?: boolean;
}

const NO_CAPABILITIES: PlayerCapabilities = { seek: true, next: false, previous: false, volume: false, shuffle: false, repeat: false };

/**
 * A base for players: identity from the manifest, the listener list and state bookkeeping, and a
 * do-nothing default for every virtual function but `load`. Subclasses call `setState` when their
 * playback changes; the host follows (a player that starts playing becomes the active one).
 */
export abstract class BasePlayer implements Player {
  readonly id: string;
  readonly name: string;
  readonly appId?: string;
  readonly iconName?: string;
  readonly exclusive: boolean;
  readonly surface: PlayerSurfaceMode;
  readonly showIdle: boolean;
  capabilities: PlayerCapabilities = NO_CAPABILITIES;
  protected state: PlayerState = IDLE_PLAYER_STATE;
  private listeners = new Set<() => void>();

  constructor(definition: PlayerDefinition) {
    this.id = definition.id;
    this.name = definition.name;
    this.appId = definition.appId;
    this.iconName = definition.iconName;
    this.exclusive = definition.exclusive ?? true;
    this.surface = definition.surface ?? "none";
    this.showIdle = definition.showIdle ?? false;
  }

  getState = (): PlayerState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Merges `patch` into the state and tells listeners (the host, the components). */
  protected setState(patch: Partial<PlayerState>): void {
    const next = { ...this.state, ...patch };
    const changed = (Object.keys(next) as (keyof PlayerState)[]).some((key) => next[key] !== this.state[key]);
    if (!changed) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }

  resolve(uri: string, hint?: Partial<PlayItem>): Promise<PlayItem | null> | PlayItem | null {
    return { uri, title: hint?.title ?? "", ...hint };
  }

  abstract load(item: PlayItem, options?: LoadOptions): void | Promise<void>;

  play(): void {}
  pause(): void {}
  stop(): void {
    this.pause();
  }
  seek(_positionMs: number): void {}
  setVolume(volume: number): void {
    this.setState({ volume: Math.max(0, Math.min(1, volume)), muted: false });
  }
  toggleMute(): void {
    this.setState({ muted: !this.state.muted });
  }
  next(): void {}
  previous(): void {
    this.seek(0);
  }
  toggleShuffle(): void {}
  cycleRepeat(): void {}
  onActivate(): void {}
  onDeactivate(_next: Player | null): void {
    if (this.exclusive && (this.state.status === "playing" || this.state.status === "loading")) this.pause();
  }
  onPlaceChanged(_place: PlayerPlace): void {}
  onDestroy(): void {
    this.stop();
  }
}

/** Whether a state counts as playing (for activation and the play/pause button). */
export function isPlayingState(state: PlayerState): boolean {
  return state.status === "playing" || state.status === "loading";
}
