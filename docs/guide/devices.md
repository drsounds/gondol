# Devices

Gondol keeps track of the devices (browsers, desktop apps, phone apps) each account is used on, in
the app's `devices` table (`src/devices/`).

## How a device knows itself

The first time the app runs somewhere it makes up a random key and keeps it in localStorage
(`devices/deviceKey.ts`), so a browser profile, the desktop app and the Android app are each one
device. Accounts signed in on the same device get a row each.

- `createSupabaseFetch` sends the key as `x-gondol-device` on every REST request, and the app router
  client (`api/client.ts`) on every call to the router, which passes it on to the database.
- When someone signs in, and when the app comes back into view after 15 minutes, the device calls
  `register_device()` (`useDeviceRegistration()`, mounted by `UserThemeProvider`). It creates the
  row with the name the device suggests ("Chrome on macOS", "Desktop app on Windows", "Android app")
  or refreshes what it reports and `last_seen_at`, keeping a name the user gave it.
- `useCurrentDevice()` is this device's row; `useDevices()` lists the account's devices.

## What a device is tied to

The database resolves the header with `request_device_id()` (the signed-in account's device with
that key, else NULL). Spacify fills `streams.device_id` (so a play or a tracked task knows where it
happened) and `event_log.device_id` (the audit trail) from it in BEFORE INSERT triggers. Any other
table that should remember the device can use the same `set_request_device_id()` trigger.

## A style per device

A device's `appearance` (jsonb: `mode`, `accentColor`, `engine`, `theme`, the theme including its
shell/layout preferences) is NULL while it follows the account's appearance (`user_themes`). Once
it has one, `useUserThemeSync` syncs the device's appearance with its row instead; saved themes
stay the account's. Switching between the two, here or from another device, adopts the one
switched to.

`<DevicesPanel basePath="/account/devices"/>` (`devices/DevicesPanel.tsx`) lists the devices with
their kind, last use and style; each row's menu edits it, gives it its own style or the account's,
copies this device's style to it or removes it. Its routed edit sheet (`<basePath>/<device>/edit`,
a route the app adds) renames it and picks its style: the account's, its own, this device's
current one or one of the saved themes.
