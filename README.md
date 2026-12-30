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

**Lantas 1.60.0 — released 30 December 2026. Free for macOS, Windows and Linux.**

This repository is the public home of Lantas: the website, the release downloads and the community forum. The application source is not published here, and none of it is needed to download, install or use Lantas.

## Screenshots

Real screenshots of Lantas 1.60.0 in dark mode, taken from the running app.

| Home | Chat |
| --- | --- |
| ![Lantas Home in dark mode](public-repo/assets/img/app-home-dark.png) | ![Lantas Chat in dark mode](public-repo/assets/img/app-chat-dark.png) |
| **Lantas Browser** | **Settings** |
| ![Lantas Browser in dark mode](public-repo/assets/img/app-browser-dark.png) | ![Lantas Settings in dark mode](public-repo/assets/img/app-settings-dark.png) |

## What's new in 1.60

- **The notch expands and collapses on a spring.** The black surface itself is the notch height on every frame, and a tab change springs the surface to the new height.
- **Every notch page change slides up or down, never fades.** The open page drops in from the top edge while the notch grows, slides back up on close, and swaps with a slide on a tab switch.
- **Dark chat is one flat tone.** Step chips, web search pills, icon tiles, the user bubble, suggestion buttons and the composer shadow no longer draw a second dark tone. Light mode is unchanged.
- **Also in the 1.6 series:** restyle Lantas from chat, shareable `.lantas-theme` files, real Ollama and LM Studio model lists, an Overview in the context panel, a compact Done pill, hide-in-apps that stays hidden, clicks that pass through the transparent part of the notch, scrolling over the notch ignored, artifact cards and LaTeX back.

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
| macOS · Apple silicon | [`Lantas-1.60.0-arm64.dmg`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/Lantas-1.60.0-arm64.dmg) |
| macOS · Intel | [`Lantas-1.60.0-x64.dmg`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/Lantas-1.60.0-x64.dmg) |
| Windows · x64 | [`Lantas-1.60.0-x64-setup.exe`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/Lantas-1.60.0-x64-setup.exe) |
| Linux · x64 | [`Lantas-1.60.0-amd64.AppImage`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/Lantas-1.60.0-amd64.AppImage) · [`Lantas-1.60.0-amd64.deb`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/Lantas-1.60.0-amd64.deb) |
| Chrome extension | [`chrome-extension.zip`](https://github.com/AnwarKalonov/Lantas/releases/download/v1.60.0/chrome-extension.zip) |

Then add a provider key in **Settings → Providers** — or point Lantas at Ollama or LM Studio — and ask for your first task. More in the [docs](https://lantasapp.vercel.app/docs.html) and the [quickstart](https://lantasapp.vercel.app/docs.html#quickstart).

## Website, account and forum

Everything in `public-repo/` is the static website that Vercel serves at **https://lantasapp.vercel.app**:

- **Pages** — `index.html` (home, demo film, notch video, app tour, computer control, what's new), `docs.html`, `download.html`, `versions.html`, `avatars.html`, `privacy.html`, `terms.html`.
- **Account** — `signup.html` and `account.html`. An account is optional and only for the forum. Sign up with email and password, or with the **Google**, **GitHub**, **Apple** or **Microsoft** buttons. Those four buttons are wired, but the providers are not switched on in Supabase yet: the page reads the project's provider settings, marks each waiting button **Soon** and turns it off, so a click never lands on an error page. Once a provider has its client ID and secret in Supabase, its button turns on by itself. Email sign-up and sign-in work today.
- **Forum** — `forum.html`. Anyone can read threads, search and filter by category (Questions, Issues, Ideas). Posting a thread or a reply needs an account. Each signed-in user can delete their own threads and replies.
- **Data and security** — accounts, profiles, threads and replies live in Supabase (project `htcrvyjxmkgdoczfelbl`). Row-level security lets everyone read public forum content and lets a signed-in user insert, change or delete only their own rows. The site uses only Supabase's publishable key; the secret key is never shipped in the website.
- **ChatGPT Plus as a provider** — not part of 1.60. "Sign in with ChatGPT" for third-party apps needs OpenAI's approval and a new app build, so the site has no button for it. Use an OpenAI API key from [platform.openai.com](https://platform.openai.com/api-keys) in Settings → Providers.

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
├── scripts/
│   └── check-public-repo.sh      guard for the website folder (run before publishing)
└── public-repo/                  the static website (Vercel root)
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

What is **not** in this repository: application source, build tooling, internal tooling, the Lantas ML page and workspace, and the MLDebugging folder. They stay on the author's machine.

The public repository's earlier commits and release tags still contain the source that was removed from the current tree. A fresh clone of `main` gets the clean tree above only. Purging the old commits needs a rewrite of history and tags, which has not been done.

## Check the website before publishing

```bash
bash scripts/check-public-repo.sh
```

It checks that `public-repo/` holds only static pages, licence and assets: no application source, no build tooling, no secrets, no private paths, every local link resolves, and every page links the privacy and terms pages.

## Licence and credit

Lantas is free to download and use, but it is not open source. It is released under the **Lantas License 1.0** — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Do not redistribute the app, the site or derivative builds; if you build a derivative in public, it must be under the same licence, credit "Based on Lantas, originally by Anwar Kalonov — https://github.com/AnwarKalonov", and publish its complete source. Third-party parts keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Questions, issues and ideas: **[the forum](https://lantasapp.vercel.app/forum.html)** or [github.com/AnwarKalonov](https://github.com/AnwarKalonov).
