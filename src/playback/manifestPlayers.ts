import { answer, type Resolution } from "../apps/contributions";
import type { ManifestPlayable, ManifestPlayer } from "../apps/manifest";
import { getLocalizedText } from "../apps/types";
import { playablesHook, playersHook, type PlayerContribution } from "./playables";
import type { Player, PlayerDefinition } from "./player";

/** The code of an app's manifest `players`, by player id (defineApp's `players`). */
export type PlayerFactories = Record<string, (definition: PlayerDefinition) => Player>;

/**
 * The answers an app's manifest `players` and `playables` give (defineApp makes them; apps built
 * by hand add them to their bundle's `resolutions`). Every declared player needs code, and code
 * needs a declaration.
 */
export function playerResolutions(
  appId: string,
  players: readonly ManifestPlayer[] | undefined,
  playables: readonly ManifestPlayable[] | undefined,
  factories: PlayerFactories = {},
): Resolution[] {
  const declared = new Set((players ?? []).map((p) => p.id));
  for (const id of Object.keys(factories)) {
    if (!declared.has(id)) throw new Error(`app "${appId}": code for player "${id}", which its manifest's players doesn't declare`);
  }
  const resolutions: Resolution[] = [];
  for (const player of players ?? []) {
    const create = factories[player.id];
    if (!create) throw new Error(`app "${appId}": player "${player.id}" has no code in defineApp's players`);
    const definition: PlayerDefinition = {
      id: player.id,
      name: getLocalizedText(player.name, "en"),
      appId,
      iconName: player.iconName,
      exclusive: player.exclusive,
      surface: player.surface,
      showIdle: player.showIdle,
    };
    resolutions.push(answer<PlayerContribution>(playersHook, { definition, create }));
  }
  for (const playable of playables ?? []) resolutions.push(answer(playablesHook, { ...playable, appId }));
  return resolutions;
}
