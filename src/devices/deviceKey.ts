/**
 * This device's key (devices/device.ts): made up the first time the app runs here and kept in
 * localStorage. Kept apart from device.ts so the Supabase fetch can read it without importing the
 * client it is part of.
 */

export const DEVICE_HEADER = "x-gondol-device";

const KEY_STORAGE = "gondol-device-key";
const KEY_FORMAT = /^[A-Za-z0-9_-]{16,128}$/;

let memoryKey: string | null = null;

function randomKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** This device's key, made up and stored the first time; null outside a browser or without storage. */
export function deviceKey(): string | null {
  if (typeof window === "undefined") return null;
  if (memoryKey) return memoryKey;
  try {
    const stored = window.localStorage.getItem(KEY_STORAGE);
    if (stored && KEY_FORMAT.test(stored)) return (memoryKey = stored);
    const next = randomKey();
    window.localStorage.setItem(KEY_STORAGE, next);
    return (memoryKey = next);
  } catch {
    // Storage blocked: no stable key, so no device (rather than a new one on every page load).
    return null;
  }
}
