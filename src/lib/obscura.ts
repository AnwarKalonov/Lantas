import { inTauri } from "./native";

/**
 * Obscura (https://github.com/h4ckf0r0day/obscura, Apache-2.0) is a small
 * headless browser built in Rust for AI agents. Lantas uses it to read and
 * research web pages as clean Markdown without launching Chromium, and keeps
 * the in-app Lantas Browser for pages the user needs to see and click.
 *
 * The binary ships inside the app when the release build bundled it. When it
 * is missing, the first use downloads the right archive for this machine into
 * ~/.lantas/bin, so an older install or a skipped bundle step still works.
 */

const RELEASE_BASE = "https://github.com/h4ckf0r0day/obscura/releases/latest/download";
const INSTALL_DIR = "$HOME/.lantas/bin";

export interface ObscuraFetchResult {
  ok: boolean;
  url: string;
  text: string;
  code?: number | null;
  timedOut?: boolean;
  error?: string;
}

export interface ObscuraPage {
  url: string;
  text: string;
  error?: string;
}

interface ShellResult {
  code: number | null;
  output: string;
  timedOut: boolean;
  timed_out?: boolean;
}

let installing: Promise<string> | null = null;
let cachedBinary: string | null = null;

function shQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

async function runShell(
  command: string,
  cwd = "~",
  timeoutMs = 30_000,
): Promise<ShellResult> {
  if (!inTauri()) {
    return { code: null, output: "The browser engine runs in the desktop app.", timedOut: false };
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("shell_run", { command, cwd, timeoutMs });
  try {
    const parsed = JSON.parse(raw) as ShellResult & { timedOut?: boolean };
    return {
      code: parsed.code ?? null,
      output: String(parsed.output ?? ""),
      timedOut: Boolean(parsed.timedOut ?? parsed.timed_out ?? false),
    };
  } catch {
    return { code: raw ? 0 : null, output: raw, timedOut: false };
  }
}

export function normalizeHttpUrl(raw: string): string {
  const value = String(raw ?? "").trim().replace(/[.,;:)\]]+$/, "");
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(value) && !/\s/.test(value)) {
    return `https://${value}`;
  }
  return "";
}

/** Strips terminal noise and keeps the useful part of a page dump. */
function tidyDump(raw: string, maxChars: number): string {
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r\n?/g, "\n");
  const lines = clean
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .filter((line, index, all) => line.trim() !== "" || all[index - 1]?.trim() !== "");
  const text = lines.join("\n").trim();
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.82);
  const tail = maxChars - head;
  return `${text.slice(0, head)}\n…\n${text.slice(-tail)}`;
}

function tailText(text: string, max = 400): string {
  const clean = text.trim();
  return clean.length > max ? clean.slice(-max) : clean;
}

async function resourceBinary(): Promise<string[]> {
  const found: string[] = [];
  try {
    const path = await import("@tauri-apps/api/path");
    const resolve = (path as unknown as { resolveResource?: (name: string) => Promise<string> })
      .resolveResource;
    if (typeof resolve === "function") {
      for (const name of ["obscura/obscura", "obscura/obscura.exe"]) {
        try {
          const value = await resolve(name);
          if (value) found.push(value);
        } catch {
          /* resource not bundled in this build */
        }
      }
    }
  } catch {
    /* path helpers are unavailable outside the desktop app */
  }
  return found;
}

/** The Obscura binary on this machine, or an empty string when missing. */
export async function resolveObscura(): Promise<string> {
  if (cachedBinary) return cachedBinary;
  if (!inTauri()) return "";
  const candidates: string[] = [];
  const env = (import.meta as unknown as { env?: Record<string, string> }).env ?? {};
  if (env.VITE_OBSCURA_BIN) candidates.push(env.VITE_OBSCURA_BIN);
  candidates.push(...(await resourceBinary()));
  candidates.push(
    "$HOME/.lantas/bin/obscura",
    "/opt/homebrew/bin/obscura",
    "/usr/local/bin/obscura",
  );
  for (const candidate of candidates) {
    const probe = candidate.startsWith("$HOME")
      ? `test -x "${candidate}"`
      : `test -x ${shQuote(candidate)}`;
    try {
      const result = await runShell(probe, "~", 4_000);
      if (result.code === 0) {
        cachedBinary = candidate;
        return candidate;
      }
    } catch {
      /* try the next place */
    }
  }
  return "";
}

