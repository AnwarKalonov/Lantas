# Lantas for Android

The Lantas agent in an Expo React Native app. Same look, same chats, same tools — made for a phone. It works on its own and syncs with your computer when the two are on the same Wi-Fi.

Hosted providers, custom providers and local models work. Local models (Lantas Local, Ollama, LM Studio, llama.cpp) run through Lantas on your computer when the phone is paired: pick the “This computer” provider in the model picker. The APK also has the Lantas notch on the phone.

## What it does

- **Chat and agent** with the hosted providers you use on the desktop (Anthropic, OpenAI, Google, OpenRouter, DeepSeek, Mistral, Groq, xAI, Together, Fireworks, Perplexity, custom OpenAI-compatible), streamed live. Add a model id in **Settings → Providers** if a provider lists none.
- **Browser use** — an in-app WebView the agent opens, reads, clicks, types in, scrolls and snaps. It runs hidden while the agent works; tap **Browser** to watch or take over.
- **Phone use** — in the Lantas APK, an Android accessibility service adapted from OpenPhoneUse (MIT) reads the screen as a numbered list and lets the agent tap by element number, text or point, long-press, type, scroll, swipe, open apps and links, list apps and run a batch of steps. Every action returns the fresh screen so weak and strong models can follow it. The APK also controls media volume, mute, play/pause, next and previous track, and **Music by name** on the phone itself. Screenshots (saved to Photos), flashlight, brightness, vibrate, rotate, open links, apps and settings, calls, texts, email, maps, clipboard, speech and sharing work too. In Expo Go, screen control and media keys go through the paired computer's ADB link instead.
- **Notch** — the APK draws a macOS-style Lantas notch on the camera cutout, or a floating capsule, from Settings → Mobile control → Notch. It is hosted by Lantas's accessibility service, so it sits over the status bar and camera and gets taps there; with accessibility off and display over other apps on, it falls back below the status bar. By default it is hidden at rest: tap the camera to open the one-line Lantas AI bar. Swipe left or right between **Lantas AI**, **Shelf & Clipboard** and the **Music player** (music plays only while a player is active). The closed notch shows a running phone Clock timer (tap for Pause / Resume, +1 min, Stop, Open) and the playing song's cover with moving bars (tap for the player: cover, name, wavy seek, previous / play-pause / next; swipe sideways to skip). Share a photo or file to Lantas from any app and it saves to the Shelf; Shelf & Clipboard lists clips and shelf files with Phone / Desktop labels and × delete, and syncs with the paired computer's phone server (`scripts/phone-server.mjs`). Long-press the closed notch or use Settings to change look (Black, Graphite, Frosted, Outlined, Lantas), size, shape (Notch, Capsule), hidden mode and position. No Lantas timer. Notification access is optional (music info and the Clock timer). Original Kotlin code; Smart Island (GPL-3.0), Boring Notch and other smart-notch repos were feature and look references only.
- **Files** — projects live in the app's own folder. With **All files access** (APK), the agent can also list, read and write real phone storage: `/sdcard/Download`, `/sdcard/Documents`, `/sdcard/DCIM` and more.
- **Music** — find a song on YouTube Music and open it in the music app or browser; in the APK it also plays by name on the phone's media session.
- **Web search and page fetch.**
- **Computer use** — when paired with your computer, the agent can change its volume, mute, take a screenshot, open a link and control playback. Without pairing it says the computer is not connected.
- **Runs offline** — chats and settings are saved on the phone. Sending a message works whenever the provider is reachable; the computer is optional.

## Connect to your computer

On the computer, open Lantas → **Settings → Phone** and tap **Start server**. The desktop app starts the bundled phone server and shows a 6-digit pairing code and a Wi-Fi address, for example `http://192.168.1.20:47820`. Keep Lantas open. (The phone server needs Node.js on the computer. From the source folder `npm run phone-server` does the same thing in a terminal.)

On the phone: **Settings → Computer → Server address**, type the address, tap **Pair**, then type the 6-digit code. The phone and the computer must be on the same Wi-Fi.

