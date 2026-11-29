---
sidebar_position: 3
title: Android (Capacitor)
---

# Android (Capacitor)

Android's WebView won't hand a custom scheme to the page's `fetch` (Chromium refuses non-HTTP
schemes before any interception), so in the Android app:

- **Inside the app**, the patched `fetch` answers hm://, exactly as in the [browser](./web.md).
- **From other apps**, `hm://` links open Spacify on the page they stand for.

## hm:// links

The activity has an intent filter for the scheme:

```xml title="android/app/src/main/AndroidManifest.xml"
<intent-filter>
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="hm" />
</intent-filter>
```

`@capacitor/app` delivers the link (`appUrlOpen`, or `getLaunchUrl()` on a cold start) and Spacify's
`installNativeApp()` (`src/lib/nativeApp.ts`) hands it to gondol:

```ts
if (isHermesUri(url)) {
  if (!openHermesLink(url, navigate)) navigate("/");
  return;
}
```

So `hm://ideas/idea/my-first-idea` opens the idea, `hm://ideas` the Ideas app, and a function URI or
a hidden app the start page. Links only *open pages*: a link never runs a function or changes data.

:::info
The intent filter is part of the APK, so links need an APK built after it was added. The web app
inside updates on its own (live updates), so the in-app `fetch` works with any APK.
:::

## iOS

There is no iOS app yet. The same approach applies: `CFBundleURLSchemes` with `hm`, and
`appUrlOpen` handed to `openHermesLink()`.
