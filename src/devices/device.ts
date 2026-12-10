import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "../supabase/client";
import { useSession } from "../supabase/useSession";
import { isDesktopApp } from "../shell/desktopApp";
import { deviceKey } from "./deviceKey";

export { DEVICE_HEADER, deviceKey } from "./deviceKey";

/**
 * Devices: every browser, desktop app and phone app an account is used on (public.devices).
 *
 * Each device makes up a random key the first time it runs and keeps it in localStorage (so a
 * browser profile, the desktop app and the Android app are each one device, shared by every
 * account signed in there; the row is per account). It names itself in the `x-gondol-device`
 * header on every REST request (createSupabaseFetch) and every app router call, which is how the
 * database ties streams and the audit trail (event_log.device_id) to the device a write came from.
 * When someone signs in (and when the app comes back after a while) the device registers itself
 * with register_device(), which creates its row or refreshes what it reports and when it was last
 * seen. A device can have its own appearance (`appearance`, see theme/useUserThemeSync.ts).
 */

export type DevicePlatform = "web" | "desktop" | "android" | "ios";
export type DeviceFormFactor = "phone" | "tablet" | "desktop";
export const DEVICE_PLATFORMS: DevicePlatform[] = ["web", "desktop", "android", "ios"];
export const DEVICE_FORM_FACTORS: DeviceFormFactor[] = ["phone", "tablet", "desktop"];

/** One public.devices row. */
export interface Device {
  id: string;
  user_id: string;
  device_key: string;
  name: string;
  platform: DevicePlatform;
  form_factor: DeviceFormFactor;
  os: string | null;
  browser: string | null;
  user_agent: string | null;
  /** The device's own appearance (theme/useUserThemeSync's DeviceAppearance), or null for the account's. */
  appearance: Record<string, unknown> | null;
  first_seen_at: string;
  last_seen_at: string;
  identifier: string;
  slug: string;
}

/** Registering again when the app comes back refreshes last_seen_at, at most this often. */
const REFRESH_MS = 15 * 60 * 1000;

interface Capacitorish {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

/** What this device can tell about itself, and the name it suggests for itself ("Chrome on macOS"). */
export function describeDevice(): {
  name: string;
  platform: DevicePlatform;
  formFactor: DeviceFormFactor;
  os: string | null;
  browser: string | null;
  userAgent: string | null;
} {
  if (typeof navigator === "undefined") {
    return { name: "Device", platform: "web", formFactor: "desktop", os: null, browser: null, userAgent: null };
  }
  const ua = navigator.userAgent;
  const capacitor = (globalThis as { Capacitor?: Capacitorish }).Capacitor;
  const native = capacitor?.isNativePlatform?.() ? capacitor.getPlatform?.() : null;

  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? /iPad/.test(ua) || /Macintosh/.test(ua) ? "iPadOS" : "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "macOS"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /SamsungBrowser/.test(ua)
          ? "Samsung Internet"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null;
  const platform: DevicePlatform =
    native === "android" ? "android" : native === "ios" ? "ios" : isDesktopApp() || /Electron\//.test(ua) ? "desktop" : "web";
  const formFactor: DeviceFormFactor =
    /iPad|Tablet/i.test(ua) || (os === "Android" && !/Mobile/i.test(ua)) || os === "iPadOS"
      ? "tablet"
      : /Mobi|iPhone|Android/i.test(ua)
        ? "phone"
        : "desktop";
  const name =
    platform === "desktop"
      ? `Desktop app${os ? ` on ${os}` : ""}`
      : platform === "android" || platform === "ios"
        ? `${os ?? "Phone"} app`
        : `${browser ?? "Browser"}${os ? ` on ${os}` : ""}`;
  return { name, platform, formFactor, os, browser, userAgent: ua.slice(0, 1000) };
}

// ── This device's row ──────────────────────────────────────────────────────────────────────────

/** This device's row for the signed-in account; `settled` once registering has answered (either way). */
export interface CurrentDeviceState {
  device: Device | null;
  settled: boolean;
}

const UNSETTLED: CurrentDeviceState = { device: null, settled: false };
let state: CurrentDeviceState = UNSETTLED;
const listeners = new Set<() => void>();

function setState(next: CurrentDeviceState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Replaces this device's row after a change made elsewhere (DevicesPanel). */
export function updateCurrentDevice(next: Device): void {
  if (next.device_key === deviceKey()) setState({ device: next, settled: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** This device's row and whether registering has answered yet. */
export function useCurrentDeviceState(): CurrentDeviceState {
  return useSyncExternalStore(subscribe, () => state, () => UNSETTLED);
}

/** This device's row once it has registered for the signed-in account, else null. */
export function useCurrentDevice(): Device | null {
  return useCurrentDeviceState().device;
}

/** Registers this device for the signed-in user. */
export async function registerDevice(): Promise<Device | null> {
  const key = deviceKey();
  if (!key) return null;
  const info = describeDevice();
  const { data, error } = await supabase.rpc("register_device", {
    p_device_key: key,
    p_name: info.name,
    p_platform: info.platform,
    p_form_factor: info.formFactor,
    p_os: info.os,
    p_browser: info.browser,
    p_user_agent: info.userAgent,
  });
  if (error) {
    // An app whose database has no devices yet keeps working without them.
    console.warn("Could not register this device", error);
    setState({ device: state.device, settled: true });
    return null;
  }
  const row = data as unknown as Device;
  setState({ device: row, settled: true });
  return row;
}

/**
 * Registers this device whenever someone signs in, and again when the app comes back into view
 * after a while. Mounted once, by UserThemeProvider.
 */
export function useDeviceRegistration(): void {
  const { session } = useSession();
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) {
      setState(UNSETTLED);
      return;
    }
    let last = Date.now();
    void registerDevice();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < REFRESH_MS) return;
      last = Date.now();
      void registerDevice();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [userId]);
}
