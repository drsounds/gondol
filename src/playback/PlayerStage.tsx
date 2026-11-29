import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useResolutions } from "../apps/contributions";
import { resolveEntityUri } from "../entities/uri";
import { playback, type RelatedPlayable } from "./coordinator";
import { IDLE_PLAYER_STATE, isPlayingState, type LoadOptions, type Player, type PlayerState, type PlayItem } from "./player";
import { playablesHook, playersHook } from "./playables";
import { playerHost, type PlayerHostSnapshot } from "./playerHost";

/**
 * The React side of the player host: keeping it in sync with the apps that are on, the stage that
 * renders every player's component (once, into the element the host moves around), slots for the
 * places (`PlayerSlot` on a page, `usePlayerSlot` for the stage and the dock) and hooks.
 */

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The host's snapshot (active player, Now playing, places). */
export function usePlayerHost(): PlayerHostSnapshot {
  return useSyncExternalStore(playerHost.subscribe, playerHost.getSnapshot, playerHost.getSnapshot);
}

const noop = () => () => {};

/** A player's state, re-rendering on every change (position ticks too). */
export function usePlayerState(player: Player | null | undefined): PlayerState {
  return useSyncExternalStore(player?.subscribe ?? noop, player?.getState ?? (() => IDLE_PLAYER_STATE), () => IDLE_PLAYER_STATE);
}

/** The player the bar shows (the active one, else one with an idle item), and its state. */
export function useShownPlayer(): { player: Player | undefined; state: PlayerState; snapshot: PlayerHostSnapshot } {
  const snapshot = usePlayerHost();
  const player = playerHost.get(snapshot.shownId);
  const state = usePlayerState(player);
  return { player, state, snapshot };
}

/** Whether Now playing is open. */
export function useNowPlayingOpen(): boolean {
  return useSyncExternalStore(playerHost.subscribe, () => playerHost.getSnapshot().nowPlayingOpen, () => false);
}

/** Keeps the host's players and playable declarations those of the apps that are on (once, in a provider). */
export function PlayerHostSync({ children }: { children?: ReactNode }) {
  const players = useResolutions(playersHook);
  const playables = useResolutions(playablesHook);
  useIsomorphicLayoutEffect(() => {
    playerHost.sync(
      players.map((answer) => answer.value),
      playables.map((answer) => answer.value),
    );
  }, [players, playables]);
  return <>{children}</>;
}

/**
 * Every player's component, each rendered once into the element the host keeps for it (a portal,
 * so React keeps it mounted wherever the element is), and the parking layer where components
 * without a place keep playing out of sight. Render it once (the player app's overlay widget).
 */
export function PlayerStage() {
  const snapshot = usePlayerHost();
  const parking = useCallback((element: HTMLDivElement | null) => playerHost.setParking(element), []);
  const players = playerHost.all().filter((player) => player.Component && player.surface !== "none");
  return (
    <div ref={parking} className="player-parking" aria-hidden="true" data-version={snapshot.version}>
      {players.map((player) => (
        <PlayerPortal key={player.id} player={player} />
      ))}
    </div>
  );
}

function PlayerPortal({ player }: { player: Player }) {
  const state = usePlayerState(player);
  usePlayerHost();
  const element = playerHost.elementFor(player);
  const Component = player.Component;
  if (!element || !Component) return null;
  // A boundary of its own: a lazily loaded component never suspends the other players.
  return createPortal(
    <Suspense fallback={null}>
      <Component player={player} state={state} place={playerHost.placeOf(player.id)} />
    </Suspense>,
    element,
  );
}

/** A ref for the stage in Now playing or the dock in the menu (optionally for one player only). */
export function usePlayerSlot(place: "stage" | "dock", playerId?: string | null) {
  const remove = useRef<(() => void) | null>(null);
  return useCallback(
    (element: HTMLElement | null) => {
      remove.current?.();
      remove.current = element ? playerHost.addSlot(place, element, { playerId }) : null;
    },
    [place, playerId],
  );
}

export interface PlayerSlotProps {
  /** What plays here (the page's entity, with what the player needs to play it). */
  item: PlayItem;
  /** Start playing on arrival (the page was opened to watch). */
  autoPlay?: boolean;
  startMs?: number;
  /**
   * Shown while another item plays on this player: its poster and a play button by default.
   * While the player is free, the item is cued instead (loaded, not playing), so the page shows
   * the real player, ready.
   */
  fallback?: (play: () => void) => ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Overrides the player found through the playable declarations. */
  player?: string;
  /**
   * Cue the item while the player is free (default true). Turn it off where many slots share a
   * view (a board of cards): each shows its fallback until it is played.
   */
  cue?: boolean;
}

/**
 * A player on a page. The player's component is shown here while the player has this item loaded;
 * leaving the page hands it to Now playing, the dock or the parking layer without stopping it, and
 * coming back to the page brings it back.
 */
