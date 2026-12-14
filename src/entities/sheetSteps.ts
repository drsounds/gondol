/**
 * Steps of a routed create/edit sheet. A sheet whose fields are grouped into steps (EntitySheet's
 * `steps`) gives each step a URL of its own: one more segment after the sheet's `new` or `edit`
 * segment, e.g. `/suppliers/new/contact` or `/suppliers/acme/edit/payment`. Without that segment
 * (or with an unknown one) the sheet shows its first step.
 */

/** The step segment of a sheet path, and the sheet's own path without it. */
export function splitSheetStep(pathname: string): { base: string; step: string | null } {
  const trimmed = pathname.replace(/\/+$/, "");
  const m = /^(.*\/(?:new|edit))\/([\w-]+)$/.exec(trimmed);
  // `/x/new/edit` would be ambiguous; `new`/`edit` never name a step.
  if (m && m[2] !== "new" && m[2] !== "edit") return { base: m[1], step: m[2] };
  return { base: trimmed || "/", step: null };
}

/** A sheet path on a given step. */
export function sheetStepPath(base: string, step: string | null): string {
  return step ? `${base}/${step}` : base;
}