interface MachineTarget {
  os: "darwin" | "linux" | "windows";
  arch: "arm64" | "x64";
  asset: string;
  archive: "tar" | "zip";
}

async function machineTarget(): Promise<MachineTarget | null> {
  try {
    const probe = await runShell("uname -s; uname -m", "~", 5_000);
    if (probe.code !== 0) return null;
    const [rawOs = "", rawArch = ""] = probe.output
      .split("\n")
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean);
    const os =
      rawOs === "darwin" ? "darwin" : rawOs.startsWith("linux") ? "linux" : rawOs.startsWith("mingw") || rawOs.startsWith("msys") || rawOs.startsWith("cygwin") || rawOs.startsWith("windows") ? "windows" : "linux";
    const arch = /arm|aarch64/.test(rawArch) ? "arm64" : "x64";
    if (os === "darwin") {
      return arch === "arm64"
        ? { os, arch, asset: "obscura-aarch64-macos.tar.gz", archive: "tar" }
        : { os, arch, asset: "obscura-x86_64-macos.tar.gz", archive: "tar" };
    }
    if (os === "windows") {
      return { os, arch, asset: "obscura-x86_64-windows.zip", archive: "zip" };
    }
    return arch === "arm64"
      ? { os, arch, asset: "obscura-aarch64-linux.tar.gz", archive: "tar" }
      : { os, arch, asset: "obscura-x86_64-linux.tar.gz", archive: "tar" };
  } catch {
    return null;
  }
}

/** Returns the Obscura binary, downloading the right release on first use. */
export async function ensureObscura(): Promise<string> {
  const existing = await resolveObscura();
  if (existing) return existing;
  if (installing) return installing;
  installing = (async () => {
    const target = await machineTarget();
    if (!target) return "";
    const url = `${RELEASE_BASE}/${target.asset}`;
    const unpack =
      target.archive === "zip" ? `unzip -o -q "$f" >/dev/null` : `tar -xzf "$f"`;
    const commands = [
      `mkdir -p "${INSTALL_DIR}" && cd "${INSTALL_DIR}"`,
      `f=".obscura-download.${target.asset}"`,
      `curl -fsSL --retry 2 --max-time 150 -o "$f" ${shQuote(url)}`,
      unpack,
      `rm -f "$f"`,
      `chmod +x obscura obscura-worker 2>/dev/null || true`,
    ];
    try {
      const result = await runShell(commands.join(" && "), "~", 170_000);
      if (result.timedOut) return "";
    } catch {
      return "";
    }
    cachedBinary = null;
    return await resolveObscura();
  })().finally(() => {
    installing = null;
  });
  return installing;
}

export async function obscuraAvailable(): Promise<boolean> {
  return Boolean(await resolveObscura());
}

export interface ObscuraFetchOptions {
  /** markdown (default), text, links or html. */
  dump?: "markdown" | "text" | "links" | "html";
  /** Optional JavaScript expression to evaluate on the page. */
  eval?: string;
  timeoutMs?: number;
  maxChars?: number;
}

