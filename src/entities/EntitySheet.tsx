import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ActionMenu, type MenuAction } from "./ActionMenu";
import { EntityPlayButton } from "./EntityHeader";
import { playEntity, useEntityPlayable } from "../playback/PlayerStage";
import { useI18n } from "../i18n/i18n";
import { Button } from "../design-system/bungalow-79d923";
import { SheetDraftProviders, useSheetDraftController } from "./SheetDraftContext";
import { sheetModeForPath } from "./sheetDraft";
import { SheetStepsContext, type SheetStepDef, type SheetStepsState } from "./SheetStep";
import { sheetStepPath, splitSheetStep } from "./sheetSteps";
import type { DateRangeSearch } from "../navigation/dateRangeSearch";

interface EntitySheetProps {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  closeLabel: string;
  ariaLabel?: string;
  /** Right-hand panel shown alongside the form on wide screens: always renders in a fixed dark
   *  theme (see .sheet__preview in styles.css), independent of the app's light/dark setting. */
  preview?: ReactNode;
  /** Footer actions, e.g. <FormActions/>. Spans the full width of the sheet, below both columns. */
  footer?: ReactNode;
  /** When set, the body and footer are wrapped in a <form> so the footer's submit button works. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** spacify: URI of the entity being edited; adds "Share" (and the app's entity actions) to the header's actions menu. */
  uri?: string;
  entityName?: string;
  /** Extra entity actions for the header's "⋯" menu (save/delete stay in the footer). */
  actions?: MenuAction[];
  /**
   * Unsaved-changes tracking and draft autosave (see SheetDraftContext.tsx). On by default for
   * routed create and edit sheets (a `new` or `edit` segment in the path); `false` turns it off,
   * `true` turns it on for any other sheet with `onSubmit`.
   */
  draft?: boolean;
  /** Where the draft is kept; defaults to the path (without the step). */
  draftKey?: string;
  /**
   * Groups the form's fields into steps: each `<SheetStep step=…>` in `children` holds one step's
   * fields. The steps show as a sequence centred under the title; the footer's `<FormActions/>`
   * gets "Back" on the left and "Next: <step>" until the last step, which reads "Submit" (create)
   * or "Change" (edit). On a routed sheet each step is a URL: `…/new/<step>`, `…/edit/<step>`.
   */
  steps?: SheetStepDef[];
  /** Extra class names on the backdrop (`.sheet-backdrop`), e.g. to lift one sheet above others. */
  className?: string;
  /**
   * The sheet is rendered into `document.body` by default, so it covers the whole app, the
   * phone's tab bar and the player included, wherever in the page it's opened (a `.hero-page`,
   * a transformed or isolated parent, …). `false` keeps it where it's rendered.
   */
  portal?: boolean;
  children: ReactNode;
}


/**
 * Shared create/edit modal shell: every panel's "create" and "edit" view is required to use this
 * (see CLAUDE.md, "Create/edit views") rather than an inline form expanded under a list.
 * Layout: full-width header, a two-column body (scrollable form left, fixed-dark preview right)
 * on wide screens, and a full-width footer with the primary save action bottom-right.
 */
