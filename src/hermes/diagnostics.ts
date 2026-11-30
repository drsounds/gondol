import { isDeveloperMode } from "../shell/developerMode";

export type DiagnosticEntry = {
  time: string;
  transport: "Hermes" | "Supabase";
  method: string;
  target: string;
  status: number | null;
  duration: number;
};

const entries: DiagnosticEntry[] = [];
const listeners = new Set<() => void>();

export function diagnosticEntries(): DiagnosticEntry[] {
  return entries.slice();
}

export function clearDiagnostics(): void {
  entries.length = 0;
  listeners.forEach((listener) => listener());
}

export function onDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Only metadata is retained; queries, headers and bodies can contain credentials. */
export function recordDiagnostic(entry: DiagnosticEntry): void {
  if (!isDeveloperMode()) return;
  entries.push({ ...entry, target: entry.target.split(/[?#]/, 1)[0] });
  if (entries.length > 200) entries.shift();
  listeners.forEach((listener) => {
    try { listener(); } catch { /* Diagnostics must not affect requests. */ }
  });
}