/** Reads one page with Obscura and returns its text. */
export async function obscuraFetch(
  rawUrl: string,
  options: ObscuraFetchOptions = {},
): Promise<ObscuraFetchResult> {
  const url = normalizeHttpUrl(rawUrl);
  if (!url) {
    return { ok: false, url: rawUrl, text: "", error: "A valid http or https address is required." };
  }
  let binary = await resolveObscura();
  if (!binary) binary = await ensureObscura();
  if (!binary) {
    return {
      ok: false,
      url,
      text: "",
      error:
        "Obscura is not installed and could not be downloaded. Check the internet connection, or use the browser tool with the Lantas Browser instead.",
    };
  }
  const dump = options.dump ?? "markdown";
  const args = [shQuote(binary), "fetch", shQuote(url), "--dump", dump];
  if (options.eval) args.push("--eval", shQuote(options.eval));
  const timeoutMs = Math.min(120_000, Math.max(5_000, options.timeoutMs ?? 35_000));
  const maxChars = Math.max(1_000, options.maxChars ?? 14_000);
  let result: ShellResult;
  try {
    result = await runShell(args.join(" "), "~", timeoutMs);
  } catch (error) {
    return {
      ok: false,
      url,
      text: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const text = tidyDump(result.output, maxChars);
  if (result.timedOut) {
    return {
      ok: false,
      url,
      text,
      code: null,
      timedOut: true,
      error: `Obscura did not finish loading ${url} within ${Math.round(timeoutMs / 1000)}s.`,
    };
  }
  if (result.code !== 0) {
    return {
      ok: false,
      url,
      text,
      code: result.code,
      error: tailText(result.output) || `Obscura exited with code ${result.code ?? "unknown"}.`,
    };
  }
  if (!text) {
    return { ok: false, url, text: "", code: result.code ?? 0, error: "The page returned no readable text." };
  }
  return { ok: true, url, text, code: result.code ?? 0 };
}

/** Pulls result links out of a DuckDuckGo HTML page dump. */
function linksFromDump(dump: string, limit: number): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    let value = raw.replace(/&amp;/g, "&").trim();
    if (/^\/\//.test(value)) value = `https:${value}`;
    const redirect = value.match(/[?&]uddg=([^&\s]+)/);
    if (redirect) {
      try {
        value = decodeURIComponent(redirect[1]);
      } catch {
        /* keep the raw value */
      }
    }
    if (!/^https?:\/\//i.test(value)) return;
    if (/duckduckgo\.com|google\.com\/search|bing\.com/i.test(value)) return;
    const key = value.replace(/#.*$/, '').replace(/\/$/, "");
    if (seen.has(key)) return;
    seen.add(key);
    urls.push(value);
  };
  for (const match of dump.matchAll(/https?:\/\/[^\s)"'<>\\]+/g)) push(match[0]);
  return urls.slice(0, limit);
}

async function discoverUrls(query: string, limit: number): Promise<string[]> {
  const encoded = encodeURIComponent(query);
  for (const endpoint of [
    `https://html.duckduckgo.com/html/?q=${encoded}`,
    `https://lite.duckduckgo.com/lite/?q=${encoded}`,
  ]) {
    const page = await obscuraFetch(endpoint, { dump: "html", maxChars: 160_000, timeoutMs: 25_000 });
    if (!page.ok || !page.text) continue;
    const found = linksFromDump(page.text, limit);
    if (found.length) return found;
  }
  return [];
}

export interface ObscuraResearchOptions {
  url?: string;
  urls?: string[];
  query?: string;
  maxPages?: number;
  maxCharsPerPage?: number;
}

/**
 * Reads several pages in one call, so the agent can compare sources, gather
 * facts and recommend something without one round trip per page.
 */
export async function obscuraResearch(
  options: ObscuraResearchOptions,
): Promise<{ ok: boolean; pages: ObscuraPage[]; error?: string }> {
  const maxPages = Math.min(5, Math.max(1, options.maxPages ?? 3));
  const maxCharsPerPage = Math.max(1_500, options.maxCharsPerPage ?? 6_000);
  const queue: string[] = [];
  for (const raw of options.urls ?? []) {
    const url = normalizeHttpUrl(raw);
    if (url && !queue.includes(url)) queue.push(url);
  }
  if (options.url) {
    const url = normalizeHttpUrl(options.url);
    if (url && !queue.includes(url)) queue.unshift(url);
  }
  if (!queue.length && options.query?.trim()) {
    queue.push(...(await discoverUrls(options.query.trim(), maxPages)));
  }
  if (!queue.length) {
    return {
      ok: false,
      pages: [],
      error: options.query
        ? `No web results could be read for “${options.query}”. Try naming a site to read.`
        : "research needs a url, urls or a query.",
    };
  }
  const targets = queue.slice(0, maxPages);
  const results = await Promise.all(
    targets.map((url) => obscuraFetch(url, { dump: "markdown", maxChars: maxCharsPerPage })),
  );
  const pages: ObscuraPage[] = results.map((result) => ({
    url: result.url,
    text: result.text,
    ...(result.ok ? {} : { error: result.error ?? "Could not read this page." }),
  }));
  const ok = pages.some((page) => page.text && !page.error);
  return {
    ok,
    pages,
    ...(ok ? {} : { error: pages[0]?.error ?? "Could not read any of those pages." }),
  };
}