The paired computer also gives the phone's model picker a **This computer** provider. It streams chat through the computer to Lantas Local, Ollama, LM Studio, llama.cpp or a local Custom provider, so the phone can use the computer's local models.

After pairing, both sides sync by themselves: when the app opens, comes back to the front, when the network returns, every 20 seconds and shortly after each reply. Chats merge both ways (new messages on either side are kept), deletions travel both ways, and settings and provider keys are shared. Chats made offline on the phone go to the computer on the next sync — no memory is lost.

The desktop app reads `sessions.json` when it starts. If you synced chats or changed settings from the phone, restart Lantas on the computer to see them. If Lantas for desktop is open while you sync, it can write its own copy of `sessions.json` over the last sync — start the phone server, sync, then restart the desktop app.

The server uses port `47820`. Set `LANTAS_PHONE_PORT` to change it. Data lives next to the desktop app's data: `~/Library/Application Support/Lantas` on macOS, `~/.local/share/Lantas` on Linux, `%APPDATA%\Lantas` on Windows. On Windows, allow Node.js through the firewall on private networks the first time.

## Run the app

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go on Android (Expo Go with SDK 58). The phone and the computer running Expo must be able to reach each other; on different networks use `npx expo start --tunnel`.

Expo Go cannot add Android's accessibility service, All files access or native media volume. In Expo Go, mobile control and media keys use the paired computer's ADB link instead.

### The Lantas APK

Download the APK at [lantas-download.vercel.app](https://lantas-download.vercel.app) (Android app), or build it:

```bash
cd mobile
npm install
npx expo prebuild --platform android --no-install
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

The APK is `android/app/build/outputs/apk/release/app-release.apk`. The build needs JDK 17 and the Android SDK (platform 37, build tools 37.0.0, NDK 27.1.12297006). It is signed with the debug key: it is a development build, not a Play Store release. `app.json` sets `usesCleartextTraffic` so the app can reach the phone server over local HTTP.

After installing the APK, open **Settings → Permissions → On this phone**:

- **Accessibility service** — tap **Turn on accessibility**, then tap Lantas and switch it on. This lets the assistant read the screen and tap, type and swipe.
- **All files access** — tap **Allow all files** so the assistant can read and write `/sdcard/...`.
- **Keep Lantas awake** (optional) — battery settings, so Android does not stop a long task.

The native code lives in `android/app/src/main/java/app/lantas/mobile/device/` (`LantasDeviceModule.kt`, `LantasAccessibilityService.kt`, `UiNode.kt`, `LantasDevicePackage.kt`, `LantasNotchService.kt`, `LantasNotchView.kt`, `LantasNotchMascot.kt`, `LantasNotchData.kt`, `LantasBoardStore.kt`, `LantasNotificationListener.kt`). The screen model follows OpenPhoneUse (MIT); see `THIRD_PARTY_NOTICES.md`. Turn on **Settings → Mobile control → Notch** and Lantas accessibility (so the notch sits on the camera; display over other apps is only a fallback below the status bar). Every native call is optional: when the module is absent (Expo Go) the app falls back to the computer link.

## Layout

- `App.tsx` — root: providers, always-mounted WebView host, chat/browser layers, settings, sidebar, torch camera.
- `src/lib/` — `store.tsx` (state, persistence, auto-sync, pairing), `agent.ts` (streaming loop, tool parsing), `tools.ts`, `browser.ts` (WebView bridge), `phone.ts`, `device.ts` (native module bridge), `files.ts`, `music.ts`, `providers.ts`, `providersData.ts`, `sync.ts`, `prompt.ts`, `text.ts`, `util.ts`, `uiBridge.ts`, `types.ts`.
- `src/components/` — `ChatScreens.tsx`, `Composer.tsx`, `BrowserScreen.tsx`, `Sidebar.tsx`, `SettingsScreen.tsx` (grouped settings home with search), `MoreSettings.tsx` (settings panels), `ModelPicker.tsx`, `Markdown.tsx`, `Mascot.tsx`.
- `android/` — the Android project checked in, including the native `LantasDevice` module and accessibility service.
- `../scripts/phone-server.mjs` — the computer side of the sync and local-model proxy (no dependencies).
