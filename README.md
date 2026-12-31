# Sober

An Android distraction blocker built in Expo (React Native) and Kotlin that stays offline-first and fast.

## What it does

- **Native 0ms Lock Overlay (`modules/guardian-blocker`):** Runs an Android `AccessibilityService` + `WindowManager` (`TYPE_APPLICATION_OVERLAY`) screen directly over blocked apps and websites without clearing their back-stack.
- **Three Unlock Styles:**
  - **10s Hold:** Press and hold for 10 seconds to borrow a 5-minute pass.
  - **Type Phrase:** Type a short grounding phrase cleanly (paste, autofill, and keyboard suggestions disabled).
  - **Hard Lock:** Return to Home only — no temporary bypasses.
- **Borrowed Time + Screen-Off Snap:** Every 5-minute pass adds 5m of Focus Debt onto your next Focus Session and snaps locked again the moment your screen turns off (`ACTION_SCREEN_OFF`).
- **Daily App Time Limits:** Tracks foreground app minutes via Android `UsageEvents` so you can set 15m / 30m / 60m daily budgets instead of all-or-nothing blocking.
- **In-App Shorts & Reels Blocker:** Automatically bounces back out of Instagram Reels, Instagram Explore, YouTube Shorts, Snapchat Spotlight, and Reddit vertical video feeds inside native apps and browsers.
- **Recurring Schedules & Quick Tile:** Set daily/overnight focus schedules (`Night Wind-Down`, `Morning Deep Work`, or custom windows) and toggle 25-minute focus sessions from your Android Quick Settings shade (`Sober Focus`).
- **Smart Strict Mode:** Protects Sober inside Android Settings (Accessibility / App Info / Admin) while leaving Wi-Fi, Bluetooth, and Display settings usable.
- **Optional BYOK AI (`src/ai/byokClient.ts`):** Off by default. Works with Google Gemini, OpenAI, JarvisLabs, OpenRouter, Groq, or any OpenAI-compatible base URL + selectable model ID.

## Building & Running on Android

Expo Go cannot run Sober because it relies on a custom Kotlin AccessibilityService and `SYSTEM_ALERT_WINDOW` overlays.

### EAS Cloud APK Build

```bash
npm install
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

### Local Build (Android Studio / SDK)

```bash
npm install
npx expo prebuild --platform android --clean
npx expo run:android
```
