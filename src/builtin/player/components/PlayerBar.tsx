import { useI18n } from "../../../i18n/i18n";
import { formatShortcut } from "../../../navigation/shortcuts";
import { isPlayingState, type Player } from "../../../playback/player";
import { playerHost } from "../../../playback/playerHost";
import { usePlayerHost, usePlayerState, useShownPlayer } from "../../../playback/PlayerStage";
import type { AppBottomWidgetProps } from "../../../apps/types";
import { useNavigateKeepingSearch } from "../../../navigation/useEntityModal";
import { setNowPlayingOpen, useNowPlayingOpen } from "../models/nowPlaying";
import { PLAYBACK_KEYS, PlaybackArt, SeekBar, Transport, VolumeControl, useNowPlayingText } from "./Controls";
import { ExpandIcon } from "./icons";

/**
 * The player bar at the bottom (a bottom widget), like Spotify's, for whichever player the host
 * shows: what plays, the transport, the seek bar, the player's own buttons, Now playing and the
 * volume. A player can replace it with its own (`Bar`, the task player's). When more than one
 * player has something loaded (music while a task's timer runs), chips switch between them. On
 * phones it is a mini player; tapping it opens Now playing.
 */
export function PlayerBar({ alwaysShow }: AppBottomWidgetProps) {
  const { player, state } = useShownPlayer();
  if (!player) return null;
  // Nothing loaded: only with the player setting "always" (an idle bar, the task player's).
  if (!state.item && (!alwaysShow || !player.showIdle)) return null;
  const Bar = player.Bar;
  return Bar ? <Bar player={player} state={state} place={playerHost.placeOf(player.id)} /> : <GenericBar player={player} />;
}

/**
 * The other players with something loaded, as chips that switch the bar (and the keys) to them.
 * The generic bar shows it; a player's own `Bar` can render it too.
 */
export function PlayerSwitcher({ shown }: { shown?: Player }) {
  usePlayerHost();
  const current = shown ?? playerHost.shown();
  const others = playerHost.all().filter((p) => p !== current && p.getState().item);
  if (others.length === 0) return null;
  return (
    <div className="player-switcher">
      {others.map((other) => (
        <SwitchChip key={other.id} player={other} />
      ))}
    </div>
  );
}

function SwitchChip({ player }: { player: Player }) {
  const { t } = useI18n();
  const state = usePlayerState(player);
  if (!state.item) return null;
  const playing = isPlayingState(state);
  return (
    <button type="button" className="player-switcher__chip" data-playing={playing || undefined} onClick={() => playerHost.activate(player)} title={t("playback.switchTo", { name: state.item.title })}>
      <span className="player-switcher__dot" aria-hidden="true" />
      <span className="player-switcher__name">{player.name}</span>
      <span className="player-switcher__title">{state.item.title}</span>
    </button>
  );
}

function GenericBar({ player }: { player: Player }) {
  const { t } = useI18n();
  const state = usePlayerState(player);
  const open = useNowPlayingOpen();
  const go = useNavigateKeepingSearch();
  const { title, artist, status, imageUrl } = useNowPlayingText();
  const openNowPlaying = () => setNowPlayingOpen(true);
  const Extras = player.BarExtras;
  const path = state.item?.path;
  return (
    <section className="playback-bar" aria-label={t("playback.player")} data-state={state.status} data-region="player">
      <div
        className="playback-bar__now"
        onClick={(event) => {
          // On phones the whole row opens Now playing; buttons keep their own job.
          if (!(event.target as HTMLElement).closest("button") && window.matchMedia("(max-width: 63.99rem)").matches) openNowPlaying();
        }}
      >
        <PlaybackArt imageUrl={imageUrl} size="sm" />
        <div className="playback-bar__text">
          {path ? (
            <button type="button" className="link-button playback-bar__title" title={title} onClick={() => go(path)}>
              {title || t("playback.untitled")}
            </button>
          ) : (
            <span className="playback-bar__title" title={title}>
              {title || t("playback.untitled")}
            </span>
          )}
          <span className="playback-bar__meta">{[artist, status].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      <div className="playback-bar__center">
        <Transport />
        <SeekBar />
      </div>
      <div className="playback-bar__side">
        <PlayerSwitcher shown={player} />
        {Extras ? <Extras player={player} state={state} place={playerHost.placeOf(player.id)} /> : null}
        <button
          type="button"
          className={open ? "playback-icon playback-icon--on" : "playback-icon"}
          aria-pressed={open}
          aria-label={t("playback.nowPlaying")}
          title={`${t("playback.nowPlaying")} (${formatShortcut(PLAYBACK_KEYS.nowPlaying)})`}
          onClick={() => setNowPlayingOpen(!open)}
          disabled={!state.item}
        >
          <ExpandIcon />
        </button>
        <VolumeControl />
      </div>
    </section>
  );
}
