import "./style.css";

/**
 * The developer site for Lantas.
 *
 * A quiet app shell — a rail on the left, one pane on the right — over three
 * static manifests:
 *   - `public/build.json`  the newest development build
 *   - `public/builds.json` every build that has shipped
 *   - `public/videos.json` every film made for the app
 *
 * A static page cannot delete a file, so a delete is remembered in
 * localStorage and hides the entry on this browser. Nothing is lost: Restore
 * brings it back, and the JSON files stay the durable list.
 */

interface ChangeSection {
  /** A short heading: the surface or the part of the app that changed. */
  title: string;
  /** Short, human lines under that heading. */
  items: string[];
}

interface BuildInfo {
  version: string;
  label?: string;
  dev?: boolean;
  builtAt: string;
  url: string;
  size?: number;
  sha256?: string;
  arch?: string;
  /** Grouped changes: one heading per part of the app, with its own lines. */
  sections?: ChangeSection[];
  /** Plain list, for a build that has no grouping. */
  changes?: string[];
}

interface VideoInfo {
  id: string;
  title: string;
  note?: string;
  aspect?: string;
  file: string;
  poster?: string;
  width?: number;
  height?: number;
  duration?: number;
  addedAt?: string;
}

type VideoSort = "newest" | "oldest" | "title" | "format";

const VIEWS = ["build", "videos", "versions"] as const;
type View = (typeof VIEWS)[number];

const VIEW_TITLES: Record<View, string> = {
  build: "Newest build",
  videos: "Videos",
  versions: "Versions",
};

/**
 * Only a hash of the developer key is shipped. It cannot be turned back into
 * the key, and it keeps the phrase out of the bundle.
 *
 * This gates the page, not the artifact: a static page cannot enforce access
 * to a file it links to. If the download itself must be private, the host or
 * the storage behind it has to check the visitor (see README.md).
 */
const DEFAULT_KEY_HASH =
  "c9a9f7a6301b62173ab2d473a79c1e960d3632b5766fe0295f82da8d7fc8169f";
const KEY_HASH = (
  (import.meta.env.VITE_DEV_KEY_HASH as string | undefined) || DEFAULT_KEY_HASH
).toLowerCase();
const UNLOCK_KEY = "lantas.download.unlocked";

const STORE = {
  localBuilds: "lantas.dev.builds",
  deletedBuilds: "lantas.dev.deletedBuilds",
  deletedVideos: "lantas.dev.deletedVideos",
  videoSort: "lantas.dev.videoSort",
};

const SORTS: { value: VideoSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Title A–Z" },
  { value: "format", label: "Portrait first" },
];

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("The page shell is missing.");
// A non-null alias: the narrowing above does not reach the functions below.
const app: HTMLDivElement = root;

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the page still works, it just forgets.
  }
}

