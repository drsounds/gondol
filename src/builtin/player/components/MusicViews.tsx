import { useSyncExternalStore } from "react";
import { useI18n } from "../../../i18n/i18n";
import { formatShortcut } from "../../../navigation/shortcuts";
import { useNavigateKeepingSearch } from "../../../navigation/useEntityModal";
import { playback } from "../../../playback/coordinator";
import { authAspect, type AuthAspect } from "../../../playback/types";
import { useActiveSurface } from "../../../playback/surfaces";
import { formatPlaybackTime, usePlayback } from "../../../playback/usePlayback";
import type { PlayerViewProps } from "../../../playback/player";
import { hasAspect } from "../../../services/service";
import { accountsCache } from "../models/accounts";
import { PLAYBACK_KEYS } from "./Controls";

/** The music player's own parts of the generic bar, Now playing and dock. */

/** "Play with…" in the bar. */
export function MusicBarExtras(_props: PlayerViewProps) {
  const { t } = useI18n();
  const snapshot = usePlayback();
  return (
    <button
      type="button"
      className="playback-text-button"
      onClick={() => void playback.playWith()}
      disabled={snapshot.index < 0}
      title={`${t("playback.playWith")} (${formatShortcut(PLAYBACK_KEYS.playWith)})`}
    >
      {t("playback.playWith")}
    </button>
  );
}

/** Up next, beside Now playing. */
export function MusicQueue(_props: PlayerViewProps) {
  const { t } = useI18n();
  const snapshot = usePlayback();
  const upNext = snapshot.queue.slice(snapshot.index + 1);
  return (
    <>
      <h3 className="playback-now__queue-title">{t("playback.upNext")}</h3>
      {upNext.length === 0 ? (
        <p className="muted">{t("playback.queueEnd")}</p>
      ) : (
        <ol className="playback-queue">
          {upNext.map((item, offset) => {
            const index = snapshot.index + 1 + offset;
            return (
              <li key={item.key} className="playback-queue__row">
                <button type="button" className="playback-queue__play" onClick={() => void playback.playAt(index, { interactive: true })}>
                  <span className="playback-queue__title">{item.request.title || item.request.uri}</span>
                  <span className="playback-queue__meta">
                    {[item.request.artist, item.request.durationMs ? formatPlaybackTime(item.request.durationMs) : null].filter(Boolean).join(" · ")}
                  </span>
                </button>
                <button type="button" className="playback-icon" aria-label={t("playback.removeFromQueue", { title: item.request.title || item.request.uri })} onClick={() => playback.removeFromQueue(item.key)}>
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

/** The service the dock plays on and the account it is signed in with. */
export function MusicDockAccount(_props: PlayerViewProps) {
  const { t } = useI18n();
  const go = useNavigateKeepingSearch();
  const { service } = useActiveSurface();
  useSyncExternalStore(accountsCache.subscribe, accountsCache.getVersion, () => 0);
  const auth = service && hasAspect(service, authAspect) ? (service as AuthAspect) : null;
  const account = auth?.getAccount();
  if (!auth) return null;
  return (
    <button
      type="button"
      className="link-button service-dock__account"
      onClick={() => (account ? go("/music-services") : auth.login({ navigate: go }))}
      title={account ? t("playback.signedInAs", { name: account.name }) : t("playback.signIn")}
    >
      {account ? account.name : t("playback.signIn")}
    </button>
  );
}
