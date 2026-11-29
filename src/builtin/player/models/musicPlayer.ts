import { lazyWidget } from "../../../apps/defineApp";
import type { Translate } from "../../../i18n/i18n";
import { playback, type PlaybackContext } from "../../../playback/coordinator";
import { BasePlayer, type LoadOptions, type PlayerDefinition, type PlayerViewProps, type PlayItem } from "../../../playback/player";
import { serviceManager } from "../../../services/service";
import type { PlayRequest } from "../../../playback/types";
import { ServiceSurfaces } from "../../../playback/surfaces";

/** What a music item can carry: the request itself, or a whole queue to play from. */
export interface MusicItemData {
  request?: PlayRequest;
  queue?: PlayRequest[];
  startIndex?: number;
  context?: PlaybackContext | null;
}

/**
 * The player app's player, `music`: the playback coordinator (the queue, "Play with…", the music
 * services, YouTube's among them) as one player of the player host. Its component is every
 * service's surface (the active one shows), laid over its place as an overlay so YouTube's iframe
 * never reloads. Playlists still talk to the coordinator directly; this player follows it, so the
 * host makes it active as soon as anything starts playing there.
 */
export class MusicPlayer extends BasePlayer {
  private readonly unsubscribe: () => void;

  readonly Component = ServiceSurfaces;
  readonly BarExtras = lazyWidget<PlayerViewProps>(() => import("../components/MusicViews").then((m) => m.MusicBarExtras));
  readonly NowPlayingAside = lazyWidget<PlayerViewProps>(() => import("../components/MusicViews").then((m) => m.MusicQueue));
  readonly DockExtras = lazyWidget<PlayerViewProps>(() => import("../components/MusicViews").then((m) => m.MusicDockAccount));

  constructor(definition: PlayerDefinition) {
    super({ exclusive: true, surface: "overlay", ...definition });
    this.capabilities = { seek: true, next: true, previous: true, volume: true, shuffle: true, repeat: true };
    this.unsubscribe = playback.subscribe(() => this.follow());
    this.follow();
  }

  /** Mirrors the coordinator's snapshot into the player state. */
  private follow() {
    const s = playback.getSnapshot();
    const request = s.current?.request;
    const active = s.activeServiceId ? serviceManager.get(s.activeServiceId) : undefined;
    const surface = active && "getPlayerSurface" in active ? (active as { getPlayerSurface?: () => { aspectRatio?: number } | null }).getPlayerSurface?.() : null;
    const item: PlayItem | null = request
      ? {
          uri: request.uri,
          title: s.track?.title || request.title || request.uri,
          subtitle: s.track?.artist ?? request.artist,
          imageUrl: s.track?.imageUrl ?? request.imageUrl,
          durationMs: s.durationMs || request.durationMs,
          data: { request } satisfies MusicItemData,
        }
      : null;
    // Keep the same item object while nothing about it changed (the host compares by URI anyway).
    const previous = this.state.item;
    const same =
      previous && item && previous.uri === item.uri && previous.title === item.title && previous.subtitle === item.subtitle && previous.imageUrl === item.imageUrl && previous.durationMs === item.durationMs;
    this.setState({
      status: s.resolving && s.state !== "playing" ? "loading" : s.state,
      item: same ? previous : item,
      positionMs: s.positionMs,
      durationMs: s.durationMs,
      volume: s.volume,
      muted: s.muted,
      shuffle: s.shuffle,
      repeat: s.repeat,
      error: s.error,
      // Video services show 16:9; nothing to show leaves the art.
      aspectRatio: surface ? (surface.aspectRatio ?? 16 / 9) : undefined,
    });
  }

  /** Whether the active service has a player to show (else the bar and the dock show art). */
  hasSurface(): boolean {
    return this.state.aspectRatio !== undefined;
  }

  statusLine(t: Translate): string {
    const s = playback.getSnapshot();
    if (s.choice) return t("playback.choosing");
    if (s.resolving) return t("playback.resolving");
    if (s.error === "unplayable") return t("playback.unplayable");
    if (s.error) return s.error;
    const service = s.activeServiceId ? serviceManager.get(s.activeServiceId) : undefined;
    return service ? t("playback.playingOn", { service: service.name }) : "";
  }

  canPlay(uri: string): boolean {
    return playback.canPlay(uri);
  }

  async resolve(uri: string, hint?: Partial<PlayItem>): Promise<PlayItem | null> {
    const request = await playback.requestFor(uri, hint?.title);
    if (!request) return null;
    return { uri, title: request.title, subtitle: request.artist, imageUrl: request.imageUrl, durationMs: request.durationMs, ...hint, data: { request } satisfies MusicItemData };
  }

  async load(item: PlayItem, options: LoadOptions = {}): Promise<void> {
    const data = (item.data ?? {}) as MusicItemData;
    if (data.queue?.length) {
      await playback.playQueue(data.queue, data.startIndex ?? 0, data.context ?? null);
    } else {
      const request = data.request ?? (await playback.requestFor(item.uri, item.title));
      if (!request) return;
      await playback.playQueue([request], 0, data.context ?? null);
    }
    if (options.startMs) playback.seek(options.startMs);
    if (options.autoPlay === false) playback.pause();
  }

  play() {
    playback.play();
  }
  pause() {
    playback.pause();
  }
  stop() {
    playback.stop();
  }
  seek(positionMs: number) {
    playback.seek(positionMs);
  }
  setVolume(volume: number) {
    playback.setVolume(volume);
  }
  toggleMute() {
    playback.toggleMute();
  }
  next() {
    playback.next();
  }
  previous() {
    playback.previous();
  }
  toggleShuffle() {
    playback.toggleShuffle();
  }
  cycleRepeat() {
    playback.cycleRepeat();
  }

  onDestroy() {
    this.unsubscribe();
    playback.stop();
  }
}
