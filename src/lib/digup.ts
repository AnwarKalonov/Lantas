import { inTauri } from "./native";

/**
 * DigUp (https://github.com/ARahim3/DigUp, MIT) searches the files on a Mac by
 * what is inside them: pictures, PDFs, documents, audio, video and code, with
 * Google DeepMind's EmbeddingGemma 2 on llama.cpp. The full source lives in
 * `vendor/digup`.
 *
 * Lantas drives DigUp's own command-line tool. It is already on the Mac when
 * the DigUp app is installed; otherwise `installDigup()` takes the helper out
 * of the official DMG into Lantas's tools folder. Nothing here runs in a web
 * preview: DigUp needs the desktop app on macOS.
 */

const DIGUP_DIR_EXPR = '"$HOME/Library/Application Support/Lantas/tools/digup"';
const DIGUP_APP_PATHS = [
  "$HOME/Applications/DigUp.app/Contents/Helpers/digup",
  "/Applications/DigUp.app/Contents/Helpers/digup",
];
const DIGUP_DMG_URLS = [
  "https://github.com/ARahim3/DigUp/releases/download/v0.6.2/DigUp-0.6.2.dmg",
];
/** DigUp's own folders (see vendor/digup/Sources/DigUpKit/Platform/Portable.swift). */
export const DIGUP_SUPPORT_DIR = "~/Library/Application Support/DigUp";
export const DIGUP_INDEX_DIR = "~/Library/Application Support/DigUp/index.noindex";

export interface DigupHit {
  path: string;
  name: string;
  dir: string;
  /** A short excerpt or label for why this file matched. */
  snippet?: string;
  kind?: string;
  score?: number;
  /** Where inside the file the match is: a PDF page, a video second, a code line. */
  loc?: number;
}

export interface DigupStatus {
  installed: boolean;
  path: string;
  /** True when the index has at least one vector. */
  indexReady: boolean;
  raw: string;
}

export interface DigupSearchOptions {
  limit?: number;
  /** File kinds DigUp knows: screenshot, image, pdf, doc, audio, video. */
  kinds?: string[];
  /** Search the code index instead of the documents index. */
  code?: boolean;
  timeoutMs?: number;
}

export interface DigupSearchResult {
  ok: boolean;
  hits: DigupHit[];
  output: string;
  error: string;
  /** True when the helper binary is not on this Mac yet. */
  missing: boolean;
}

export interface DigupShellResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

/** One shell argument, quoted for the login shell. */
export function digupQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

async function runShell(command: string, timeoutMs = 60_000): Promise<DigupShellResult> {
  if (!inTauri()) {
    return {
      code: null,
      output: "DigUp runs in the Lantas desktop app on a Mac.",
      timedOut: false,
    };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string>("shell_run", {
      command,
      cwd: "~",
      timeoutMs,
    });
    const parsed = JSON.parse(raw) as {
      code?: number | null;
      output?: string;
      timedOut?: boolean;
    };
    return {
      code: typeof parsed.code === "number" ? parsed.code : null,
      output: String(parsed.output ?? ""),
      timedOut: Boolean(parsed.timedOut),
    };
  } catch (error) {
    return {
      code: null,
      output: error instanceof Error ? error.message : String(error),
      timedOut: false,
    };
  }
}

let binaryCache: { at: number; path: string } | null = null;

/** Finds the DigUp helper: Lantas's copy first, then an installed DigUp app, then PATH. */
export async function findDigupBinary(force = false): Promise<string> {
  if (!force && binaryCache && Date.now() - binaryCache.at < 30_000) return binaryCache.path;
  if (!inTauri()) return "";
  const script = [
    `DIR=${DIGUP_DIR_EXPR}`,
    'if [ -x "$DIR/digup" ]; then echo "FOUND:$DIR/digup"; exit 0; fi',
    ...DIGUP_APP_PATHS.map(
      (path) => `if [ -x "${path}" ]; then echo "FOUND:${path}"; exit 0; fi`,
    ),
    'P="$(command -v digup 2>/dev/null || true)"',
    'if [ -n "$P" ] && [ -x "$P" ]; then echo "FOUND:$P"; exit 0; fi',
    'echo "MISSING"',
  ].join("\n");
  const result = await runShell(script, 15_000);
  const line = result.output
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("FOUND:"));
  const path = line ? line.slice("FOUND:".length).trim() : "";
  binaryCache = { at: Date.now(), path };
  return path;
}

/** What DigUp's index holds right now. */
export async function digupStatus(): Promise<DigupStatus> {
  const binary = await findDigupBinary();
  if (!binary) return { installed: false, path: "", indexReady: false, raw: "" };
  const result = await runShell(`${digupQuote(binary)} status 2>&1 | head -c 6000`, 30_000);
  const raw = result.output.trim();
  const indexReady = result.code === 0 && /\bvectors:\s*[1-9]/i.test(raw);
  return { installed: true, path: binary, indexReady, raw };
}

