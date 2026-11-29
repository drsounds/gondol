import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { useI18n } from "../../../i18n/i18n";
import type { Player, PlayerState } from "../../../playback/player";
import { playerHost } from "../../../playback/playerHost";
import { usePlayerHost, usePlayerSlot, usePlayerState } from "../../../playback/PlayerStage";
import { playback } from "../../../playback/coordinator";
import { setNowPlayingOpen } from "../models/nowPlaying";
import { PlaybackArt, SeekBar, Transport, VolumeControl, useEscape, useNowPlayingText } from "./Controls";
import { ChevronDownIcon } from "./icons";

/**
 * Now playing, the full-screen player, for whichever player the host shows. It is always mounted
 * while the player app is on and shown or hidden with `visibility` (and `inert`), never by
 * mounting it. Its stage is a place of the player host: while it's open the shown player's
 * component (a YouTube player, an episode's video) is moved or laid onto it, and goes back to the
 * page, the dock or the parking layer when it closes, still playing. A player with a Now playing
 * of its own (`NowPlaying`, the task player's) gets that instead; every such view stays mounted too.
 */
export function NowPlayingView() {
  const snapshot = usePlayerHost();
  const shown = playerHost.get(snapshot.shownId);
  const custom = playerHost.all().filter((player) => player.NowPlaying);
  const close = () => setNowPlayingOpen(false);
  return (
    <>
      <GenericNowPlaying player={shown && !shown.NowPlaying ? shown : undefined} open={snapshot.nowPlayingOpen && !!shown && !shown.NowPlaying} />
      {custom.map((player) => (
        <CustomNowPlaying key={player.id} player={player} open={snapshot.nowPlayingOpen && shown === player} close={close} />
      ))}
    </>
  );
}

function CustomNowPlaying({ player, open, close }: { player: Player; open: boolean; close: () => void }) {
  const state = usePlayerState(player);
  const View = player.NowPlaying!;
  return <View player={player} state={state} open={open} close={close} />;
}

function hasStageFor(player: Player | undefined, state: PlayerState): boolean {
  return !!player?.Component && player.surface !== "none" && state.aspectRatio !== undefined;
}

function GenericNowPlaying({ player, open }: { player: Player | undefined; open: boolean }) {
  const { t } = useI18n();
  const state = usePlayerState(player);
  const { title, artist, status, imageUrl } = useNowPlayingText();
  const stageRef = usePlayerSlot("stage");
  const viewRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // Opening moves focus into the view; closing gives it back.
  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      viewRef.current?.focus();
    } else if (returnFocus.current?.isConnected) {
      returnFocus.current.focus();
      returnFocus.current = null;
    }
  }, [open]);
  // Nothing to show: close.
  useEffect(() => {
    if (player && !state.item) setNowPlayingOpen(false);
  }, [player, state.item]);
  useEscape(open, () => setNowPlayingOpen(false));
  // The stage only counts as a place once the view is no longer inert (this commit) and laid out
  // (the next frame, after its opening transition starts): arrange again at both.
  useLayoutEffect(() => {
    playerHost.arrange();
    const frame = requestAnimationFrame(() => playerHost.arrange());
    return () => cancelAnimationFrame(frame);
  }, [open, hasStageFor(player, state)]);

  const hasStage = hasStageFor(player, state);
  const ratio = state.aspectRatio ?? 16 / 9;
  const Aside = player?.NowPlayingAside;
  const context = player?.id === "music" ? playback.getSnapshot().context?.label : undefined;

  return (
    <div
      ref={viewRef}
      className="playback-now"
      data-open={open || undefined}
      data-player={player?.id}
      role="dialog"
      aria-modal={open || undefined}
      aria-hidden={!open || undefined}
      aria-label={t("playback.nowPlaying")}
      tabIndex={-1}
      // Hidden, it keeps its place in the DOM (and the stage's player keeps playing), but is out of
      // the way of the mouse, the keyboard and screen readers.
      inert={!open || undefined}
    >
      <header className="playback-now__head">
        <button type="button" className="playback-icon" onClick={() => setNowPlayingOpen(false)} aria-label={t("playback.closeNowPlaying")} title={t("playback.closeNowPlaying")}>
          <ChevronDownIcon />
        </button>
        <div className="playback-now__context">
          <span className="playback-now__eyebrow">{t("playback.playingFrom")}</span>
          <span className="playback-now__context-name">{context ?? player?.name ?? t("playback.queue")}</span>
        </div>
        {player?.BarExtras ? <player.BarExtras player={player} state={state} place={playerHost.placeOf(player.id)} /> : <span />}
      </header>

      <div className="playback-now__body">
        <div className="playback-now__main">
          {hasStage ? (
            <div ref={stageRef} className="playback-now__stage" style={{ "--stage-ratio": ratio, "--player-surface-z": 103 } as CSSProperties} />
          ) : (
            <div className="playback-now__art">
              <PlaybackArt imageUrl={imageUrl} size="lg" />
            </div>
          )}
          <div className="playback-now__text">
            <h2 className="playback-now__title">{title || t("playback.untitled")}</h2>
            <p className="playback-now__artist">{[artist, status].filter(Boolean).join(" · ")}</p>
          </div>
          <SeekBar />
          <Transport large />
          <VolumeControl />
        </div>

        {player && Aside ? (
          <aside className="playback-now__queue" aria-label={t("playback.upNext")}>
            <Aside player={player} state={state} place={playerHost.placeOf(player.id)} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
