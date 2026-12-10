import { useCallback, useEffect, useRef, useState } from "react";
import type { Json } from "../supabase/types";
import { supabase } from "../supabase/client";
import { useSession } from "../supabase/useSession";
import { updateCurrentDevice, useCurrentDeviceState, type Device } from "../devices/device";
import type { Theme } from "./theme";
import { defaultUserTheme, isThemeEngine, type SavedTheme, type ThemeEngine, type UserTheme } from "./userTheme";

/** Everything the appearance settings consist of, i.e. one public.user_themes row. */
export interface AppearanceSnapshot {
  mode: Theme;
  accentColor: string | null;
  engine: ThemeEngine;
  theme: UserTheme;
  savedThemes: SavedTheme[];
}

/** A device's own appearance (public.devices.appearance): the snapshot without the saved themes,
 * which stay the account's (a library to pick from on every device). */
export type DeviceAppearance = Omit<AppearanceSnapshot, "savedThemes">;

/** Where the appearance is kept: the account's user_themes row, or this device's own. */
type SyncTarget = { kind: "account" } | { kind: "device"; deviceId: string };

const targetKey = (target: SyncTarget) => (target.kind === "account" ? "account" : `device:${target.deviceId}`);

/** The appearance part of a snapshot, as stored on a device. */
export function deviceAppearanceOf(snapshot: AppearanceSnapshot): DeviceAppearance {
  return { mode: snapshot.mode, accentColor: snapshot.accentColor, engine: snapshot.engine, theme: snapshot.theme };
}

function snapshotFromRow(
  data: { mode?: unknown; accentColor?: unknown; accent_color?: unknown; engine?: unknown; theme?: unknown },
  fallbackMode: Theme,
): Omit<Partial<AppearanceSnapshot>, "savedThemes"> {
  const accent = "accentColor" in data ? data.accentColor : data.accent_color;
  return {
    mode: (data.mode as Theme | null | undefined) ?? fallbackMode,
    accentColor: typeof accent === "string" ? accent : null,
    engine: isThemeEngine(data.engine) ? data.engine : "advanced",
    theme: (data.theme && typeof data.theme === "object" ? data.theme : {}) as UserTheme,
  };
}

const LAST_SYNC_STORAGE_KEY = "cashflow-theme-last-synced";
const PUSH_DEBOUNCE_MS = 800;

/** Computed lazily: userTheme.tsx imports this file, so it isn't initialized yet at module load. */
function defaultKey(): string {
  return keyOf({ mode: "system", accentColor: null, engine: "advanced", theme: defaultUserTheme(), savedThemes: [] });
}

function keyOf(snapshot: AppearanceSnapshot): string {
  return JSON.stringify(snapshot);
}

/** The last snapshot synced with `target` (stored without a target: the account's, as before devices). */
function readLastSynced(userId: string, target: string): string | null {
  try {
    const raw = window.localStorage.getItem(LAST_SYNC_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { userId?: string; key?: string; target?: string }) : null;
    return parsed?.userId === userId && (parsed.target ?? "account") === target && typeof parsed.key === "string" ? parsed.key : null;
  } catch {
    return null;
  }
}

/** Whether something was ever synced here for this user, whatever the target. */
function syncedBefore(userId: string): string | null {
  try {
    const raw = window.localStorage.getItem(LAST_SYNC_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { userId?: string; target?: string }) : null;
    return parsed?.userId === userId ? (parsed.target ?? "account") : null;
  } catch {
    return null;
  }
}

function writeLastSynced(userId: string, target: string, key: string) {
  try {
    window.localStorage.setItem(LAST_SYNC_STORAGE_KEY, JSON.stringify({ userId, target, key }));
  } catch {
    /* ignore */
  }
}

/**
 * Keeps the appearance settings in public.user_themes in step with this device.
 *
 * - On sign-in (and whenever the tab becomes visible again) the row is fetched.
 *   If this device has no unsynced edits the remote settings are adopted;
 *   if it does, local wins and is pushed. A device that has never synced and
 *   still has the default appearance always adopts the remote row.
 * - Afterwards every local change is upserted, debounced.
 *
 * A device with an appearance of its own (public.devices.appearance, set in Account › Devices)
 * keeps it there instead: the same rules apply against its device row, and only the saved themes
 * still go to user_themes. When a device switches between its own appearance and the account's,
 * it adopts the one it switched to.
 *
 * Signed-out use keeps working from localStorage alone.
 */