/** Pulls the first JSON array or object out of the helper's output. */
export function parseDigupJson(output: string): unknown {
  const text = String(output ?? "");
  // Walk each opening bracket and find its balanced end (skipping brackets in
  // strings), so log lines or warnings around the JSON never break the parse.
  for (let start = 0; start < text.length; start += 1) {
    const open = text[start];
    if (open !== "[" && open !== "{") continue;
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') {
        inString = true;
        continue;
      }
      if (char === open) depth += 1;
      else if (char === close) {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

function splitPath(path: string): { dir: string; name: string } {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop() ?? path;
  const dir = path.startsWith("/") ? `/${parts.join("/")}` : parts.join("/");
  return { dir, name };
}

function hitRows(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
    );
  }
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["hits", "results", "items", "data", "rows"]) {
      const found = record[key];
      if (Array.isArray(found)) return hitRows(found);
    }
  }
  return [];
}

/** Turns `digup search --json` rows into the hit shape Lantas shows. */
export function normalizeDigupHits(payload: unknown, limit = 10): DigupHit[] {
  const hits: DigupHit[] = [];
  const seen = new Set<string>();
  for (const row of hitRows(payload)) {
    const rawPath = row.path ?? row.file ?? row.url ?? row.filename;
    if (typeof rawPath !== "string" || !rawPath.trim()) continue;
    const path = rawPath.trim();
    if (seen.has(path)) continue;
    seen.add(path);
    const { dir, name } = splitPath(path);
    const snippetSource = row.excerpt ?? row.focus ?? row.snippet ?? row.text ?? row.info ?? row.description;
    const snippet =
      typeof snippetSource === "string" && snippetSource.trim()
        ? snippetSource.replace(/\s+/g, " ").trim().slice(0, 220)
        : undefined;
    const score = Number(row.score ?? row.z ?? row.cosine);
    const loc = Number(row.loc);
    hits.push({
      path,
      name,
      dir,
      ...(snippet ? { snippet } : {}),
      ...(typeof row.kind === "string" && row.kind ? { kind: row.kind } : {}),
      ...(Number.isFinite(score) ? { score } : {}),
      ...(Number.isFinite(loc) && loc > 0 ? { loc } : {}),
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** Finds files by what is in them (or by meaning), using DigUp's index. */
export async function digupSearch(
  query: string,
  options: DigupSearchOptions = {},
): Promise<DigupSearchResult> {
  const clean = String(query ?? "").trim();
  const limit = Math.min(24, Math.max(1, Number(options.limit ?? 10) || 10));
  if (!clean) {
    return { ok: false, hits: [], output: "", error: "Say what to search for.", missing: false };
  }
  const binary = await findDigupBinary();
  if (!binary) {
    return {
      ok: false,
      hits: [],
      output: "",
      error:
        "DigUp is not installed yet. Run digup {\"action\":\"setup\"} once to install its helper and model (about 900 MB), or fall back to computer {\"action\":\"files\"}.",
      missing: true,
    };
  }
  const words = options.code && !/^code\s*:/i.test(clean) ? `code: ${clean}` : clean;
  const kinds = (options.kinds ?? []).map((kind) => String(kind).trim().toLowerCase()).filter(Boolean);
  const command = [
    digupQuote(binary),
    "search",
    digupQuote(words),
    "--json",
    "-n",
    String(limit),
    ...(kinds.length ? ["--kind", digupQuote(kinds.join(","))] : []),
  ].join(" ") + " 2>/dev/null";
  const result = await runShell(command, options.timeoutMs ?? 90_000);
  const output = result.output.trim();
  const payload = parseDigupJson(output);
  const hits = normalizeDigupHits(payload, limit);
  if (!hits.length) {
    const error = result.timedOut
      ? "DigUp search timed out. The query encoder may still be loading; try again."
      : result.code !== 0 || !payload
        ? output.slice(-600) || `DigUp search exited with code ${result.code ?? "unknown"}.`
        : "";
    return { ok: result.code === 0 || Boolean(payload), hits: [], output, error, missing: false };
  }
  return { ok: true, hits, output, error: "", missing: false };
}

async function startBackground(command: string): Promise<{ id: string; pid: number } | null> {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string>("shell_bg_start", { command, cwd: "~" });
    const parsed = JSON.parse(raw) as { id?: string; pid?: number };
    if (!parsed?.id) return null;
    return { id: String(parsed.id), pid: Number(parsed.pid ?? 0) };
  } catch {
    return null;
  }
}

/** Indexes the chosen folders in the background. Returns the job id, or an error. */
export async function digupIndex(
  folders: string[],
): Promise<{ ok: boolean; jobId: string; message: string }> {
  const list = folders.map((folder) => String(folder ?? "").trim()).filter(Boolean);
  if (!list.length) {
    return { ok: false, jobId: "", message: 'Say which folders to index, for example {"folders":["~/Documents"]}.' };
  }
  const binary = await findDigupBinary();
  if (!binary) {
    return { ok: false, jobId: "", message: "DigUp is not installed yet. Run digup {\"action\":\"setup\"} first." };
  }
  const command = [digupQuote(binary), "index", ...list.map((folder) => digupQuote(folder)), "2>&1"].join(" ");
  const job = await startBackground(command);
  if (!job) {
    const direct = await runShell(command, 240_000);
    return {
      ok: direct.code === 0,
      jobId: "",
      message: direct.output.trim().slice(-4000) || (direct.code === 0 ? "Indexing finished." : "DigUp index failed."),
    };
  }
  return {
    ok: true,
    jobId: job.id,
    message: `DigUp is indexing ${list.join(", ")} in the background (job ${job.id}). Check digup {"action":"status"} until vectors grow.`,
  };
}

/**
 * Installs the DigUp helper from the official macOS DMG into Lantas's tools
 * folder, then starts the model download in the background. Safe to run again:
 * an existing helper is kept.
 */
export async function installDigup(): Promise<{ ok: boolean; path: string; message: string }> {
  const existing = await findDigupBinary(true);
  if (existing) {
    const model = await startModelDownload(existing);
    return {
      ok: true,
      path: existing,
      message: `DigUp helper is already installed at ${existing}. ${model}`,
    };
  }
  if (!inTauri()) {
    return { ok: false, path: "", message: "DigUp can only be installed in the Lantas desktop app on a Mac." };
  }
  const urls = DIGUP_DMG_URLS.map(digupQuote).join(" ");
  const script = [
    "set -e",
    'TMP="$(mktemp -d)"',
    'MNT="$TMP/mnt"',
    'DMG="$TMP/DigUp.dmg"',
    'cleanup() { hdiutil detach "$MNT" >/dev/null 2>&1 || true; rm -rf "$TMP"; }',
    "trap cleanup EXIT",
    "OK=0",
    `for URL in ${urls}; do`,
    '  if curl -fsSL --retry 2 -o "$DMG" "$URL"; then OK=1; break; fi',
    "done",
    'if [ "$OK" != "1" ]; then',
    "  URL=\"$(curl -fsSL https://api.github.com/repos/ARahim3/DigUp/releases 2>/dev/null | python3 -c 'import sys,json; rs=json.load(sys.stdin); print(next((a[\"browser_download_url\"] for r in rs if not r.get(\"prerelease\") for a in r.get(\"assets\",[]) if str(a.get(\"name\",\"\")).endswith(\".dmg\")), \"\"))' 2>/dev/null | head -1)\"",
    '  if [ -n "$URL" ]; then curl -fsSL --retry 2 -o "$DMG" "$URL" && OK=1; fi',
    "fi",
    'if [ "$OK" != "1" ]; then echo "DOWNLOAD_FAILED"; exit 1; fi',
    'mkdir -p "$MNT"',
    'hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null',
    'SRC="$MNT/DigUp.app/Contents/Helpers/digup"',
    'if [ ! -x "$SRC" ]; then echo "NO_HELPER_IN_DMG"; exit 1; fi',
    `mkdir -p ${DIGUP_DIR_EXPR}`,
    `cp "$SRC" ${DIGUP_DIR_EXPR}/digup`,
    `chmod +x ${DIGUP_DIR_EXPR}/digup`,
    'echo "INSTALLED:$HOME/Library/Application Support/Lantas/tools/digup/digup"',
  ].join("\n");
  const result = await runShell(script, 240_000);
  const output = result.output.trim();
  const installedLine = output
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("INSTALLED:"));
  if (!installedLine || result.code !== 0) {
    binaryCache = null;
    const reason = output.slice(-500) || `exit code ${result.code ?? "unknown"}`;
    return {
      ok: false,
      path: "",
      message: `Could not install DigUp (${reason}). The official app from https://github.com/ARahim3/DigUp/releases also works: install it and run setup again.`,
    };
  }
  const path = installedLine.slice("INSTALLED:".length).trim();
  binaryCache = { at: Date.now(), path };
  const model = await startModelDownload(path);
  return { ok: true, path, message: `Installed the DigUp helper at ${path}. ${model}` };
}

/** Starts `digup download-model` in the background so the first search can run. */
async function startModelDownload(binary: string): Promise<string> {
  const modelsDir = `${DIGUP_SUPPORT_DIR}/Models`;
  const log = `${DIGUP_SUPPORT_DIR}/lantas-model.log`;
  const command = `mkdir -p ${digupQuote(modelsDir)} && ${digupQuote(binary)} download-model > ${digupQuote(log)} 2>&1`;
  const job = await startBackground(command);
  if (job) {
    return `Downloading the DigUp model (about 865 MB) in the background; log: ${log}.`;
  }
  const result = await runShell(`mkdir -p ${digupQuote(modelsDir)} && ${digupQuote(binary)} download-model 2>&1 | tail -c 2000`, 120_000);
  const tail = result.output.trim().split("\n").slice(-2).join(" ");
  return tail
    ? `Model download: ${tail.slice(0, 400)}`
    : "If searches report missing model files, run the DigUp app once or digup {\"action\":\"setup\"} again.";
}

/** Clears the cached binary path (used by tests or after an install). */
export function resetDigupCache(): void {
  binaryCache = null;
}
