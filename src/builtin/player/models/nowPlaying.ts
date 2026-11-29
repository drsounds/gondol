import { playerHost } from "../../../playback/playerHost";
export { useNowPlayingOpen } from "../../../playback/PlayerStage";

/**
 * Whether Now playing (the full-screen player) is open: the player host's state, since what it
 * shows (and which player's component sits on its stage) belongs to whichever player is shown.
 */
export function setNowPlayingOpen(next: boolean) {
  playerHost.setNowPlayingOpen(next);
}

export function toggleNowPlaying() {
  playerHost.toggleNowPlaying();
}
