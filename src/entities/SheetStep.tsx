import { createContext, useContext, type ReactNode } from "react";

/** One step of an EntitySheet: its key (the last segment of its URL) and its name. */
export interface SheetStepDef {
  key: string;
  label: string;
}

export interface SheetStepsState {
  steps: SheetStepDef[];
  index: number;
  /** The current step's key. */
  current: string;
  mode: "create" | "edit";
  goTo: (key: string) => void;
  /** Goes to the previous step; null on the first. */
  back: (() => void) | null;
}

export const SheetStepsContext = createContext<SheetStepsState | null>(null);

/** The steps of the EntitySheet around, or null when it has none (FormActions reads them). */
export function useSheetSteps(): SheetStepsState | null {
  return useContext(SheetStepsContext);
}

/**
 * One step's fields in an EntitySheet with `steps`. Every step stays mounted (only the current one
 * is shown), so the form keeps every value for submitting, change tracking and drafts. Outside a
 * stepped sheet it renders its fields as they are.
 */
export function SheetStep({ step, children }: { step: string; children: ReactNode }) {
  const steps = useSheetSteps();
  if (!steps) return <>{children}</>;
  return (
    <div className="sheet-step stack" data-sheet-step={step} hidden={steps.current !== step}>
      {children}
    </div>
  );
}
