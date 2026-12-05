import { useMemo, useSyncExternalStore } from "react";
import type { MenuAction } from "../entities/ActionMenu";
import { parseEntityUri } from "../entities/uri";
import { useI18n } from "../i18n/i18n";
import { resolvesEntityType } from "./BaseEntityResolver";
import { rowResolverKey, useEntityResolvers, type EntityResolverRow } from "./data";
import { deliverySource, rowDeliversType } from "./delivery";
import { useResolverDefinitions } from "./registry";
import type { ResolverDefinition } from "./types";

/** The entity whose "Resolve…" sheet is open (the resolvers app's overlay draws it). */
export interface ResolveSheetEntity {
  uri: string;
  name: string;
}

let current: ResolveSheetEntity | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Opens the "Resolve…" sheet for an entity. */
export function openResolveSheet(entity: ResolveSheetEntity): void {
  current = entity;
  emit();
}

export function closeResolveSheet(): void {
  current = null;
  emit();
}

/** The entity whose "Resolve…" sheet is open, or null. */
export function useResolveSheetEntity(): ResolveSheetEntity | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null,
  );
}

/** Whether a set-up resolver runs on entities of `type`. */
export function rowResolvesType(row: Pick<EntityResolverRow, "enabled" | "entity_types">, definition: ResolverDefinition, type: string): boolean {
  if (!row.enabled || definition.resolves === false || !resolvesEntityType(definition, type)) return false;
  return !row.entity_types?.length || row.entity_types.includes(type);
}

/** The user's enabled resolvers that run on entities of `type`, with their definitions. */
export function useApplicableResolvers(type: string | null | undefined): { row: EntityResolverRow; definition: ResolverDefinition }[] {
  return useResolversFor(type, rowResolvesType);
}

/** The user's enabled resolvers that deliver entities of `type` upstream, while something collects them. */
export function useApplicableDeliverers(type: string | null | undefined): { row: EntityResolverRow; definition: ResolverDefinition }[] {
  const found = useResolversFor(type, rowDeliversType);
  return type && deliverySource(type) ? found : NONE;
}

const NONE: { row: EntityResolverRow; definition: ResolverDefinition }[] = [];

function useResolversFor(
  type: string | null | undefined,
  applies: (row: EntityResolverRow, definition: ResolverDefinition, type: string) => boolean,
): { row: EntityResolverRow; definition: ResolverDefinition }[] {
  const definitions = useResolverDefinitions();
  const rows = useEntityResolvers(definitions.length > 0 && !!type);
  return useMemo(() => {
    if (!type) return [];
    const byKey = new Map(definitions.map((d) => [d.key, d]));
    return (rows.data ?? []).flatMap((row) => {
      const definition = byKey.get(rowResolverKey(row));
      return definition && applies(row, definition, type) ? [{ row, definition }] : [];
    });
  }, [definitions, rows.data, type, applies]);
}

/**
 * "Resolve…" for an entity's "⋯" menu (ActionMenu adds it for every `uri`) while the user has a
 * resolver set up for its type: opens the sheet that looks the entity up in external sources
 * through its external URIs and ids, and shows its resolution history.
 */
export function useEntityResolveAction(uri: string | undefined, name: string): MenuAction[] {
  const { t } = useI18n();
  const type = uri ? (parseEntityUri(uri)?.entityType ?? null) : null;
  const applicable = useApplicableResolvers(type);
  if (!uri || !applicable.length) return [];
  return [{ key: "resolve", label: t("resolvers.resolveAction"), aspects: ["edit"], onSelect: () => openResolveSheet({ uri, name }) }];
}

let delivering: ResolveSheetEntity | null = null;

/** Opens the "Deliver…" sheet for an entity. */
export function openDeliverSheet(entity: ResolveSheetEntity): void {
  delivering = entity;
  emit();
}

export function closeDeliverSheet(): void {
  delivering = null;
  emit();
}

/** The entity whose "Deliver…" sheet is open, or null. */
export function useDeliverSheetEntity(): ResolveSheetEntity | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => delivering,
    () => null,
  );
}

/**
 * "Deliver…" for an entity's "⋯" menu while the user has a resolver set up that delivers its type
 * upstream: opens the sheet that sends or publishes it, with its media files, and shows its
 * deliveries.
 */
export function useEntityDeliverAction(uri: string | undefined, name: string): MenuAction[] {
  const { t } = useI18n();
  const type = uri ? (parseEntityUri(uri)?.entityType ?? null) : null;
  const applicable = useApplicableDeliverers(type);
  if (!uri || !applicable.length) return [];
  return [{ key: "deliver", label: t("resolvers.delivery.action"), aspects: ["share"], onSelect: () => openDeliverSheet({ uri, name }) }];
}

let preset: string | null = null;

/** Picks the resolver kind (`<app>.<id>`) the next `/entity-resolvers/new` sheet starts with (from an app's settings). */
export function presetNewResolver(key: string | null): void {
  preset = key;
}

/** The kind the create sheet starts with, once. */
export function takePresetResolver(): string | null {
  const key = preset;
  preset = null;
  return key;
}
