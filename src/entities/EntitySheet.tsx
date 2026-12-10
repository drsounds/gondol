import { useRef, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ActionMenu, type MenuAction } from "./ActionMenu";
import { EntityPlayButton } from "./EntityHeader";
import { playEntity, useEntityPlayable } from "../playback/PlayerStage";
import { useI18n } from "../i18n/i18n";
import { Button } from "../design-system/bungalow-79d923";
import { SheetDraftProviders, useSheetDraftController } from "./SheetDraftContext";
import { sheetModeForPath } from "./sheetDraft";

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
  /** Where the draft is kept; defaults to the path. */
  draftKey?: string;
  children: ReactNode;
}


/**
 * Shared create/edit modal shell: every panel's "create" and "edit" view is required to use this
 * (see CLAUDE.md, "Create/edit views") rather than an inline form expanded under a list.
 * Layout: full-width header, a two-column body (scrollable form left, fixed-dark preview right)
 * on wide screens, and a full-width footer with the primary save action bottom-right.
 */
export function EntitySheet({ title, subtitle, onClose, closeLabel, ariaLabel, preview, footer, onSubmit, uri, entityName, actions = [], draft, draftKey, children }: EntitySheetProps) {
  const { t, intlLocale } = useI18n();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const mode = sheetModeForPath(pathname);
  const scrollRef = useRef<HTMLDivElement>(null);
  const drafts = useSheetDraftController({
    enabled: !!onSubmit && (draft ?? mode !== null),
    requireChanges: mode === "edit",
    draftKey: draftKey ?? pathname,
    title: typeof title === "string" ? title : (ariaLabel ?? null),
    path: pathname,
    root: scrollRef,
  });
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

  return (
    <SheetDraftProviders value={drafts.state} registry={drafts.registry}>
    <div className="sheet-backdrop" onClick={onClose}>
      <div className={preview ? "sheet sheet--split" : "sheet"} role="dialog" aria-modal="true" aria-label={ariaLabel} onClick={stop}>
        <div className="sheet__header">
          <div>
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
        </div>
        {onSubmit ? (
          <form className="sheet__form-shell" onSubmit={onSubmit} onSubmitCapture={drafts.onSubmitCapture}>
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
    </SheetDraftProviders>
  );
}
