import type { ResolverConstraintValues, ResolverDefinition, ResolverFacets, ResolverRange } from "./types";

/**
 * Constraints: what a user narrows a resolver's results to (only some publishers, a label, a year
 * range, …). A resolver declares them in its manifest (`constraints`), the user fills them in on
 * their resolver (`entity_resolvers.constraints`) and each result reports `facets` by the same keys.
 * Gondol drops what doesn't match, in runs and in search; a resolver may also read them to ask its
 * source for less.
 */

const isRange = (value: string[] | ResolverRange): value is ResolverRange => !Array.isArray(value);

const normalize = (text: string) => text.normalize("NFC").toLocaleLowerCase().replace(/\s+/g, " ").trim();

/** The value if it says something: texts that aren't empty, or a range with at least one end. */
function cleaned(value: unknown): string[] | ResolverRange | null {
  if (Array.isArray(value)) {
    const texts = value.filter((v): v is string => typeof v === "string" && !!v.trim()).map((v) => v.trim());
    return texts.length ? texts : null;
  }
  if (!value || typeof value !== "object") return null;
  const { min, max } = value as ResolverRange;
  const range: ResolverRange = {
    ...(typeof min === "number" && Number.isFinite(min) ? { min } : {}),
    ...(typeof max === "number" && Number.isFinite(max) ? { max } : {}),
  };
  return Object.keys(range).length ? range : null;
}

/**
 * The user's constraints that apply to entities of `type`: those the manifest declares (for that
 * type), with something filled in and of the declared kind.
 */
export function constraintsFor(definition: Pick<ResolverDefinition, "constraints">, values: ResolverConstraintValues | null | undefined, type: string): ResolverConstraintValues {
  const applying: ResolverConstraintValues = {};
  for (const constraint of definition.constraints ?? []) {
    if (constraint.entityTypes?.length && !constraint.entityTypes.includes(type)) continue;
    const value = cleaned(values?.[constraint.key]);
    if (!value || Array.isArray(value) !== (constraint.type === "text")) continue;
    applying[constraint.key] = value;
  }
  return applying;
}

/** Whether one constraint accepts a result's facet. A missing facet is never accepted. */
export function matchesConstraint(value: string[] | ResolverRange, facet: ResolverFacets[string] | undefined): boolean {
  const found = facet === undefined ? [] : Array.isArray(facet) ? facet : [facet];
  if (isRange(value)) {
    return found.some((f) => {
      const n = typeof f === "number" ? f : f.trim() ? Number(f) : NaN;
      return Number.isFinite(n) && (value.min === undefined || n >= value.min) && (value.max === undefined || n <= value.max);
    });
  }
  const wanted = value.map(normalize);
  return found.some((f) => {
    const text = normalize(String(f));
    return wanted.some((w) => text.includes(w));
  });
}

/** The keys of the constraints (from constraintsFor()) a result's facets don't meet; empty = it passes. */
export function failedConstraints(constraints: ResolverConstraintValues, facets: ResolverFacets | undefined): string[] {
  return Object.entries(constraints)
    .filter(([key, value]) => !matchesConstraint(value, facets?.[key]))
    .map(([key]) => key);
}