const state = {
  builds: [] as BuildInfo[],
  videos: [] as VideoInfo[],
  localBuilds: readStore<BuildInfo[]>(STORE.localBuilds, []),
  deletedBuilds: readStore<string[]>(STORE.deletedBuilds, []),
  deletedVideos: readStore<string[]>(STORE.deletedVideos, []),
  sort: readStore<VideoSort>(STORE.videoSort, "newest"),
  failure: "",
  status: "",
  loaded: false,
  /** The build build.json points at, so the first pane is never a guess. */
  liveKey: null as string | null,
};

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function sha256(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("This browser cannot check the key over an insecure connection.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const formatDuration = (seconds?: number) =>
  seconds && seconds > 0 ? `${Math.round(seconds)} s` : "";

/** A build is identified by version and build time, not by its download URL. */
const buildKey = (build: BuildInfo) => `${build.version}|${build.builtAt}`;

/**
 * The change list as headings with lines under them. A build written as one
 * flat list still reads as a single group, so both shapes render the same way.
 */
function changeGroups(build: BuildInfo): ChangeSection[] {
  const grouped = (build.sections ?? [])
    .map((section) => ({
      title: (section?.title ?? "").trim(),
      items: (section?.items ?? []).map((line) => line.trim()).filter(Boolean),
    }))
    .filter((section) => section.items.length > 0);

  if (grouped.length) return grouped;

  const flat = (build.changes ?? []).map((line) => line.trim()).filter(Boolean);
  return flat.length ? [{ title: "What changed", items: flat }] : [];
}

function changeMarkup(groups: ChangeSection[]) {
  return groups
    .map(
      (group) => `<div class="group">
        <p class="group-title">${escape(group.title)}</p>
        <ul class="changes">${group.items.map((line) => `<li>${escape(line)}</li>`).join("")}</ul>
      </div>`,
    )
    .join("");
}

/** Only a web address may become a link. */
const safeHttps = (url: string) => (/^https:\/\//i.test(url) ? url : "");

const versionOf = (build: BuildInfo) => {
  if (build.version) return build.version;
  const match = /(\d+\.\d+(?:\.\d+)?)/.exec(build.label ?? "");
  return match ? match[1] : "dev";
};

const isPortrait = (video: VideoInfo) =>
  Number(video.height ?? 0) > Number(video.width ?? 0);

const isUnlocked = () => localStorage.getItem(UNLOCK_KEY) === KEY_HASH;

const currentView = (): View => {
  const hash = location.hash.replace("#", "");
  return (VIEWS as readonly string[]).includes(hash) ? (hash as View) : "build";
};

/* ------------------------------------------------------------------ gate -- */

function renderGate(message = "") {
  app.innerHTML = `<main class="gate-page">
    <div class="gate">
      <p class="brand"><span class="mark" aria-hidden="true"></span><span class="brand-name">Lantas</span><span class="brand-tag">developer</span></p>
      <h1>Sign in</h1>
      <p class="sub">Enter the developer key to open this site.</p>
      <form id="gate" autocomplete="off">
        <input id="key" type="password" placeholder="Developer key" aria-label="Developer key" autofocus required />
        <button class="btn" type="submit">Open</button>
      </form>
      <p class="error" id="gate-error">${escape(message)}</p>
    </div>
  </main>`;

  const form = app.querySelector<HTMLFormElement>("#gate");
  const input = app.querySelector<HTMLInputElement>("#key");
  const error = app.querySelector<HTMLParagraphElement>("#gate-error");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!input || !error) return;
    const value = input.value.trim();
    if (!value) return;
    try {
      if ((await sha256(value)) === KEY_HASH) {
        localStorage.setItem(UNLOCK_KEY, KEY_HASH);
        void boot();
        return;
      }
    } catch (failure) {
      error.textContent = messageOf(failure);
      return;
    }
    error.textContent = "That key is not correct.";
    input.select();
  });
}

function lock() {
  localStorage.removeItem(UNLOCK_KEY);
  state.loaded = false;
  renderGate();
}

/* ------------------------------------------------------------------ data -- */

async function fetchJson<T>(path: string): Promise<T> {
  // No cache: a replaced manifest must show up on the next load.
  const response = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return (await response.json()) as T;
}

