<p align="center">
  <img src="public-repo/assets/img/mark.png" alt="Lantas mark" width="96">
</p>

<h1 align="center">Lantas</h1>

<p align="center"><b>Ask, build or browse.</b> Chat, code, a real browser and your own screen in one free desktop app — with a notch that lives where the camera already is.</p>

<p align="center">
  <a href="https://lantasapp.vercel.app">Website</a> ·
  <a href="https://lantasapp.vercel.app/download.html">Download</a> ·
  <a href="https://lantasapp.vercel.app/docs.html">Docs</a> ·
  <a href="https://lantasapp.vercel.app/forum.html">Forum</a> ·
  <a href="https://lantasapp.vercel.app/versions.html">Versions</a> ·
  <a href="https://github.com/AnwarKalonov/Lantas/releases">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/AnwarKalonov/Lantas/releases"><img src="https://img.shields.io/github/downloads/AnwarKalonov/Lantas/total?style=flat-square&amp;label=downloads&amp;color=2c6a4e" alt="Total downloads"></a>
</p>

---

**Lantas 1.65.0 — released 1 January 2027. Free for macOS, Windows and Linux.**

This repository is the public home of Lantas. It holds the app source, the notch helpers, the CLI, the Chrome extension, the browser engine, the website, the community forum and the release tooling. You do not need any of it to download, install or use Lantas — the release builds are under [Releases](https://github.com/AnwarKalonov/Lantas/releases).

## Screenshots

Real screenshots of Lantas 1.65.0 in dark mode, taken from the running app.

| Home | Chat |
| --- | --- |
| ![Lantas Home in dark mode](public-repo/assets/img/app-home-dark.png) | ![Lantas Chat in dark mode](public-repo/assets/img/app-chat-dark.png) |
| **Lantas Browser** | **Settings** |
| ![Lantas Browser in dark mode](public-repo/assets/img/app-browser-dark.png) | ![Lantas Settings in dark mode](public-repo/assets/img/app-settings-dark.png) |

## What's new in 1.65

- **Play a song by name.** Ask Lantas to play a song and it searches YouTube Music for the top match and opens it in your browser, where it starts at once. Pause, resume, next, previous and the current track work the same way. Spotify, Apple Music and SoundCloud can be picked as the provider.
- **Found files open on click.** A file card from a search or a download opens the file in its default app, and a folder opens in Finder. Lantas can also open any file itself with its computer and screen tools.
- **Volume, media keys and screenshots.** Computer control adds volume up and down, mute, play or pause and skip songs, and a screenshot saved to the Desktop and shown as a card.
- **Local models work again.** Every downloaded local model gets a short instruction prompt and a 32K context window (8K for Gemma 2 2B), so the first message fits; local chat history is made valid for each model's template.
- **Also in the 1.6 series:** a smoother notch spring, slide-only page changes, one flat dark chat, restyle Lantas from chat, shareable `.lantas-theme` files, real Ollama and LM Studio model lists, an Overview in the context panel, and artifact cards and LaTeX back.

Full history: [CHANGELOG.md](CHANGELOG.md).

### Platform status

- **macOS** — fully tested. macOS 11 or newer, Apple silicon and Intel.
- **Windows** and **Linux** — new in 1.60 and **not fully tested yet**. Windows 10/11 x64 setup, Linux x64 AppImage and `.deb`. If something goes wrong, please [tell us in the forum](https://lantasapp.vercel.app/forum.html).

## What Lantas is

Lantas is a free desktop agent. One window holds:

- **Chat** — ask in one sentence, watch each step arrive as it happens, and take the wheel back at any time.
- **Code** — edits arrive as diffs you can keep or drop, with a workspace and a to-do list that stays under the thread.
- **A real browser** — pages are read and clicked by label, in Lantas Browser or in your own Chrome with the extension.
- **The notch** — the app's front door on a Mac: music, timers, clipboard, shelf and the live agent bar, drawn inside the notch itself.
- **Computer control** — let the agent use your own screen on macOS.

There is no account in the app, no trial, no telemetry and no subscription. Keys stay in the app on your computer. Use a hosted provider key you already have, or point Lantas at Ollama or LM Studio, which need none.

## Download and install

Pick the build for your computer on the [download page](https://lantasapp.vercel.app/download.html), or run the installer in a terminal:

```bash
curl -fsSL https://lantasapp.vercel.app/install.sh | bash
```

```powershell
irm https://lantasapp.vercel.app/install.ps1 | iex
```

| System | File |
| --- | --- |
| macOS · Apple silicon | [`Lantas-1.65.0-arm64.dmg`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/Lantas-1.65.0-arm64.dmg) |
| macOS · Intel | [`Lantas-1.65.0-x64.dmg`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/Lantas-1.65.0-x64.dmg) |
| Windows · x64 | [`Lantas-1.65.0-x64-setup.exe`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/Lantas-1.65.0-x64-setup.exe) |
| Linux · x64 | [`Lantas-1.65.0-amd64.AppImage`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/Lantas-1.65.0-amd64.AppImage) · [`Lantas-1.65.0-amd64.deb`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/Lantas-1.65.0-amd64.deb) |
| Chrome extension | [`chrome-extension.zip`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.65.0/chrome-extension.zip) |

Then add a provider key in **Settings → Providers** — or point Lantas at Ollama or LM Studio — and ask for your first task. More in the [docs](https://lantasapp.vercel.app/docs.html) and the [quickstart](https://lantasapp.vercel.app/docs.html#quickstart).

## Lantas for Android

`mobile/` holds the Android app: an Expo React Native app with the same chats, providers, browser use and agent loop, plus phone use instead of computer use. In the Lantas APK the assistant reads a numbered screen list and taps, types, scrolls, swipes and opens apps by element number, text or point, with batch steps and a fresh screen after every action so any model can follow it. The APK also has the Lantas notch at the camera cutout, or as a floating capsule: hidden at rest by default, so you tap the camera and the simple one-line AI bar opens (same format as the Lantas notch on the Mac). Swipe left or right between Lantas AI, Shelf & Clipboard and the Music player (only while music plays). A playing song shows its cover and moving bars in the closed notch with a player page (cover, name, wavy seek, previous / play-pause / next); a running phone Clock timer shows its countdown in the closed notch and expands to Pause / Resume, +1 min and Stop using the Clock notification's own actions. Share a photo or file to Lantas from any app to save it to the Shelf; clipboard history and the Shelf sync with the paired computer, each item marked Phone or Desktop and deletable on either side. Long-press or use Customize to change the look, size, shape (Notch or Capsule), hidden mode or position. Lantas has no timer of its own. Extra phone actions are volume, mute, screenshots, flashlight, brightness, vibrate, open links and apps, calls, texts, maps and speech. No local models on the phone itself; paired with the computer, its local models work on the phone.

- **Works offline** — chats are saved on the phone.
- **Syncs with the computer** — run `npm run phone-server` on the computer, pair once with the 6-digit code, and chats, deletions and settings merge both ways safely.
- **Computer use** — when paired, the agent can change the computer's volume, take a screenshot, open a link and control playback.

Run it in `mobile/` with `npx expo start` and scan the QR code with Expo Go on Android. See [mobile/README.md](mobile/README.md) for pairing and build notes.

## Website, account and forum

Everything in `public-repo/` is the static website that Vercel serves at **https://lantasapp.vercel.app**:

- **Pages** — `index.html` (home, demo film, notch video, app tour, computer control, what's new), `docs.html`, `download.html`, `versions.html`, `avatars.html`, `privacy.html`, `terms.html`.
- **Account** — `signup.html` and `account.html`. An account is optional and only for the forum. Sign up with email and password, or with the **Google** or **GitHub** buttons. The page reads the Supabase provider settings, so a provider that is switched off shows **Soon** and stays disabled. Email sign-up and sign-in work too.
- **Forum** — `forum.html`. Anyone can read threads, search and filter by topic (Questions, Issues, Ideas) and tag. Posts use Markdown with preview, up to 4 tags and up to 5 attachments (images or PDF, 5 MB each). Posting a thread or a reply needs an account. Each signed-in user can delete their own threads and replies.
- **Data and security** — accounts, profiles, threads and replies live in Supabase (project `htcrvyjxmkgdoczfelbl`). Row-level security lets everyone read public forum content and lets a signed-in user insert, change or delete only their own rows. The site uses only Supabase's publishable key; the secret key is never shipped in the website.
- **ChatGPT Plus as a provider** — not part of 1.65. "Sign in with ChatGPT" for third-party apps needs OpenAI's approval and a new app build, so the site has no button for it. Use an OpenAI API key from [platform.openai.com](https://platform.openai.com/api-keys) in Settings → Providers.

The demo film (`public-repo/assets/demos/lantas-1.60-demo.mp4`) has music and narration. The notch section plays one recorded loop straight through: `public-repo/assets/notch/full.mp4`.

See the [privacy page](https://lantasapp.vercel.app/privacy.html) and the [terms](https://lantasapp.vercel.app/terms.html) for what the website stores.

## Repository layout

```
.
├── README.md                     this file
├── LICENSE                       Lantas License 1.0
├── NOTICE                        copyright and credit notice
├── THIRD_PARTY_NOTICES.md        licences of third-party parts
├── CHANGELOG.md                  every public version
├── RELEASE_NOTES.md              body of the next GitHub release
├── package.json, vite.config.ts, tsconfig.json, index.html   app build config
├── src/                          app frontend (React + TypeScript)
│   ├── components/               Home, Chat, Editor, BrowserView, Notch*, Settings*, ...
│   └── lib/                      agent runtime, tools, providers, browserAgent, chrome,
│                                 notch, digup, screen control, MCP, routines, ...
├── src-tauri/                    Rust shell (Tauri 2)
│   ├── src/                      bridge.rs (Chrome WebSocket), notch.rs, boring_notch.rs,
│   │                             browser.rs, updates, sidecars, ...
│   ├── capabilities/, resources/, icons/, dmg/
│   └── tauri*.conf.json
├── public/                       static assets inside the app bundle (fonts, logos,
│                                 notch art, local Kokoro voice models)
├── cli/                          command-line client (lantas.mjs)
├── chrome-extension/             Chrome MV3 extension: side panel, content script,
│                                 background worker, icons
├── engine/                       optional Python sidecars: browser engine, Kokoro server
├── docs/                         DESIGN.md, PUBLISH.md, screenshots, assistant-ui demo
├── scripts/                      build, install, packaging and release scripts
├── .github/workflows/            CI builds: macOS, Windows/Linux, demo
├── vendor/
│   ├── boringnotch/              the notch helper source (built by build-boringnotch.sh)
│   └── benson/                   the Lantas Live helper source (built by build-lantas-live.sh)
├── lantas-download/              small Vite site that serves build.json / builds.json
└── public-repo/                  the static website and forum (Vercel root)
    ├── index.html, docs.html, download.html, versions.html, avatars.html
    ├── signup.html, account.html, forum.html
    ├── privacy.html, terms.html
    ├── install.sh, install.ps1
    ├── demo/                                 static demo pages used by the tour
    └── assets/
        ├── lantas.css, lantas.js, particles.js   site styles and behaviour
        ├── account.js, forum.js                  account and forum logic
        ├── vendor/supabase.js                    Supabase client library
        ├── img/                                  screenshots (dark mode) and mark
        ├── demos/                                demo film and poster
        ├── notch/                                the notch video loop and poster
        └── fonts/, avatars.*, versions.js, site.*, ...
```

What is **not** in this repository: the MLDebugging folder, internal design scratch, demo recording assets, one-off patch scripts and vendored third-party copies the build does not use. They stay on the author's machine.

## How it fits together

- **The app** (`src/` + `src-tauri/`) is a Tauri 2 desktop app. The React frontend owns the chat, editor, browser view, notch overlays and settings; the Rust side owns native commands, the Chrome bridge, the notch helper, updater and sidecars.
- **The notch** is the real Boring Notch helper built from `vendor/boringnotch` with `scripts/build-boringnotch.sh`, plus the notch pages in `src/components/Notch*`, `src/lib/notch*.ts` and `src-tauri/src/notch*.rs`.
- **Lantas Live** (media and call helper) is built from `vendor/benson` with `scripts/build-lantas-live.sh`.
- **The Chrome extension** (`chrome-extension/`) is a Manifest V3 extension. Its service worker opens a WebSocket to `ws://127.0.0.1:47654`, where the app's `src-tauri/src/bridge.rs` listens. `content.js` reads and acts on the page; `panel.html` is the side panel chat. Load it unpacked from `chrome://extensions` (Developer mode → Load unpacked → this folder) or unzip `chrome-extension.zip` from a release. See `chrome-extension/README.md`.
- **The CLI** (`cli/lantas.mjs`) talks to the app and installs with `scripts/install-cli.sh`.
- **The browser engine** (`engine/`) is optional: `bash engine/run.sh` starts a local Python browser-agent sidecar the app can delegate whole tasks to.
- **The website and forum** (`public-repo/`) are plain static pages deployed to Vercel. `scripts/check-public-repo.sh` guards that folder before publishing.
- **Releases** are cut with a version bump and a `v*` tag; `.github/workflows/` builds the installers and publishes them with the Chrome extension zip. `docs/PUBLISH.md` has the checklist.

## Build from source

You need Node.js 20 or newer, plus Rust and the Tauri 2 prerequisites for your system (on macOS: Xcode Command Line Tools).

```bash
npm ci                 # app dependencies
npm run dev            # frontend only, in a browser at http://localhost:1420
npm run build          # type-check (tsc) and build the frontend
npm run tauri build    # full desktop bundle (tauri.conf.json runs scripts/before-build.mjs)
```

On macOS, `bash scripts/build-mac.sh` does the whole job once: it installs dependencies, builds the notch helper from `vendor/boringnotch`, builds the app and copies it to `/Applications`. The Windows and Linux installers are built by the workflows in `.github/workflows/desktop.yml`.

The frontend needs no key to boot. Local voice (Kokoro) and the optional browser engine use the files in `public/models/` and `engine/`.

## Check the website before publishing

```bash
bash scripts/check-public-repo.sh
```

It checks that `public-repo/` holds only static pages, licence and assets: no application source, no build tooling, no secrets, no private paths, every local link resolves, and every page links the privacy and terms pages.

## Licence and credit

Lantas is free to download and use, but it is not open source. It is released under the **Lantas License 1.0** — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Do not redistribute the app, the site or derivative builds; if you build a derivative in public, it must be under the same licence, credit "Based on Lantas, originally by Anwar Kalonov — https://github.com/AnwarKalonov", and publish its complete source. Third-party parts keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Questions, issues and ideas: **[the forum](https://lantasapp.vercel.app/forum.html)** or [github.com/AnwarKalonov](https://github.com/AnwarKalonov).