export function useUserThemeSync(options: {
  /** True once localStorage has been read into state. */
  ready: boolean;
  current: AppearanceSnapshot;
  adopt: (remote: Partial<AppearanceSnapshot>) => void;
}) {
  const { ready, current, adopt } = options;
  const { session } = useSession();
  const userId = session?.user.id;
  const { device, settled: deviceSettled } = useCurrentDeviceState();
  const target: SyncTarget = device?.appearance ? { kind: "device", deviceId: device.id } : { kind: "account" };
  const targetId = targetKey(target);
  const targetRef = useRef(target);
  targetRef.current = target;
  const deviceRef = useRef<Device | null>(device);
  deviceRef.current = device;
  const [synced, setSynced] = useState(false);
  const lastSynced = useRef<string | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const adoptRef = useRef(adopt);
  adoptRef.current = adopt;
  const currentKey = keyOf(current);

  const push = useCallback(async (uid: string, snapshot: AppearanceSnapshot) => {
    const key = keyOf(snapshot);
    const to = targetRef.current;
    if (to.kind === "device") {
      const appearance = deviceAppearanceOf(snapshot);
      const [deviceResult, themesResult] = await Promise.all([
        supabase.from("devices").update({ appearance: appearance as unknown as Json }).eq("id", to.deviceId).select("*").maybeSingle(),
        supabase.from("user_themes").upsert({ user_id: uid, saved_themes: snapshot.savedThemes as unknown as Json }, { onConflict: "user_id" }),
      ]);
      const error = deviceResult.error ?? themesResult.error;
      if (error) {
        console.warn("Could not sync this device's appearance", error);
        return;
      }
      if (deviceResult.data) updateCurrentDevice(deviceResult.data as unknown as Device);
    } else {
      const { error } = await supabase.from("user_themes").upsert(
        {
          user_id: uid,
          mode: snapshot.mode,
          accent_color: snapshot.accentColor,
          engine: snapshot.engine,
          theme: snapshot.theme as Json,
          saved_themes: snapshot.savedThemes as unknown as Json,
        },
        { onConflict: "user_id" },
      );
      if (error) {
        console.warn("Could not sync appearance settings", error);
        return;
      }
    }
    lastSynced.current = key;
    writeLastSynced(uid, targetKey(to), key);
  }, []);

  const reconcile = useCallback(
    async (uid: string) => {
      const to = targetRef.current;
      const toKey = targetKey(to);
      const local = currentRef.current;

      // This device may have been given (or lost) its own appearance on another device.
      const ownDevice = deviceRef.current;
      let deviceRow: Device | null = null;
      if (ownDevice) {
        const { data } = await supabase.from("devices").select("*").eq("id", ownDevice.id).maybeSingle();
        deviceRow = (data as unknown as Device | null) ?? null;
        if (deviceRow && !deviceRow.appearance !== !ownDevice.appearance) {
          // The target changes: the effect runs again with the new one.
          updateCurrentDevice(deviceRow);
          return false;
        }
      }

      const themes = await supabase.from("user_themes").select("*").eq("user_id", uid).maybeSingle();
      if (themes.error) {
        console.warn("Could not load appearance settings", themes.error);
        return false;
      }
      const savedThemes = Array.isArray(themes.data?.saved_themes) ? (themes.data.saved_themes as unknown as SavedTheme[]) : [];
      let remote: Partial<AppearanceSnapshot> | null = null;
      if (to.kind === "device") {
        const appearance = deviceRow?.appearance ?? ownDevice?.appearance;
        if (appearance) remote = { ...snapshotFromRow(appearance, local.mode), savedThemes };
      } else if (themes.data) {
        remote = { ...snapshotFromRow(themes.data, local.mode), savedThemes };
      }

      const stored = lastSynced.current ?? readLastSynced(uid, toKey);
      // Switching between the account's appearance and the device's own: take the one switched to.
      const switched = stored === null && syncedBefore(uid) !== null && syncedBefore(uid) !== toKey;
      const baseline = stored ?? defaultKey();
      const hasLocalEdits = !switched && keyOf(local) !== baseline;

      if (remote && !hasLocalEdits) {
        const key = keyOf({ ...local, ...remote } as AppearanceSnapshot);
        lastSynced.current = key;
        writeLastSynced(uid, toKey, key);
        if (key !== keyOf(local)) adoptRef.current(remote);
      } else if (hasLocalEdits) {
        await push(uid, local);
      } else {
        lastSynced.current = keyOf(local);
        writeLastSynced(uid, toKey, lastSynced.current);
      }
      return true;
    },
    [push],
  );

  // Signed in, wait until this device has registered (or failed to), so it's known whether it
  // has an appearance of its own before anything is adopted or pushed.
  const waiting = !!userId && !deviceSettled;

  useEffect(() => {
    lastSynced.current = null;
    if (!ready || !userId || waiting) {
      setSynced(false);
      return;
    }
    let cancelled = false;
    setSynced(false);
    void reconcile(userId).then((ok) => {
      if (!cancelled && ok) setSynced(true);
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") void reconcile(userId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, userId, waiting, targetId, reconcile]);

  useEffect(() => {
    if (!synced || !userId || currentKey === lastSynced.current) return;
    const timer = window.setTimeout(() => void push(userId, currentRef.current), PUSH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [synced, userId, currentKey, push]);
}