/** First group wins, so a live build.json outranks the archive copy of it. */
function mergeBuilds(groups: BuildInfo[][]): BuildInfo[] {
  const byKey = new Map<string, BuildInfo>();
  for (const group of groups) {
    for (const build of group) {
      if (!build?.url) continue;
      const entry = { ...build, version: versionOf(build) };
      const key = buildKey(entry);
      if (!byKey.has(key)) byKey.set(key, entry);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => Date.parse(b.builtAt) - Date.parse(a.builtAt),
  );
}

async function loadData() {
  const problems: string[] = [];
  let live: BuildInfo | null = null;
  let archive: BuildInfo[] = [];

  try {
    live = await fetchJson<BuildInfo>("build.json");
  } catch (error) {
    problems.push(messageOf(error));
  }

  try {
    const raw = await fetchJson<{ builds?: BuildInfo[] }>("builds.json");
    archive = raw.builds ?? [];
  } catch (error) {
    problems.push(messageOf(error));
  }

  try {
    const raw = await fetchJson<{ videos?: VideoInfo[] }>("videos.json");
    state.videos = (raw.videos ?? []).filter((video) => video?.id && video.file);
  } catch (error) {
    problems.push(messageOf(error));
  }

  state.builds = mergeBuilds([live ? [live] : [], archive, state.localBuilds]);
  state.liveKey = live ? buildKey({ ...live, version: versionOf(live) }) : null;
  state.failure = problems.join(" · ");

  // Whatever the archive does not list is kept locally, so a build.json that
  // has moved on never loses the build it used to point at.
  const archived = new Set(
    archive.map((build) => buildKey({ ...build, version: versionOf(build) })),
  );
  const captured = new Map(
    state.localBuilds.map((build) => [buildKey(build), build] as const),
  );
  for (const build of state.builds) {
    const key = buildKey(build);
    if (!archived.has(key)) captured.set(key, build);
  }
  state.localBuilds = [...captured.values()];
  writeStore(STORE.localBuilds, state.localBuilds);
  state.loaded = true;
}

/* ---------------------------------------------------------------- layout -- */

const visibleBuilds = () => {
  const hidden = new Set(state.deletedBuilds);
  return state.builds.filter((build) => !hidden.has(buildKey(build)));
};

const visibleVideos = () => {
  const hidden = new Set(state.deletedVideos);
  return state.videos.filter((video) => !hidden.has(video.id));
};

function rail(view: View, latest?: BuildInfo) {
  const items: { id: View; label: string; count?: number }[] = [
    { id: "build", label: "Newest build" },
    { id: "videos", label: "Videos", count: visibleVideos().length },
    { id: "versions", label: "Versions", count: visibleBuilds().length },
  ];

  return `<aside class="rail">
    <p class="brand"><span class="mark" aria-hidden="true"></span><span class="brand-name">Lantas</span><span class="brand-tag">developer</span></p>
    <nav class="nav" aria-label="Sections">
      <p class="nav-label">Developer</p>
      ${items
        .map(
          (item) => `<a class="nav-item${item.id === view ? " is-on" : ""}" href="#${item.id}"${item.id === view ? ' aria-current="page"' : ""}>
            <span>${item.label}</span>
            ${item.count === undefined ? "" : `<span class="count">${item.count}</span>`}
          </a>`,
        )
        .join("")}
    </nav>
    <div class="rail-foot">
      <span class="stamp">${latest ? escape(latest.version) : "no build"}</span>
      <button class="btn-quiet" type="button" data-act="lock">Lock</button>
    </div>
  </aside>`;
}

interface Pane {
  title: string;
  sub: string;
  actions: string;
  body: string;
}

/* ----------------------------------------------------------------- build -- */

function buildPane(latest?: BuildInfo, reason = ""): Pane {
  if (!latest) {
    return {
      title: "Newest build",
      sub: "Nothing to hand over yet",
      actions: "",
      body: `<p class="empty">build.json could not be read${reason ? ` — ${escape(reason)}` : ""}. Add the newest build to <code>public/build.json</code>.</p>`,
    };
  }

  const url = safeHttps(latest.url);
  const groups = changeGroups(latest);
  const meta = [formatDate(latest.builtAt), formatSize(latest.size), latest.arch]
    .filter(Boolean)
    .join(" · ");

  return {
    title: "Newest build",
    sub: `${latest.label ?? `Lantas ${latest.version}`} · ${meta}`,
    actions: `<span class="chip">${latest.dev === false ? "public" : "development"}</span>`,
    body: `<article class="card">
      <div class="card-head">
        <div class="card-head-text">
          <p class="card-title">${escape(latest.label ?? `Lantas ${latest.version}`)}</p>
          <p class="sub">${escape(meta)}</p>
        </div>
        ${
          url
            ? `<a class="btn" href="${escape(url)}" rel="noreferrer">Download for macOS</a>`
            : `<p class="error">No valid https download URL.</p>`
        }
      </div>
      ${groups.length ? `<p class="label">What changed</p>${changeMarkup(groups)}` : ""}
      ${latest.sha256 ? `<p class="sha">SHA-256 <code>${escape(latest.sha256)}</code></p>` : ""}
      <p class="hint">Ad-hoc signed — approve it once in System Settings → Privacy &amp; Security. Every build keeps its own link under <a href="#versions">Versions</a>.</p>
    </article>`,
  };
}

/* ---------------------------------------------------------------- videos -- */

function sortedVideos(): VideoInfo[] {
  const list = visibleVideos();
  const title = (video: VideoInfo) => video.title.toLowerCase();
  const added = (video: VideoInfo) => video.addedAt ?? "";

  switch (state.sort) {
    case "oldest":
      return [...list].sort(
        (a, b) => added(a).localeCompare(added(b)) || title(a).localeCompare(title(b)),
      );
    case "title":
      return [...list].sort((a, b) => title(a).localeCompare(title(b)));
    case "format":
      return [...list].sort(
        (a, b) =>
          Number(isPortrait(b)) - Number(isPortrait(a)) || title(a).localeCompare(title(b)),
      );
    case "newest":
    default:
      return [...list].sort(
        (a, b) => added(b).localeCompare(added(a)) || title(a).localeCompare(title(b)),
      );
  }
}

function videoCard(video: VideoInfo) {
  const url = safeHttps(video.file) || video.file;
  const poster = video.poster ? ` poster="${escape(video.poster)}"` : "";
  const meta = [
    video.width && video.height ? `${video.width}×${video.height}` : "",
    formatDuration(video.duration),
    video.note ?? "",
  ]
    .filter(Boolean)
    .join(" · ");

  return `<article class="video">
    <div class="video-frame${isPortrait(video) ? " is-portrait" : ""}">
      <video src="${escape(url)}"${poster} controls preload="none" playsinline></video>
    </div>
    <div class="video-body">
      <div class="video-top">
        <p class="video-title">${escape(video.title)}</p>
        ${video.aspect ? `<span class="chip">${escape(video.aspect)}</span>` : ""}
      </div>
      <p class="sub">${escape(meta)}</p>
      <div class="video-links">
        <a href="${escape(url)}" download>Download</a>
        <button class="link-btn" type="button" data-act="video-delete" data-id="${escape(video.id)}">Delete</button>
      </div>
    </div>
  </article>`;
}

function videosPane(): Pane {
  const list = sortedVideos();
  const deleted = state.deletedVideos.length;
  const sub = `${list.length} video${list.length === 1 ? "" : "s"}${deleted ? ` · ${deleted} deleted` : ""}`;

  const options = SORTS.map(
    (sort) =>
      `<option value="${sort.value}"${sort.value === state.sort ? " selected" : ""}>${sort.label}</option>`,
  ).join("");

  const grid = list.length
    ? `<div class="video-grid">${list.map(videoCard).join("")}</div>`
    : `<p class="empty">${
        state.videos.length
          ? "Every video is deleted on this browser. Restore them below."
          : "No videos listed yet. Add them to public/videos.json."
      }</p>`;

  return {
    title: "Videos",
    sub,
    actions: `<label class="sr-only" for="video-sort">Sort videos</label>
      <select id="video-sort">${options}</select>
      ${deleted ? `<button class="btn-quiet" type="button" data-act="video-restore">Restore deleted</button>` : ""}`,
    body: `${grid}`,
  };
}

/* -------------------------------------------------------------- versions -- */

function buildRow(build: BuildInfo, newest: boolean) {
  const url = safeHttps(build.url);
  const groups = changeGroups(build);
  const meta = [formatDate(build.builtAt), formatSize(build.size), build.arch]
    .filter(Boolean)
    .join(" · ");

  return `<li class="row">
    <div class="row-main">
      <div class="row-top">
        <span class="version">${escape(build.version)}</span>
        ${newest ? `<span class="chip is-strong">newest</span>` : ""}
        <span class="chip">${build.dev === false ? "public" : "dev"}</span>
      </div>
      <p class="sub">${escape(meta)}</p>
    </div>
    <div class="row-actions">
      ${url ? `<a class="btn-quiet" href="${escape(url)}" rel="noreferrer">Download</a>` : `<span class="chip">no link</span>`}
      <button class="link-btn" type="button" data-act="build-delete" data-key="${escape(buildKey(build))}" data-version="${escape(build.version)}">Delete</button>
    </div>
    ${
      groups.length
        ? `<details><summary>What changed${groups.length > 1 ? ` · ${groups.length} sections` : ""}</summary>${changeMarkup(groups)}</details>`
        : ""
    }
    ${build.sha256 ? `<p class="sha">SHA-256 <code>${escape(build.sha256)}</code></p>` : ""}
  </li>`;
}

function versionsPane(): Pane {
  const list = visibleBuilds();
  const deleted = state.deletedBuilds.length;
  const today = new Date().toISOString().slice(0, 10);

  // "newest" marks the build build.json points at, not the top of the list: an
  // experiment built later but reverted is still the newest date here.
  const rows = list.length
    ? `<ol class="builds">${list.map((build) => buildRow(build, buildKey(build) === state.liveKey)).join("")}</ol>`
    : `<p class="empty">Every version is deleted on this browser. Restore them below.</p>`;

  return {
    title: "Versions",
    sub: `${list.length} saved${deleted ? ` · ${deleted} deleted` : ""}`,
    actions: deleted
      ? `<button class="btn-quiet" type="button" data-act="build-restore">Restore deleted</button>`
      : "",
    body: `${rows}
      <details class="add">
        <summary>Add an older build</summary>
        <form id="build-form" autocomplete="off">
          <label>Version<input name="version" required placeholder="1.7.0" /></label>
          <label>Date<input name="date" type="date" required value="${today}" /></label>
          <label class="is-wide">Download URL<input name="url" type="url" required placeholder="https://github.com/AnwarKalonov/Lantas/releases/download/…/Lantas-1.7.0-arm64.dmg" /></label>
          <label class="is-wide">Note<input name="note" placeholder="What changed, in one line" /></label>
          <button class="btn" type="submit">Save build</button>
        </form>
        <p class="hint">Saved in this browser. Add it to <code>public/builds.json</code> to keep it everywhere.</p>
      </details>
      <p class="status" role="status">${escape(state.status)}</p>`,
  };
}

/* ---------------------------------------------------------------- render -- */

function renderApp() {
  if (!state.loaded) return;

  const view = currentView();
  const visible = visibleBuilds();
  // Newest build is whatever build.json names — an experiment that was built
  // later but reverted must not take the first pane.
  const latest =
    visible.find((build) => buildKey(build) === state.liveKey) ?? visible[0];
  const pane =
    view === "videos"
      ? videosPane()
      : view === "versions"
        ? versionsPane()
        : buildPane(latest, state.failure);

  document.title = `${VIEW_TITLES[view]} — Lantas developer`;

  app.innerHTML = `<div class="shell">
    ${rail(view, latest)}
    <main class="main">
      <header class="topbar">
        <div class="topbar-text">
          <h1>${escape(pane.title)}</h1>
          <p class="sub">${escape(pane.sub)}</p>
        </div>
        <div class="topbar-actions">${pane.actions}</div>
      </header>
      <div class="pane">
        ${state.failure && view !== "build" ? `<p class="notice">${escape(state.failure)}</p>` : ""}
        ${pane.body}
      </div>
    </main>
  </div>`;
}

/* ------------------------------------------------------------------ acts -- */

window.addEventListener("hashchange", () => {
  if (isUnlocked() && state.loaded) renderApp();
});

app.addEventListener("click", (event) => {
  const node = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-act]");
  if (!node) return;
  const act = node.dataset.act;

  if (act === "lock") {
    lock();
    return;
  }

  if (act === "video-delete") {
    const id = node.dataset.id;
    const video = state.videos.find((item) => item.id === id);
    if (!id || !video) return;
    if (!confirm(`Delete “${video.title}” from the video list?`)) return;
    state.deletedVideos = [...new Set([...state.deletedVideos, id])];
    writeStore(STORE.deletedVideos, state.deletedVideos);
    state.status = `Deleted “${video.title}”. Restore it from Videos.`;
    renderApp();
    return;
  }

  if (act === "video-restore") {
    state.deletedVideos = [];
    writeStore(STORE.deletedVideos, state.deletedVideos);
    state.status = "";
    renderApp();
    return;
  }

  if (act === "build-delete") {
    const key = node.dataset.key;
    if (!key) return;
    if (!confirm(`Delete Lantas ${node.dataset.version ?? ""} from the archive?`)) return;
    state.deletedBuilds = [...new Set([...state.deletedBuilds, key])];
    writeStore(STORE.deletedBuilds, state.deletedBuilds);
    state.status = `Deleted ${node.dataset.version ?? "that build"}. Restore it from Versions.`;
    renderApp();
    return;
  }

  if (act === "build-restore") {
    state.deletedBuilds = [];
    writeStore(STORE.deletedBuilds, state.deletedBuilds);
    state.status = "";
    renderApp();
  }
});

