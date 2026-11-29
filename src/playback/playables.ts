import { defineHook } from "../apps/contributions";
import { parseEntityUri } from "../entities/uri";
import { uriMatches } from "./support";
import type { Player, PlayerDefinition, PlayItem } from "./player";

/**
 * Playable declarations: what each player plays, from the apps' manifests (`playables`). A
 * declaration names a player (its own app's or another's) and any of:
 *
 * - `entityTypes`: entities of these types (`spacify:episode:<id>`),
 * - `mediaKinds`: media library files of these kinds (`video`, `audio`, or an app's own kind),
 * - `schemes`: URIs that start with these (`musik:`),
 * - `hosts`: web links to these hosts (`youtube.com`, subdomains too).
 *
 * The first declaration that matches wins, in `order` (ascending), then in the order the apps were
 * registered; when none does, each player's own `canPlay(uri)` is asked.
 */
export interface PlayableDeclaration {
  /** The player's id (a manifest `players` entry of any app). */
  player: string;
  entityTypes?: string[];
  mediaKinds?: string[];
  schemes?: string[];
  hosts?: string[];
  order?: number;
}

/** A player an app brings: its manifest entry and the code that makes it. */
export interface PlayerContribution {
  definition: PlayerDefinition;
  create: (definition: PlayerDefinition) => Player;
}

export const playersHook = defineHook<PlayerContribution>("gondol.players");
export const playablesHook = defineHook<PlayableDeclaration & { appId?: string }>("gondol.playables");

/** Whether `declaration` covers `uri` (with what the caller knows about it, e.g. its media kind). */
export function declarationMatches(declaration: PlayableDeclaration, uri: string, hint: Partial<PlayItem> = {}): boolean {
  if (declaration.mediaKinds?.length && hint.mediaKind && declaration.mediaKinds.includes(hint.mediaKind)) return true;
  if (declaration.entityTypes?.length) {
    const parsed = parseEntityUri(uri);
    if (parsed && declaration.entityTypes.includes(parsed.entityType)) return true;
  }
  if ((declaration.schemes?.length || declaration.hosts?.length) && uriMatches(uri, declaration.hosts, declaration.schemes)) return true;
  return false;
}

/** The declarations sorted for matching (by `order`, keeping the registration order otherwise). */
export function sortPlayables<T extends PlayableDeclaration>(declarations: readonly T[]): T[] {
  return declarations
    .map((declaration, index) => ({ declaration, index }))
    .sort((a, b) => (a.declaration.order ?? 0) - (b.declaration.order ?? 0) || a.index - b.index)
    .map(({ declaration }) => declaration);
}

/** The id of the player for `uri`: the first matching declaration's, else null. */
export function matchPlayable(declarations: readonly PlayableDeclaration[], uri: string, hint: Partial<PlayItem> = {}, available?: (playerId: string) => boolean): string | null {
  for (const declaration of declarations) {
    if (available && !available(declaration.player)) continue;
    if (declarationMatches(declaration, uri, hint)) return declaration.player;
  }
  return null;
}