export function PlayerSlot({ item, autoPlay = false, startMs, fallback, className, style, player: playerId, cue = true }: PlayerSlotProps) {
  usePlayerHost();
  const player = playerId ? playerHost.get(playerId) : playerHost.playerFor(item.uri, item);
  const state = usePlayerState(player);
  const loaded = !!player && state.item?.uri === item.uri;
  const latest = useRef(item);
  latest.current = item;
  const busyElsewhere = !!player && !loaded && !!state.item && isPlayingState(state);

  // Arriving: play (autoPlay), or cue when the player is free.
  const playerKey = player?.id;
  useEffect(() => {
    if (!playerKey || loaded) return;
    if (autoPlay) void playerHost.play(latest.current, { autoPlay: true, startMs, player: playerKey });
    else if (cue && !busyElsewhere) void playerHost.play(latest.current, { autoPlay: false, startMs, player: playerKey });
    // Only on arrival (a new item or player), not on every state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.uri, playerKey, autoPlay, cue]);

  const remove = useRef<(() => void) | null>(null);
  const uri = item.uri;
  const mount = useCallback(
    (element: HTMLDivElement | null) => {
      remove.current?.();
      remove.current = element ? playerHost.addSlot("page", element, { uri }) : null;
    },
    [uri],
  );

  const play = () => void playerHost.play(latest.current, { autoPlay: true, startMs, player: playerKey });
  const classes = ["player-slot", className].filter(Boolean).join(" ");
  if (loaded && player?.surface !== "none") {
    return <div ref={mount} className={classes} style={{ "--stage-ratio": state.aspectRatio ?? 16 / 9, ...style } as CSSProperties} data-player={player?.id} />;
  }
  return (
    <div className={`${classes} player-slot--idle`} style={style}>
      {fallback ? (
        fallback(play)
      ) : (
        <button
          type="button"
          className="player-slot__cue"
          onClick={play}
          disabled={!player}
          style={item.imageUrl ? { backgroundImage: `url("${item.imageUrl}")` } : undefined}
          aria-label={item.title}
        >
          <span className="player-slot__play" aria-hidden="true">
            ▶
          </span>
        </button>
      )}
    </div>
  );
}

/** Plays `uri` (or an item) on whichever player plays it. */
export function playItem(target: string | PlayItem, options?: LoadOptions): Promise<boolean> {
  return playerHost.play(target, options);
}

export type EntityTarget =
  | { player: Player; item: PlayItem }
  | { request: NonNullable<Awaited<ReturnType<typeof playback.requestForDirect>>> };

let entityPlayGeneration = 0;

export async function findEntityTarget(item: Pick<PlayItem, "uri" | "title">): Promise<EntityTarget | null> {
  return playback.findRelated(item, async (related: RelatedPlayable) => {
    const uri = typeof related === "string" ? related : related.uri;
    const hint: Partial<PlayItem> = typeof related === "string" ? {} : related;
    const player = playerHost.playerFor(uri, hint);
    if (player) {
      try {
        const resolved = await player.resolve(uri, hint);
        if (resolved) return { player, item: resolved };
      } catch {
        // A related item or another resolver may still be playable.
      }
    }
    const request = await playback.requestForDirect(uri, hint.title);
    return request ? { request } : null;
  });
}

/** Whether an entity has a player or can be resolved to a music request. */
export function useEntityPlayable(uri: string | undefined, enabled = true): boolean {
  const snapshot = usePlayerHost();
  const resolverVersion = useSyncExternalStore(playback.subscribeResolvers, playback.getResolverVersion, playback.getResolverVersion);
  const direct = !!(enabled && uri && playerHost.canPlay(uri));
  const [resolved, setResolved] = useState<{ uri: string; version: number; playable: boolean } | null>(null);
  useEffect(() => {
    if (!enabled || !uri || direct) return;
    let cancelled = false;
    void findEntityTarget({ uri, title: "" }).then(
      (target) => { if (!cancelled) setResolved({ uri, version: resolverVersion, playable: !!target }); },
      () => { if (!cancelled) setResolved({ uri, version: resolverVersion, playable: false }); },
    );
    return () => { cancelled = true; };
  }, [uri, enabled, direct, snapshot.version, resolverVersion]);
  return direct || !!(enabled && uri && resolved?.uri === uri && resolved.version === resolverVersion && resolved.playable);
}

/** Plays a previously resolved entity target. */
export async function playEntityTarget(target: EntityTarget, title = ""): Promise<boolean> {
  entityPlayGeneration++;
  const contextFor = (playableUri: string, label: string) => {
    const target = resolveEntityUri(playableUri);
    return { label, uri: playableUri, ...(target?.kind === "path" ? { path: target.path } : {}) };
  };
  if ("player" in target) {
    const { player, item: resolved } = target;
    const context = contextFor(resolved.uri, resolved.title || title || resolved.uri);
    const data = resolved.data;
    return playerHost.play(
      { ...resolved, data: data == null ? { context } : typeof data === "object" && !Array.isArray(data) ? { ...data, context } : data },
      { player: player.id },
    );
  }
  const { request } = target;
  await playback.playQueue([request], 0, contextFor(request.uri, request.title || title || request.uri));
  return true;
}

/** Plays an entity, falling back to players and music requests on related entities. */
export async function playEntity(item: Pick<PlayItem, "uri" | "title">): Promise<boolean> {
  const { uri, title } = item;
  const generation = ++entityPlayGeneration;
  const player = playerHost.playerFor(uri, item);
  if (player) {
    try {
      const resolved = player.resolve(uri, item);
      if (resolved && !(resolved instanceof Promise)) return playEntityTarget({ player, item: resolved }, title);
      const awaited = await resolved;
      if (generation !== entityPlayGeneration) return true;
      if (awaited) return playEntityTarget({ player, item: awaited }, title);
    } catch {
      if (generation !== entityPlayGeneration) return true;
    }
  }
  const target = await findEntityTarget(item);
  if (generation !== entityPlayGeneration) return true;
  if (!target) return false;
  return playEntityTarget(target, title);
}
