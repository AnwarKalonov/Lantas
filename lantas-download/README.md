# lantas-download

The developer site for Lantas. Plain Vite + TypeScript, no framework, no server:
one page behind a developer key with three sections.

- **Newest build** — the current development build, read from `public/build.json`.
- **Videos** — every film made for the app, from `public/videos.json`. Sortable,
  and any video can be deleted from the list.
- **All versions** — every build that has shipped, read from
  `public/builds.json`. Each keeps its own download link, notes and SHA-256, and
  any version can be deleted from the list.

## Run it

```bash
cd lantas-download
npm install
npm run dev
```

Open the address Vite prints and enter the developer key. The key is checked
against a SHA-256 hash, so it never appears in the source or the bundle. The
default key was given to you in chat; to change it:

```bash
printf '%s' 'your new key' | shasum -a 256
```

Copy `.env.example` to `.env`, paste the hash into `VITE_DEV_KEY_HASH`, and
rebuild. Without a `.env` the built-in default is used.

`?key=<the key>` also unlocks the page, then the key is removed from the
address bar and remembered for that browser. **Lock** forgets it.

## Publishing a new build

Two files, both in `public/`:

`build.json` is the build the page shows at the top — the one the button hands
over:

```json
{
  "label": "Lantas 1.8.0 development build",
  "dev": true,
  "builtAt": "2026-11-27T01:39:00Z",
  "url": "https://github.com/AnwarKalonov/Lantas/releases/download/dev-latest/Lantas-1.8.0-arm64.dmg",
  "size": 10407631,
  "sha256": "7a5b…",
  "changes": ["Screen: the computer-use card floats above every app and Space."]
}
```

`builds.json` is the archive behind **All versions** — the same shape, in a
list, newest first:

```json
{
  "builds": [
    { "version": "1.8.0", "label": "Lantas 1.8.0 development build", "builtAt": "…", "url": "https://…", "sha256": "…", "arch": "arm64", "changes": ["…"] }
  ]
}
```

To publish: replace `build.json`, prepend the same entry to `builds.json`, and
redeploy. No code changes are needed. `size`, `sha256`, `arch` and `changes` are
optional; `version` is read from the entry, or from the label when it is absent.

Nothing is lost between publishes: any build the page sees in `build.json` that
`builds.json` does not list is kept in the browser's storage, so moving
`build.json` on to 1.9.0 leaves 1.8.0 in **All versions**. To keep a build for
everyone rather than just this browser, add it to `builds.json`.

**Add an older build** in the page does the same thing from the browser: it
saves version, date, URL and a note locally. Nothing on a static host can write
`builds.json` for you, so a local addition stays local — copy it into the file
when it should be permanent.

## Videos

`public/videos.json` describes the library:

```json
{
  "videos": [
    {
      "id": "brag-16x9",
      "title": "Launch film — landscape",
      "note": "LinkedIn, X, the site",
      "aspect": "16:9",
      "file": "videos/brag-16x9.mp4",
      "poster": "videos/brag-16x9.jpg",
      "width": 1920,
      "height": 1080,
      "duration": 20,
      "addedAt": "2026-11-28"
    }
  ]
}
```

The files themselves live in `public/videos/`. Drop an mp4 and a poster there,
add an entry, and it appears. Sorting is by `addedAt` (newest or oldest), by
title, or portrait-first.

## Deleting

A static page cannot remove a file from the host, so a delete is remembered in
`localStorage` and hides the entry on that browser — the video card, or the
version row. **Restore deleted** puts them back, and nothing is ever removed
from `builds.json`, `videos.json` or `public/videos/`.

To delete for everyone, remove the entry from the JSON file (and the file from
`public/videos/` for a video) and redeploy.

## What the key does and does not do

This is a static page. The key hides the page from anyone who does not have it,
and `noindex` keeps search engines away, but a static host cannot stop someone
who already has the file's URL from fetching it. If the download or a video must
be private, put the file behind something that checks the visitor:

- host-level access control (Vercel deployment protection, or a Freebuff Sites
  page with Sign in with Freebuff), or
- private storage that issues short-lived signed links (R2/S3), with the page
  asking a small server function for one.

The page's only job is to point at a URL, so either arrangement works without
changing the UI.
