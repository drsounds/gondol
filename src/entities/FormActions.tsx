import type { ReactNode } from "react";
import { Button } from "../design-system/bungalow-79d923";
import { useSiteOffers } from "../sites/capabilities";
import { useI18n } from "../i18n/i18n";
import { useSheetDraftState } from "./SheetDraftContext";

interface FormActionsProps {
  onCancel?: () => void;
  cancelLabel?: ReactNode;
  onDelete?: () => void;
  deleteLabel?: ReactNode;
  deleting?: boolean;
  submitLabel: ReactNode;
  saving?: boolean;
  submitDisabled?: boolean;
  /** Keep Save enabled on an edit sheet without changes (e.g. a form whose fields the sheet can't see). */
  alwaysSubmittable?: boolean;
}

/** Footer bar for create/update forms: destructive/secondary actions on the left, the primary save action on the right. */
export function FormActions({
  onCancel,
  cancelLabel,
  onDelete,
  deleteLabel,
  deleting,
  submitLabel,
  saving,
  submitDisabled,
  alwaysSubmittable,
}: FormActionsProps) {
  const { t } = useI18n();
  // Inside an EntitySheet: Save waits for a change on edit sheets, and "Restore changes" undoes them.
  const draft = useSheetDraftState();
  const tracked = !!draft?.enabled;
  const unchanged = tracked && draft.requireChanges && !draft.dirty && !alwaysSubmittable;
  // A site that doesn't offer deleting (its aspects, sites/capabilities.ts) leaves the button out.
  const offers = useSiteOffers();
  const canDelete = !!onDelete && offers({ aspects: ["delete"] });
  return (
    <div className="form-actions">
      <div className="form-actions__secondary">
        {canDelete ? (
          <Button type="button" variant="outline" tone="danger" onClick={onDelete} loading={deleting}>
            {deleteLabel}
          </Button>
        ) : null}
        {onCancel ? (
          <Button type="button" variant="outline" tone="default" onClick={onCancel}>
            {cancelLabel}
          </Button>
        ) : null}
      </div>
      <div className="form-actions__primary">
        {tracked && draft.dirty ? (
          <Button type="button" variant="outline" tone="default" onClick={draft.restore} disabled={saving}>
            {t("sheet.restoreChanges")}
          </Button>
        ) : null}
        <Button type="submit" tone="primary" loading={saving} disabled={submitDisabled || unchanged}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
