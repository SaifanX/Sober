# Sober

An Android distraction blocker and stripped-down social media client I built because normal app blockers either lagged when switching apps or got too easy to bypass after two weeks.

Everything runs offline on the phone using a local Kotlin AccessibilityService + native `WindowManager` overlay, with SQLite for rules and optional Bring-Your-Own-Key (BYOK) AI helpers if you want them.

## What it does

- **0ms Native Lock Screen (`modules/guardian-blocker`):** Instead of opening a slow React Native screen or WebView when you tap a blocked app, Kotlin inflates a plain pitch-black Android XML layout (`TYPE_APPLICATION_OVERLAY`) directly over the app.
- **Two Lock Modes:**
  - **Typing Friction Gate:** Forces you to type a 20+ word sentence cleanly to get a 5-minute grace window. Paste, autofill, and keyboard suggestions are turned off, and any typo resets the box to empty.
  - **Hard Lock:** No typing bypass at all — only a **Return Home** button that drops you back to the launcher.
- **Browser URL & Anti-Bypass Checks:** Reads supported browser address bars (like Chrome's `url_bar`) to block specific paths like `instagram.com/reels` or `m.youtube.com/shorts`, blocks Play Store + unmapped browsers during focus sessions, and can lock Android Settings when Strict Mode is on.
- **Clean IG & Clean YT (`react-native-webview`):** Opens Instagram straight into `/direct/inbox/` and YouTube on `m.youtube.com`, injecting CSS + a `history.pushState`/`MutationObserver` hook so feeds, Reels, Explore, Shorts, and related video grids stay hidden while DMs and YouTube search still work.
- **Optional BYOK AI (`src/ai/byokClient.ts`):** Off by default. If you paste your own Gemini or OpenAI key into `expo-secure-store`, it can pre-cache rotating friction sentences, map plain-English rule requests to your installed packages, warn you if you drift off-topic inside Clean YT, repair broken CSS selectors, or write a 2-line daily summary of when you got intercepted.

## Tech Stack

- **App / UI:** Expo SDK 58, React Native (TypeScript), React Navigation, Reanimated, Haptics
- **Storage:** `expo-sqlite` (`sober.db`) + `expo-secure-store` (for optional API key)
- **Native Android:** Local Expo Module in Kotlin (`GuardianAccessibilityService`, `OverlayManager`, `GuardianStateStore`) + custom Expo config plugin (`plugins/withGuardianAndroid.js`)

## Note on Expo Go

Expo Go **won't work** for this project because it doesn't include the custom Kotlin accessibility service, `SYSTEM_ALERT_WINDOW` overlay, or manifest permissions. You need a development build or an APK built with EAS / Android Studio.

## Building & Running on Android

### Option 1: EAS Cloud Build (APK)

```bash
npm install
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

Download and install the generated `.apk` on your phone.

### Option 2: Local Build (requires Android Studio / SDK)

```bash
npm install
npx expo prebuild --platform android --clean
npx expo run:android
```

## First-Time Android Setup

When you open Sober, it checks four permissions before letting you into the dashboard:

1. **Accessibility Service:** On Android 13+, tap the disabled **Sober** toggle first, dismiss the *Restricted setting* popup, tap **Open App Info** -> top-right **⋮** -> **Allow restricted settings**, then come back and enable Sober.
2. **Display Over Other Apps:** Needed for the native lock overlay.
3. **Usage Access:** Helps track foreground app transitions reliably.
4. **Unrestricted Battery:** Prevents Android from killing the service. On Samsung One UI, also add Sober to **Never sleeping apps** under *Device Care -> Battery -> Background usage limits*.
