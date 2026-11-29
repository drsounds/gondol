import { useEffect, useRef, type LiHTMLAttributes, type ReactNode } from "react";
import { ActionMenu, type MenuAction } from "./ActionMenu";
import { EntityArt } from "./EntityArt";
import { parseEntityUri } from "./uri";
import { playEntity } from "../playback/PlayerStage";
import { setRowBehaviour } from "./rowList";

interface Props extends Omit<LiHTMLAttributes<HTMLLIElement>, "children" | "title"> {
  name: string;
  /** The muted line under the name: the entity type and details. */
  meta?: ReactNode;
  /** The entity's entity URI: its art, and the row menu's library/playlist/tag actions. */
  uri?: string;
  /** Art for rows without a entity URI (web links); defaults to the entity's art. */
  art?: ReactNode;
  /** A running number in front of the row (playlist position, track number), shown as 01, 02, … */
  number?: number;
  openable?: boolean;
  onOpen?: () => void;
  /**
   * Played when the row is activated (a tap, a double-click, Enter anywhere on the row; see
   * rowList.ts); resolving to false opens the row instead.
   */
  onPlay?: () => boolean | Promise<boolean>;
  /** False: activating the row only opens it (links, which open a new tab and must do so at once). */
  playOnDoubleClick?: boolean;
  /** Tooltip on the row's main button (a link's URL). */
  hint?: string;
  /** A column between the name and the row menu (a playlist item's date added); hidden on phones. */
  aside?: ReactNode;
  actions?: MenuAction[];
  /**
   * Tab index of the row's main button. Lists that move focus between rows themselves (a
   * playlist's roving focus, arrows between rows) pass -1 so Tab leaves the list in one step.
   */
  mainTabIndex?: number;
}

/** 1 → "01", 12 → "12", 123 → "123". */
export const rowNumber = (n: number) => String(n).padStart(2, "0");

/**
 * An entity in a list (library, playlist items, a release's tracks), like the search results: art on
 * the left, the name over its type and details, the saved glyph and the "⋯" row menu. Render it in a
 * `.library-list` (`<ul>`/`<ol>`).
 */
export function EntityRow({ name, meta, uri, art, number, openable = true, onOpen, onPlay, playOnDoubleClick = true, hint, aside, actions = [], mainTabIndex, className, ...li }: Props) {
  const parsed = uri ? parseEntityUri(uri) : null;
  const play = playOnDoubleClick ? (onPlay ?? (uri ? () => playEntity({ uri, title: name }) : undefined)) : undefined;
  const rowRef = useRef<HTMLLIElement>(null);
  const latest = useRef({ play, onOpen });
  latest.current = { play, onOpen };
  // The list the row is in (rowList.ts) selects it on click and activates it on a double-click,
  // a tap or Enter: play, or open when there's nothing to play.
  const activate = () => {
    const { play: playNow, onOpen: open } = latest.current;
    if (!playNow) return open?.();
    try {
      void Promise.resolve(playNow())
        .then((played) => {
          if (!played) latest.current.onOpen?.();
        })
        .catch(() => latest.current.onOpen?.());
    } catch {
      open?.();
    }
  };
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    return setRowBehaviour(row, { activate, open: () => latest.current.onOpen?.() });
  }, []);
  return (
    <li {...li} ref={rowRef} className={["library-row library-row--entity action-row", className].filter(Boolean).join(" ")}>
      {number != null ? <span className="entity-row__number">{rowNumber(number)}</span> : null}
      <button type="button" className="library-row__main" disabled={!openable && !play} onClick={activate} title={hint} tabIndex={mainTabIndex}>
        {art ?? (parsed ? <EntityArt type={parsed.entityType} title={name} size="sm" uri={uri} /> : null)}
        <span className="library-row__text">
          <span className="library-row__label">{name}</span>
          {meta ? <span className="library-row__meta">{meta}</span> : null}
        </span>
      </button>
      {aside != null ? <span className="entity-row__aside">{aside}</span> : null}
      {uri || actions.length ? <ActionMenu name={name} uri={uri} actions={actions} /> : null}
    </li>
  );
}
