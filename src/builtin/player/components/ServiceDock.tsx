import { type CSSProperties } from "react";
import { useI18n } from "../../../i18n/i18n";
import { playerHost } from "../../../playback/playerHost";
import { usePlayerSlot, useShownPlayer } from "../../../playback/PlayerStage";
import type { AppSidebarWidgetProps } from "../../../apps/types";
import { setNowPlayingOpen } from "../models/nowPlaying";
import { PlaybackArt, useNowPlayingText } from "./Controls";

/**
 * The dock at the bottom of the desktop menu, like the album art in early Spotify, for whichever
 * player the host shows: its component runs here (YouTube's player, the episode you left the page
 * of), with what plays and the player's own extras (the account a music service is signed in
 * with). The dock is one of the player host's places: the component is moved or laid onto its
 * slot, so it keeps playing when it goes to Now playing or back to its page.
 */
export function ServiceDock({ collapsed }: AppSidebarWidgetProps) {
  const { t } = useI18n();
  const { player, state } = useShownPlayer();
  const { title, artist, imageUrl, status } = useNowPlayingText();
  const slotRef = usePlayerSlot("dock");
  // Players with nothing to show (a task's timer) keep to the bar.
  if (collapsed || !player || !state.item || player.surface === "none") return null;
  const hasSurface = !!player.Component && state.aspectRatio !== undefined;
  const Extras = player.DockExtras;
  return (
    <section className="service-dock" aria-label={t("playback.serviceDock")} data-player={player.id}>
      <div className="service-dock__head">
        <span className="service-dock__service">{status || player.name}</span>
        {Extras ? <Extras player={player} state={state} place={playerHost.placeOf(player.id)} /> : null}
      </div>
      {hasSurface ? (
        <div
          ref={slotRef}
          className="service-dock__slot"
          // The item's picture shows while its component is elsewhere (back on its page).
          style={{ "--stage-ratio": state.aspectRatio ?? 16 / 9, "--player-surface-z": 15, backgroundImage: imageUrl ? `url("${imageUrl}")` : undefined } as CSSProperties}
          aria-label={t("playback.servicePlayer", { service: player.name })}
        />
      ) : (
        <button type="button" className="service-dock__art" onClick={() => setNowPlayingOpen(true)} aria-label={t("playback.nowPlaying")}>
          <PlaybackArt imageUrl={imageUrl} size="md" />
        </button>
      )}
      <button type="button" className="service-dock__now" onClick={() => setNowPlayingOpen(true)}>
        <span className="service-dock__title">{title || t("playback.untitled")}</span>
        {artist ? <span className="service-dock__artist">{artist}</span> : null}
      </button>
    </section>
  );
}