export function EntitySheet({
  title,
  subtitle,
  onClose,
  closeLabel,
  ariaLabel,
  preview,
  footer,
  onSubmit,
  uri,
  entityName,
  actions = [],
  draft,
  draftKey,
  steps = [],
  className,
  portal = true,
  children,
}: EntitySheetProps) {
  const { t, intlLocale } = useI18n();
  const navigate = useNavigate();
  const fullPath = useRouterState({ select: (s) => s.location.pathname });
  // The sheet's own path; a step is one more segment after `new`/`edit` (sheetSteps.ts).
  const { base: pathname, step: stepInPath } = splitSheetStep(fullPath);
  const mode = sheetModeForPath(pathname);
  const scrollRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const drafts = useSheetDraftController({
    enabled: !!onSubmit && (draft ?? mode !== null),
    requireChanges: mode === "edit",
    draftKey: draftKey ?? pathname,
    title: typeof title === "string" ? title : (ariaLabel ?? null),
    path: pathname,
    root: scrollRef,
  });

  // Steps: on a routed sheet the one in the URL, else the first; a sheet without a route of its
  // own (no `new`/`edit` segment) keeps its step here.
  const stepped = steps.length > 1;
  const [localStep, setLocalStep] = useState<string | null>(null);
  const routed = mode !== null;
  const wanted = routed ? stepInPath : localStep;
  const index = stepped ? Math.max(0, steps.findIndex((s) => s.key === wanted)) : 0;
  const goTo = (key: string) => {
    if (!routed) setLocalStep(key);
    else navigate({ to: sheetStepPath(pathname, key), search: (prev: DateRangeSearch) => prev } as Parameters<typeof navigate>[0]);
  };
  const stepState: SheetStepsState | null = stepped
    ? {
        steps,
        index,
        current: steps[index].key,
        mode: mode === "edit" ? "edit" : "create",
        goTo,
        back: index > 0 ? () => goTo(steps[index - 1].key) : null,
      }
    : null;
  const currentKey = stepState?.current;
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [currentKey]);

  /** The form's invalid fields, in order; only those of `step` when given. */
  const invalidFields = (step?: string) => {
    const form = formRef.current;
    if (!form) return [];
    const all = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")];
    return all.filter((el) => !el.disabled && !el.checkValidity() && (!step || el.closest<HTMLElement>("[data-sheet-step]")?.dataset.sheetStep === step));
  };
  const report = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => {
    const step = el.closest<HTMLElement>("[data-sheet-step]")?.dataset.sheetStep;
    if (step && step !== currentKey) goTo(step);
    // After the step is shown, so the browser can point at the field.
    window.setTimeout(() => el.reportValidity(), 50);
  };

  /**
   * Before the last step the submit button moves on ("Next: <step>") once the step's fields are
   * valid; on the last step it submits, after showing the first invalid field of any step.
   */
  const onSubmitCapture = (event: FormEvent<HTMLFormElement>) => {
    if (stepState) {
      const last = stepState.index === steps.length - 1;
      const invalid = invalidFields(last ? undefined : stepState.current);
      if (!last || invalid.length) {
        event.preventDefault();
        event.stopPropagation();
        if (invalid.length) report(invalid[0]);
        else goTo(steps[stepState.index + 1].key);
        return;
      }
    }
    drafts.onSubmitCapture();
  };
  const playable = useEntityPlayable(uri);
  const name = entityName ?? (typeof title === "string" ? title : "");
  function stop(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation();
  }

  const pending = drafts.pending;
  const body = (
    <div className="sheet__body">
      <div className="sheet__scroll" ref={scrollRef}>
        {pending ? (
          <div className="sheet__draft" role="status" data-sheet-draft="off">
            <span>
              {t("sheet.draftFound", {
                time: new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(pending.updated_at)),
              })}
            </span>
            <span className="sheet__draft-actions">
              <Button type="button" size="sm" variant="ghost" onClick={drafts.discard}>
                {t("sheet.discardDraft")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={drafts.resume}>
                {t("sheet.resumeDraft")}
              </Button>
            </span>
          </div>
        ) : null}
        {children}
      </div>
      {preview ? <div className="sheet__preview">{preview}</div> : null}
    </div>
  );
  const footerRow = footer ? <div className="sheet__footer">{footer}</div> : null;

  const sheet = (
    <SheetDraftProviders value={drafts.state} registry={drafts.registry}>
    <SheetStepsContext.Provider value={stepState}>
    <div className={className ? `sheet-backdrop ${className}` : "sheet-backdrop"} onClick={onClose}>
      <div className={preview ? "sheet sheet--split" : "sheet"} role="dialog" aria-modal="true" aria-label={ariaLabel} onClick={stop}>
        <div className="sheet__header">
          <div style={{ display: 'flex', flex: 1, flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
            <h2 className="panel-title">{title}</h2>
            {subtitle ? <p className="muted">{subtitle}</p> : null}
          </div>
          <div className="sheet__header-actions">
            {playable && uri ? <EntityPlayButton label={t("playback.play")} onClick={() => void playEntity({ uri, title: name })} /> : null}
            {uri || actions.length > 0 ? (
              <ActionMenu actions={actions} uri={uri} row={false} name={name} />
            ) : null}
            <button type="button" className="sheet__close" onClick={onClose} aria-label={closeLabel}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2 2l12 12M14 2L2 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {stepState ? (
            <ol className="sheet__steps" aria-label={t("sheet.steps")}>
              {steps.map((s, i) => (
                <li key={s.key} className={`sheet__step${i === index ? " is-current" : ""}${i < index ? " is-done" : ""}`}>
                  <button type="button" aria-current={i === index ? "step" : undefined} onClick={() => goTo(s.key)}>
                    <span className="sheet__step-number">{i + 1}</span>
                    <span className="sheet__step-label">{s.label}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        {onSubmit ? (
          <form className="sheet__form-shell" ref={formRef} noValidate={stepped || undefined} onSubmit={onSubmit} onSubmitCapture={onSubmitCapture}>
            {body}
            {footerRow}
          </form>
        ) : (
          <>
            {body}
            {footerRow}
          </>
        )}
      </div>
    </div>
    </SheetStepsContext.Provider>
    </SheetDraftProviders>
  );
  // Out of the page's stacking contexts, so nothing in the shell (the tab bar, the dock) can sit
  // on top of it. Server rendering has no document, so the sheet stays in place there.
  return portal && typeof document !== "undefined" ? createPortal(sheet, document.body) : sheet;
}
