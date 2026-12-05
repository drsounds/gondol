import { useMemo } from "react";
import { answer, defineHook, resolutionsOf, useResolutions, type Resolution } from "../apps/contributions";
import type { ManifestResolver } from "../apps/manifest";
import { getLocalizedText } from "../apps/types";
import type { EntityResolverService, ResolverDefinition, ResolverFactories } from "./types";

/** A resolver an app brings: its manifest entry and the code that makes it. */
export interface ResolverContribution {
  definition: ResolverDefinition;
  create: (definition: ResolverDefinition) => EntityResolverService;
}

export const entityResolversHook = defineHook<ResolverContribution>("gondol.entityResolvers");

/**
 * The answers an app's manifest `resolvers` give (defineApp makes them; apps built by hand add them
 * to their bundle's `resolutions`). Every declared resolver needs code, and code needs a declaration.
 */
export function resolverResolutions(appId: string, resolvers: readonly ManifestResolver[] | undefined, factories: ResolverFactories = {}): Resolution[] {
  const declared = new Set((resolvers ?? []).map((r) => r.id));
  for (const id of Object.keys(factories)) {
    if (!declared.has(id)) throw new Error(`app "${appId}": code for resolver "${id}", which its manifest's resolvers doesn't declare`);
  }
  return (resolvers ?? []).map((resolver) => {
    const create = factories[resolver.id];
    if (!create) throw new Error(`app "${appId}": resolver "${resolver.id}" has no code in defineApp's resolvers`);
    return answer<ResolverContribution>(entityResolversHook, { definition: resolverDefinition(appId, resolver), create });
  });
}

/** A manifest entry as a definition (with its app and key). */
export function resolverDefinition(appId: string, resolver: ManifestResolver): ResolverDefinition {
  return {
    key: `${appId}.${resolver.id}`,
    appId,
    id: resolver.id,
    name: typeof resolver.name === "string" ? resolver.name : getLocalizedText(resolver.name, "en"),
    description: resolver.description,
    iconName: resolver.iconName,
    entityTypes: resolver.entityTypes,
    uriTypes: resolver.uriTypes,
    uriPrefixes: resolver.uriPrefixes,
    idTypes: resolver.idTypes,
    hosts: resolver.hosts,
    fields: resolver.fields ?? [],
    secrets: resolver.secrets ?? [],
    related: resolver.related,
    constraints: resolver.constraints,
    searchTypes: resolver.searchTypes,
    syncTypes: resolver.syncTypes,
    resolves: resolver.resolves,
    deliveryTypes: resolver.deliveryTypes,
    endpoints: resolver.endpoints,
    order: resolver.order,
  };
}

function sorted(contributions: ResolverContribution[]): ResolverContribution[] {
  return contributions
    .map((c, index) => ({ c, index }))
    .sort((a, b) => (a.c.definition.order ?? 0) - (b.c.definition.order ?? 0) || a.index - b.index)
    .map(({ c }) => c);
}

/** The resolvers of the apps that are on (and offered by the site), in order. */
export function useResolverContributions(): ResolverContribution[] {
  const answers = useResolutions(entityResolversHook);
  return useMemo(() => sorted(answers.map((a) => a.value)), [answers]);
}

/** The definitions of the resolvers that apply now. */
export function useResolverDefinitions(): ResolverDefinition[] {
  const contributions = useResolverContributions();
  return useMemo(() => contributions.map((c) => c.definition), [contributions]);
}

const services = new Map<string, EntityResolverService>();

/** The service of a resolver (`<app>.<id>`), made once; null for one no registered app declares. */
export function resolverService(key: string): EntityResolverService | null {
  const made = services.get(key);
  if (made) return made;
  const contribution = resolutionsOf(entityResolversHook).find((a) => a.value.definition.key === key)?.value;
  if (!contribution) return null;
  const service = contribution.create(contribution.definition);
  services.set(key, service);
  return service;
}

/** The definition of a resolver by key, whether or not its app is on. */
export function resolverDefinitionFor(key: string): ResolverDefinition | null {
  return resolutionsOf(entityResolversHook).find((a) => a.value.definition.key === key)?.value.definition ?? null;
}