app.addEventListener("change", (event) => {
  const select = event.target as HTMLSelectElement | null;
  if (select?.id !== "video-sort") return;
  const value = select.value as VideoSort;
  if (!SORTS.some((sort) => sort.value === value)) return;
  state.sort = value;
  writeStore(STORE.videoSort, value);
  state.status = "";
  renderApp();
});

app.addEventListener("submit", (event) => {
  const form = event.target as HTMLFormElement | null;
  if (form?.id !== "build-form") return;
  event.preventDefault();

  const data = new FormData(form);
  const version = String(data.get("version") ?? "").trim();
  const date = String(data.get("date") ?? "").trim();
  const url = String(data.get("url") ?? "").trim();
  const note = String(data.get("note") ?? "").trim();

  if (!version || !date || !safeHttps(url)) {
    state.status = "A version, a date and an https download URL are required.";
    renderApp();
    return;
  }

  const build: BuildInfo = {
    version,
    label: `Lantas ${version}`,
    dev: true,
    builtAt: new Date(`${date}T12:00:00Z`).toISOString(),
    url,
    changes: note ? [note] : [],
  };

  const key = buildKey(build);
  if (state.builds.some((item) => buildKey(item) === key)) {
    state.status = `${version} from that date is already in the archive.`;
    renderApp();
    return;
  }

  state.localBuilds = [...state.localBuilds, build];
  writeStore(STORE.localBuilds, state.localBuilds);
  state.builds = mergeBuilds([state.builds, [build]]);
  state.status = `Saved ${version} in this browser. Add it to public/builds.json to keep it everywhere.`;
  renderApp();
});

/* ------------------------------------------------------------------ boot -- */

async function boot() {
  app.innerHTML = `<main class="gate-page"><p class="sub">Loading builds…</p></main>`;
  await loadData();
  renderApp();
}

async function start() {
  const fromUrl = new URL(location.href).searchParams.get("key");
  if (fromUrl) {
    try {
      if ((await sha256(fromUrl.trim())) === KEY_HASH) {
        localStorage.setItem(UNLOCK_KEY, KEY_HASH);
        // Keep the key out of the address bar once it has been used.
        const clean = new URL(location.href);
        clean.searchParams.delete("key");
        history.replaceState(null, "", clean.pathname + clean.search);
        void boot();
        return;
      }
    } catch {
      // Fall through to the key form, which explains the real problem.
    }
  }

  if (isUnlocked()) {
    void boot();
    return;
  }
  renderGate(fromUrl ? "That key is not correct." : "");
}

void start();
