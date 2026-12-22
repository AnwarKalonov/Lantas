#!/usr/bin/env node
/**
 * Lantas in the terminal.
 *
 * One binary, no runtime dependencies: the same model, tools and permission
 * posture as the app, in a single folder. Provider keys live in
 * ~/.lantas/config.json with mode 0600 and never leave this machine except to
 * the provider the user chose.
 */

import { readFileSync } from "node:fs";
import { chmod, readFile, writeFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import readline from "node:readline";
import { LOGO_ROWS } from "./logo.mjs";

let VERSION = "1.34.0";
// The repo has package.json one level up; an installed copy gets its own small
// manifest beside the script so `lantas --version` agrees with the app.
for (const candidate of ["./package.json", "../package.json"]) {
  try {
    const pkg = JSON.parse(readFileSync(new URL(candidate, import.meta.url), "utf8"));
    if (pkg.version) {
      VERSION = pkg.version;
      break;
    }
  } catch {
    // Try the next location.
  }
}
const CONFIG_DIR = path.join(os.homedir(), ".lantas");
const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
const SESSIONS_PATH = path.join(CONFIG_DIR, "sessions.json");
const IS_TTY = Boolean(process.stdout.isTTY);
// The desktop app pipes stdin instead of allocating a pty, but its terminal
// panel can still answer approvals. Treat that as an interactive session.
const IN_APP = process.env.LANTAS_IN_APP_TERMINAL === "1";
const COLOR = IS_TTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const COLUMNS = process.stdout.columns || Number(process.env.COLUMNS) || 80;

/* ------------------------------------------------------------------ colour */

function detectLight() {
  const value = process.env.COLORFGBG?.split(";").pop();
  if (value === undefined) return false;
  const index = Number(value);
  return Number.isFinite(index) && index >= 7;
}

const FORCED_LIGHT = process.argv.includes("--light")
  ? true
  : process.argv.includes("--dark")
    ? false
    : null;
const LIGHT = FORCED_LIGHT ?? detectLight();
const BG = LIGHT ? [248, 242, 230] : [11, 11, 10];
const PALETTE = {
  ink: LIGHT ? [29, 42, 35] : [242, 240, 233],
  soft: LIGHT ? [78, 91, 83] : [179, 177, 169],
  faint: LIGHT ? [110, 122, 114] : [131, 129, 122],
  green: LIGHT ? [44, 106, 78] : [143, 191, 154],
  red: LIGHT ? [157, 68, 54] : [221, 139, 130],
  yellow: LIGHT ? [138, 95, 33] : [211, 167, 113],
  bg: BG,
};

const sgr = (rgb) => `\x1b[38;2;${rgb.join(";")}m`;
const bgSgr = (rgb) => `\x1b[48;2;${rgb.join(";")}m`;
const C = {
  reset: COLOR ? "\x1b[0m" : "",
  bold: COLOR ? "\x1b[1m" : "",
  dim: COLOR ? "\x1b[2m" : "",
  italic: COLOR ? "\x1b[3m" : "",
  text: COLOR ? sgr(PALETTE.ink) : "",
  soft: COLOR ? sgr(PALETTE.soft) : "",
  faint: COLOR ? sgr(PALETTE.faint) : "",
  green: COLOR ? sgr(PALETTE.green) : "",
  red: COLOR ? sgr(PALETTE.red) : "",
  yellow: COLOR ? sgr(PALETTE.yellow) : "",
};

const paint = (text, ...styles) => `${styles.join("")}${text}${C.reset}`;

/** Terminal text from a model, a file or a command must not be able to move the cursor or recolor the UI. */
function sanitize(text) {
  return String(text)
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

/* ------------------------------------------------------------------- brand */

function blend(level) {
  const amount = level === 1 ? 0.34 : level === 2 ? 0.64 : 1;
  return PALETTE.ink
    .map((channel, index) => Math.round(PALETTE.bg[index] + (channel - PALETTE.bg[index]) * amount))
    .join(";");
}

function logo(columns = 72) {
  if (!COLOR || columns < 84) return null;
  return LOGO_ROWS.map((row) => {
    let line = "  ";
    for (const cell of row) {
      const value = parseInt(cell, 16);
      const top = value >> 2;
      const bottom = value & 3;
      if (!top && !bottom) {
        line += `${C.reset} `;
        continue;
      }
      if (top && bottom) {
        line += `\x1b[38;2;${blend(top)}m\x1b[48;2;${blend(bottom)}m▀`;
      } else if (top) {
        line += `\x1b[38;2;${blend(top)}m\x1b[49m▀`;
      } else {
        line += `\x1b[39m\x1b[48;2;${blend(bottom)}m▄`;
      }
    }
    return `${line}${C.reset}`;
  }).join("\n");
}

const GLYPHS = {
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
};

function wordmark(label = "LANTAS") {
  const rows = Array.from({ length: 7 }, () => "");
  for (const letter of label) {
    const glyph = GLYPHS[letter];
    if (!glyph) continue;
    for (let y = 0; y < 7; y += 1) {
      rows[y] += glyph[y].split("").map((bit) => (bit === "1" ? "██" : "  ")).join("") + "  ";
    }
  }
  return rows.map((row) => `  ${paint(row.trimEnd(), C.text)}`).join("\n");
}

function printBrand({ compact = false } = {}) {
  if (!IS_TTY) {
    console.log("LANTAS — a coding agent in your terminal");
    return;
  }
  const columns = COLUMNS;
  if (compact || columns < 84) {
    console.log();
    console.log(wordmark());
    console.log(`  ${paint("a coding agent for this folder", C.faint)}`);
    console.log();
    return;
  }
  const art = logo(columns);
  if (art) {
    console.log();
    console.log(art);
    console.log();
  } else {
    console.log(`\n${wordmark()}\n`);
  }
  console.log(`  ${paint("a coding agent for this folder", C.soft)}   ${paint(`v${VERSION}`, C.faint)}`);
  console.log();
}

function rule(width = 0) {
  const size = width || Math.min(COLUMNS - 4, 64);
  return paint("─".repeat(Math.max(12, size)), C.faint);
}

/* ------------------------------------------------------------------ config */

const ENV_KEYS = {
  anthropic: ["ANTHROPIC_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  groq: ["GROQ_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  custom: ["OPENAI_API_KEY"],
};

const PROVIDERS = {
  anthropic: {
    name: "Anthropic",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com",
    needsKey: true,
    models: ["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"],
    note: "Claude Opus, Sonnet and Haiku",
  },
  openai: {
    name: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    needsKey: true,
    models: ["gpt-5.1", "gpt-5.1-mini", "gpt-4.1"],
    note: "GPT-5.1 and GPT-4.1",
  },
  openrouter: {
    name: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    needsKey: true,
    models: ["anthropic/claude-opus-4.5", "openai/gpt-5.1", "google/gemini-3-pro", "qwen/qwen3-coder"],
    note: "One key for most hosted models",
  },
  groq: {
    name: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    needsKey: true,
    models: ["llama-3.3-70b-versatile", "qwen-3-32b", "moonshotai/kimi-k2-instruct"],
    note: "Fast hosted open models",
  },
  google: {
    name: "Google",
    kind: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    needsKey: true,
    models: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-4-argon", "gemini-2.5-pro"],
    note: "Gemini via AI Studio",
  },
  ollama: {
    name: "Ollama",
    kind: "ollama",
    baseUrl: "http://localhost:11434",
    needsKey: false,
    models: ["qwen3-coder:30b", "llama3.3:latest", "deepseek-r1:14b"],
    note: "Models running on this machine",
  },
  lmstudio: {
    name: "LM Studio",
    kind: "openai",
    baseUrl: "http://localhost:1234/v1",
    needsKey: false,
    models: [],
    note: "Local OpenAI-compatible server",
  },
  custom: {
    name: "Custom endpoint",
    kind: "openai",
    baseUrl: "",
    needsKey: false,
    models: [],
    note: "Any OpenAI-compatible base URL",
  },
};

const PRETTY = {
  "claude-opus-4-5": "Opus 4.5",
  "claude-sonnet-4-5": "Sonnet 4.5",
  "claude-haiku-4-5": "Haiku 4.5",
  "gpt-5.1": "GPT-5.1",
  "gpt-5.1-mini": "GPT-5.1 mini",
  "gpt-4.1": "GPT-4.1",
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.6-flash": "Gemini 3.6 Flash",
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "anthropic/claude-opus-4.5": "Claude Opus 4.5",
  "openai/gpt-5.1": "GPT-5.1",
  "google/gemini-3-pro": "Gemini 3 Pro",
  "qwen/qwen3-coder": "Qwen3 Coder",
  "llama-3.3-70b-versatile": "Llama 3.3 70B",
  "qwen-3-32b": "Qwen3 32B",
  "moonshotai/kimi-k2-instruct": "Kimi K2",
  "qwen3-coder:30b": "Qwen3 Coder 30B",
  "llama3.3:latest": "Llama 3.3",
  "deepseek-r1:14b": "DeepSeek R1 14B",
};

const prettyModel = (model) =>
  PRETTY[model] || String(model || "").replace(/^[a-z0-9-]+\//i, "");

/* --------------------------------------------------------------- harnesses */

// Harness modes adapted from Open Interpreter's harness documentation: the
// same Lantas runtime and tools, shaped for different models. openinterpreter
// (Apache-2.0) does not shell out to the real agent CLIs, and neither does
// Lantas here. Differences: swe-agent reads fenced bash command blocks,
// qwen-code starts with an environment exchange, kimi-cli adds extra guidance
// and DeepSeek models pick claude-code-bare. See THIRD_PARTY_NOTICES.md.
const HARNESSES = {
  native: {
    name: "Lantas",
    note: "balanced default prompt",
    rules: [],
  },
  "claude-code": {
    name: "Claude Code",
    note: "careful rules, smallest change, verify before reporting",
    rules: [
      "Work like a careful pair programmer: understand the request, read the relevant files, then make the smallest correct change.",
      "Match the project's existing style and conventions. Do not add comments that merely restate the code.",
      "Never run destructive commands. Never commit or push unless the user asks.",
      "Before you report success, run the focused test, typecheck or build that covers the change. If you cannot run one, say what you did not verify.",
      "When done, state briefly what changed, what you checked and anything left to verify.",
    ],
  },
  "claude-code-bare": {
    name: "Claude Code Bare",
    note: "sparse rules for models that follow a plain style",
    rules: [
      "Be concise. Read before you edit. Make the smallest change. Verify before reporting.",
    ],
  },
  zcode: {
    name: "Z Code",
    note: "plan first, then small verified steps",
    rules: [
      "First inspect the folder and state a one-sentence plan.",
      "Then carry out the plan in small steps, reading each tool result before the next call.",
      "Do not claim a command ran unless you saw its output.",
    ],
  },
  "kimi-code": {
    name: "Kimi Code",
    note: "read complete files and keep edits consistent",
    rules: [
      "Read the whole relevant file before editing so imports and call sites stay consistent.",
      "Prefer exact edits over rewriting a file. Keep answers short and factual in the user's language.",
    ],
  },
  "kimi-cli": {
    name: "Kimi CLI",
    note: "terminal-first, terse, exact paths, extra guidance",
    rules: [
      "Use paths relative to the working folder, exactly as listed by glob or grep.",
      "One tool call at a time. Keep shell commands small and safe.",
      "Summarize the result in at most three sentences.",
    ],
    guidance:
      "This is the legacy Kimi CLI style. For file work use the shell tool with exact paths; for reading use read; when a fact is missing from the tools, ask one short question instead of guessing.",
  },
  "qwen-code": {
    name: "Qwen Code",
    note: "structured steps with an environment setup exchange",
    rules: [
      "Think through the change, then call one tool. After each result, check it against the goal.",
      "If a tool call fails, adjust once instead of repeating it unchanged.",
      "Prefer simple edits over rewrites.",
    ],
    setup: true,
  },
  "deepseek-tui": {
    name: "DeepSeek TUI",
    note: "direct terminal style with compact output",
    rules: [
      "Answer directly and use tools to confirm facts. Keep explanations compact.",
      "Show evidence from tool output when you report a result. Never invent file contents or test results.",
    ],
  },
  "swe-agent": {
    name: "SWE Agent",
    note: "discussion loop with fenced bash commands",
    format: "bash-fence",
    rules: [
      "Reproduce or locate the cause before changing code. Read the failing code and its callers.",
      "Make one focused change that fixes the root cause. Do not refactor unrelated code.",
      "Re-run the failing check after the change, then report the cause, the fix and the check result.",
    ],
  },
  minimal: {
    name: "Minimal",
    note: "shortest prompt for small or local models",
    rules: ["Use the tools. Do not guess. Answer briefly."],
  },
};
const HARNESS_IDS = Object.keys(HARNESSES);

function resolveHarness(name) {
  const raw = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  if (!raw) return null;
  if (HARNESSES[raw]) return raw;
  const alias = {
    default: "native",
    lantas: "native",
    claude: "claude-code",
    "claude-bare": "claude-code-bare",
    qwen: "qwen-code",
    kimi: "kimi-code",
    deepseek: "claude-code-bare",
    swe: "swe-agent",
  };
  return alias[raw] && HARNESSES[alias[raw]] ? alias[raw] : null;
}

function isAutoHarness(name) {
  const raw = String(name ?? "").trim().toLowerCase();
  return !raw || raw === "auto";
}

/** Picks a harness from the provider, base URL and model, like Open
 * Interpreter's automatic harness defaults. Explicit choices always win. */
function autoHarness(config = {}) {
  const provider = String(config.provider || "").toLowerCase();
  const model = String(config.model || "").toLowerCase();
  let base = "";
  try {
    base = String(baseUrl(config, config.provider) || "").toLowerCase();
  } catch {
    base = "";
  }
  const hay = `${provider} ${model} ${base}`;
  if (/kimi|moonshot/.test(hay)) return "kimi-code";
  if (/qwen|qwq|dashscope/.test(hay)) return "qwen-code";
  if (/deepseek/.test(hay)) return "claude-code-bare";
  if (provider === "anthropic" || /anthropic|claude|sonnet|opus|haiku/.test(hay)) return "claude-code";
  return "native";
}

function harnessFor(ctx = {}) {
  const requested = ctx.harness ?? ctx.config?.harness;
  if (isAutoHarness(requested)) return autoHarness(ctx.config || {});
  return resolveHarness(requested) || "native";
}

function defaultConfig() {
  return { provider: "anthropic", model: "claude-opus-4-5", providers: {}, mode: "build", harness: "auto" };
}

async function loadConfig() {
  try {
    const raw = await readFile(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...defaultConfig(),
      ...parsed,
      providers: { ...(parsed.providers || {}) },
    };
  } catch {
    return defaultConfig();
  }
}

async function saveConfig(config) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  // mode only applies to a newly created file; fix an older permissive config.
  await chmod(CONFIG_PATH, 0o600).catch(() => {});
}

/* ------------------------------------------------------------- sessions */

async function loadSessions() {
  try {
    const parsed = JSON.parse(await readFile(SESSIONS_PATH, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Save the conversation for this folder so `lantas --continue` can resume it. */
async function rememberSession(ctx) {
  if (!ctx?.sessionId) return;
  const sessions = await loadSessions();
  const first = ctx.history.find((turn) => turn.role === "user");
  sessions[ctx.cwd] = {
    id: ctx.sessionId,
    cwd: ctx.cwd,
    updated: Date.now(),
    title: String(first?.content || "Session").replace(/\s+/g, " ").slice(0, 80),
    history: ctx.history.slice(-40),
  };
  // Keep the store small: 20 most recent folders.
  const entries = Object.entries(sessions)
    .sort((a, b) => (b[1]?.updated || 0) - (a[1]?.updated || 0))
    .slice(0, 20);
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(SESSIONS_PATH, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(SESSIONS_PATH, 0o600).catch(() => {});
}

/* ------------------------------------------------------------------ mcp */

const mcpClients = new Map();

function mcpEnvValue(value, serverName) {
  if (typeof value !== "string") return String(value ?? "");
  if (value.startsWith("$")) {
    const key = value.replace(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/, "$1");
    const found = process.env[key];
    if (found === undefined) throw new Error(`Missing environment variable ${key} for MCP server ${serverName}`);
    return found;
  }
  return value
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, key) => {
      const found = process.env[key];
      if (found === undefined) throw new Error(`Missing environment variable ${key} for MCP server ${serverName}`);
      return found;
    })
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)\b/g, (whole, key) => {
      const found = process.env[key];
      if (found === undefined) throw new Error(`Missing environment variable ${key} for MCP server ${serverName}`);
      return found;
    });
}

/**
 * Reads mcp.json from ~/.agents, the parent folder and this project.
 * Repository files are untrusted: their commands only run with --trust-agents.
 */
async function loadMcpConfig(cwd, trustProject = false) {
  const dirs = [
    { dir: path.join(os.homedir(), ".agents"), trusted: true },
    { dir: path.join(cwd, "..", ".agents"), trusted: Boolean(trustProject) },
    { dir: path.join(cwd, ".agents"), trusted: Boolean(trustProject) },
  ];
  const servers = new Map();
  const warnings = [];
  for (const { dir, trusted } of dirs) {
    let raw;
    try {
      raw = await readFile(path.join(dir, "mcp.json"), "utf8");
    } catch {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      warnings.push(`${path.join(dir, "mcp.json")} is not valid JSON`);
      continue;
    }
    const table = parsed?.mcpServers && typeof parsed.mcpServers === "object" ? parsed.mcpServers : parsed;
    if (!table || typeof table !== "object") continue;
    if (!trusted) {
      const count = Object.values(table).filter((entry) => entry && typeof entry === "object").length;
      if (count > 0) {
        warnings.push(
          `Skipped ${path.join(dir, "mcp.json")} (repository MCP config is untrusted). Rerun with --trust-agents to load its ${count} server${count === 1 ? "" : "s"}.`,
        );
      }
      continue;
    }
    for (const [name, entry] of Object.entries(table)) {
      if (!name || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      try {
        if (typeof entry.url === "string" && entry.url.trim()) {
          const headers = {};
          for (const [key, value] of Object.entries(entry.headers || {})) {
            headers[key] = mcpEnvValue(value, name);
          }
          servers.set(name, {
            name,
            transport: "http",
            url: String(mcpEnvValue(entry.url.trim(), name)),
            headers,
          });
          continue;
        }
        if (typeof entry.command === "string" && entry.command.trim()) {
          const args = Array.isArray(entry.args) ? entry.args.map((value) => String(value)) : [];
          const env = { ...process.env };
          for (const [key, value] of Object.entries(entry.env || {})) {
            env[key] = mcpEnvValue(value, name);
          }
          servers.set(name, {
            name,
            transport: "stdio",
            command: entry.command.trim(),
            args,
            env,
          });
          continue;
        }
        warnings.push(`${name}: needs a url or a command`);
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
      }
    }
  }
  return { servers: Array.from(servers.values()), warnings };
}

function startStdioMcp(server) {
  const child = spawn(server.command, server.args || [], {
    cwd: server.cwd || process.cwd(),
    env: server.env || process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let nextId = 1;
  let stderr = "";
  const pending = new Map();
  const failAll = (error) => {
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  };
  child.on("error", (error) => failAll(new Error(`Could not start ${server.command}: ${error.message}`)));
  child.on("close", (code) =>
    failAll(new Error(`MCP server ${server.name} exited (${code ?? "signal"})${stderr ? `: ${stderr.slice(-300).trim()}` : ""}`)),
  );
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 4000) stderr = stderr.slice(-4000);
  });
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.id !== undefined && pending.has(message.id)) {
        const item = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) item.reject(new Error(message.error.message || "MCP error"));
        else item.resolve(message.result);
      }
    }
  });
  const request = (method, params = {}, timeoutMs = 30_000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP ${method} timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  const notify = (method, params = {}) => {
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
    } catch {
      /* the next request reports a closed pipe */
    }
  };
  return {
    request,
    notify,
    close: () => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    },
  };
}

async function httpMcpRpc(server, state, body) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(server.headers || {}),
  };
  if (state.id) headers["mcp-session-id"] = state.id;
  const response = await fetch(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const sid = response.headers.get("mcp-session-id");
  if (sid) state.id = sid;
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}${raw.trim() ? `: ${raw.trim().slice(0, 200)}` : ""}`);
  }
  const wanted = body.id;
  const frames = raw
    .split(/\n\n/)
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n"),
    )
    .filter(Boolean);
  for (const frame of frames.length ? frames : [raw]) {
    try {
      const parsed = JSON.parse(frame);
      if (wanted === undefined || parsed.id === wanted || parsed.id === null) return parsed;
    } catch {
      /* heartbeat or unrelated frame */
    }
  }
  if (wanted === undefined) return {};
  throw new Error("MCP server answered without a matching response");
}

async function mcpSession(server) {
  const existing = mcpClients.get(server.name);
  if (existing && existing.key === `${server.transport}:${server.url || server.command}`) return existing.client;
  if (existing?.client?.close) existing.client.close();
  const key = `${server.transport}:${server.url || server.command}`;
  let client;
  if (server.transport === "stdio") {
    const proc = startStdioMcp({ ...server, cwd: server.cwd });
    client = { request: (method, params) => proc.request(method, params), close: proc.close };
    mcpClients.set(server.name, { key, client });
    await proc.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "Lantas", version: VERSION },
    });
    proc.notify("notifications/initialized", {});
    return client;
  }
  const state = { id: undefined, nextId: 1 };
  client = {
    request: async (method, params) => {
      state.nextId += 1;
      const message = await httpMcpRpc(server, state, {
        jsonrpc: "2.0",
        id: state.nextId,
        method,
        params: params || {},
      });
      if (message.error) throw new Error(message.error.message || "MCP request failed");
      return message.result;
    },
  };
  mcpClients.set(server.name, { key, client });
  const init = await httpMcpRpc(server, state, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "Lantas", version: VERSION },
    },
  });
  if (init.error) {
    mcpClients.delete(server.name);
    throw new Error(init.error.message || "initialize failed");
  }
  await httpMcpRpc(server, state, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {},
  }).catch(() => {});
  return client;
}

function mcpResultText(result) {
  const payload = result || {};
  const text = [];
  for (const part of payload.content || []) {
    if (part.type === "text" && typeof part.text === "string") text.push(part.text.slice(0, 24_000));
    else if (part.type === "image") {
      text.push(`[image ${part.mimeType || "image"}, ~${Math.round((String(part.data || "").length * 3) / 4)} bytes]`);
    } else if (part.type === "resource" && part.resource) {
      const resource = part.resource;
      if (typeof resource.text === "string") text.push(resource.text.slice(0, 24_000));
      else if (typeof resource.blob === "string") {
        text.push(
          `[resource ${resource.uri || "unknown"}: ${resource.mimeType || "application/octet-stream"}, ~${Math.round((resource.blob.length * 3) / 4)} bytes, not displayable]`,
        );
      } else text.push(`[resource ${resource.uri || "unknown"}]`);
    } else if (part.type === "resource_link") {
      text.push(`[resource link ${part.uri || ""}${part.name ? ` (${part.name})` : ""}]`);
    } else {
      text.push(JSON.stringify(part));
    }
  }
  if (payload.structuredContent !== undefined) {
    const structured = JSON.stringify(payload.structuredContent);
    if (structured && !text.includes(structured)) text.push(structured.slice(0, 24_000));
  }
  return { ok: !payload.isError, text: text.join("\n").trim() || "(no text)" };
}

function closeMcpClients() {
  for (const entry of mcpClients.values()) {
    try {
      entry.client?.close?.();
    } catch {
      /* already closed */
    }
  }
  mcpClients.clear();
}

process.on("exit", closeMcpClients);

function envKey(provider) {
  for (const name of ENV_KEYS[provider] || []) {
    const value = (process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

function apiKey(config, provider) {
  return (config.providers?.[provider]?.apiKey || "").trim() || envKey(provider);
}

function baseUrl(config, provider) {
  const meta = PROVIDERS[provider];
  // LANTAS_BASE_URL points any provider at a local gateway, a proxy or a mock.
  // It is the only override that outranks the saved config.
  const override = (process.env.LANTAS_BASE_URL || "").trim();
  const configured = (config.providers?.[provider]?.baseUrl || "").trim();
  return (override || configured || meta.baseUrl).replace(/\/+$/, "");
}

function isConfigured(config, provider) {
  const meta = PROVIDERS[provider];
  if (!meta) return false;
  if (meta.needsKey) return Boolean(apiKey(config, provider));
  if (provider === "custom") return Boolean(baseUrl(config, provider));
  return true;
}

function firstConfigured(config) {
  return Object.keys(PROVIDERS).find((id) => isConfigured(config, id)) || null;
}

/* ------------------------------------------------------------------ pieces */

function displayPath(target) {
  const home = os.homedir();
  return target.startsWith(home) ? `~${target.slice(home.length)}` : target;
}

function gitBranch(cwd) {
  const result = spawnSync("git", ["branch", "--show-current"], {
    cwd,
    encoding: "utf8",
  });
  return result.status === 0 ? result.stdout.trim() : "";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function printHeader(config, cwd, mode) {
  const branch = gitBranch(cwd);
  const meta = PROVIDERS[config.provider];
  const state = mode === "plan" ? paint("Plan · read-only", C.yellow) : paint("Build", C.green);
  const harnessId = harnessFor({ config });
  const auto = isAutoHarness(config.harness);
  const harnessNote =
    harnessId === "native" && !auto
      ? ""
      : `  ${paint("·", C.faint)}  ${paint(`${HARNESSES[harnessId].name}${auto ? " (auto)" : ""}`, C.faint)}`;
  console.log(`  ${paint(displayPath(cwd), C.text)}${branch ? `  ${paint(branch, C.faint)}` : ""}`);
  console.log(`  ${state}  ${paint("·", C.faint)}  ${paint(meta?.name || config.provider, C.soft)}  ${paint(prettyModel(config.model), C.soft)}${harnessNote}`);
  console.log(`  ${rule()}`);
  console.log();
}

/* --------------------------------------------------------------- input/ui */

let rl = null;
let pendingLine = null;
let closed = false;
let interruptHandler = null;
const lineQueue = [];

function startInput() {
  if (rl) return;
  rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
    historySize: 200,
    removeHistoryDuplicates: true,
  });
  rl.on("line", (line) => {
    if (!pendingLine) {
      lineQueue.push(line);
      return;
    }
    const resolve = pendingLine;
    pendingLine = null;
    resolve(line);
  });
  rl.on("SIGINT", () => {
    if (interruptHandler) {
      interruptHandler();
      return;
    }
    process.stdout.write("\n");
    process.exit(130);
  });
  rl.on("close", () => {
    closed = true;
    if (pendingLine) {
      const resolve = pendingLine;
      pendingLine = null;
      resolve(null);
    }
  });
}

function takeLine() {
  if (lineQueue.length) return Promise.resolve(lineQueue.shift());
  if (closed) return Promise.resolve(null);
  return new Promise((resolve) => {
    pendingLine = resolve;
  });
}

function promptLine(question) {
  // In the boxed prompt every question is a label above the input, so the
  // caller's decoration is only used for the plain readline fallback.
  if (tuiOn) return tuiAsk(question);
  if (!rl && !closed) startInput();
  process.stdout.write(question);
  return takeLine();
}

async function readSecret(question) {
  if (tuiOn) {
    const value = await tuiAsk(question, { mask: true });
    return value || "";
  }
  process.stdout.write(question);
  if (!process.stdin.isTTY) {
    const line = await takeLine();
    return line || "";
  }
  if (!rl) startInput();
  if (lineQueue.length) return lineQueue.shift();
  const original = typeof rl._writeToOutput === "function" ? rl._writeToOutput.bind(rl) : null;
  if (original) {
    rl._writeToOutput = (chunk) => {
      const text = String(chunk);
      if (text.includes("\n") || text.includes("\r") || text.includes("\b")) {
        original(text);
        return;
      }
      process.stdout.write("•".repeat(Array.from(text).length));
    };
  }
  const line = await takeLine();
  if (original) rl._writeToOutput = original;
  process.stdout.write("\n");
  return line || "";
}

function spinner(label) {
  if (!IS_TTY) return { stop() {} };
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let index = 0;
  let printed = false;
  const timer = setInterval(() => {
    if (!printed) process.stdout.write("\x1b[?25l");
    printed = true;
    process.stdout.write(`\r${C.faint}${frames[index++ % frames.length]} ${label}${C.reset}\x1b[K`);
  }, 80);
  return {
    stop() {
      clearInterval(timer);
      if (printed) process.stdout.write(`\r\x1b[K${C.reset}\x1b[?25h`);
    },
  };
}

/* --------------------------------------------------------------------- tui */

/**
 * A boxed prompt with a footer, in the shape of a modern agent CLI.
 *
 * readline can only give a bare `› ` on a line of its own. This draws the box,
 * redraws it under the cursor as you type, and reads keys in raw mode so Tab,
 * Ctrl+P and the history keys work. Output from a turn prints above the box,
 * which is erased first and drawn again when the next line is asked for.
 */
let tuiOn = false;
let tuiLine = null;
let tuiHistory = [];
let tuiHistoryAt = -1;
let tuiDrawn = 0;
let tuiTextRow = 0;
let tuiCtx = null;

const plain = (text) => String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "");
const clip = (text, width) => {
  const flat = plain(text);
  if (flat.length <= width) return text;
  return flat.slice(0, Math.max(0, width - 1)) + "…";
};
const padTo = (text, width) => text + " ".repeat(Math.max(0, width - plain(text).length));

function tuiModeLabel() {
  const mode = tuiCtx?.ctx.mode || "build";
  return mode === "plan" ? paint("Plan", C.yellow) : paint("Build", C.green);
}

function tuiFocus() {
  const config = tuiCtx?.config;
  if (!config) return "";
  const meta = PROVIDERS[config.provider];
  return `${tuiModeLabel()} ${paint("·", C.faint)} ${paint(meta?.name || config.provider, C.soft)} ${paint(prettyModel(config.model), C.soft)}`;
}

function eraseTui() {
  if (!tuiOn || !tuiDrawn) return;
  // The cursor sits on the input row; the block starts tuiTextRow lines above.
  process.stdout.write(`\x1b[${tuiTextRow}A\r\x1b[0J`);
  tuiDrawn = 0;
}

function renderTui() {
  if (!tuiOn) return;
  eraseTui();
  const width = Math.max(40, Math.min(COLUMNS || 80, 86));
  // "│ " + "> " + text + " │": six columns of chrome inside the frame, so the
  // input row's border lands on the same column as the corners.
  const inner = width - 6;
  const label = tuiLine?.label || "";
  const typed = tuiLine?.mask
    ? "•".repeat(Array.from(tuiLine?.text || "").length)
    : tuiLine?.text || "";
  const placeholder =
    !typed && !label
      ? `${paint("Ask anything…", C.faint)}  ${paint('"What is the tech stack of this project?"', C.faint)}`
      : "";
  const shown = typed ? clip(typed, inner) : placeholder;
  const top = paint("╭" + "─".repeat(width - 2) + "╮", C.faint);
  const bottom = paint("╰" + "─".repeat(width - 2) + "╯", C.faint);
  const lines = [];
  if (label) lines.push(`  ${paint(clip(label, width - 2), C.soft)}`);
  lines.push(top);
  lines.push(
    `${paint("│", C.faint)} ${paint(">", tuiCtx?.ctx.mode === "plan" ? C.yellow : C.green)} ${padTo(shown, inner)} ${paint("│", C.faint)}`,
  );
  lines.push(bottom);
  const hints = "tab agents   ctrl+p commands";
  const left = `  ${tuiFocus()}`;
  const gap = Math.max(2, width - plain(left).length - hints.length);
  lines.push(`${left}${" ".repeat(gap)}${paint(hints, C.faint)}`);
  lines.push(`  ${paint("⏺", C.faint)} ${paint("Tip", C.soft)} ${paint("Type a task. /help lists commands, /exit leaves.", C.faint)}`);
  tuiTextRow = label ? 2 : 1;
  tuiDrawn = lines.length;
  process.stdout.write(lines.join("\n"));
  const up = lines.length - 1 - tuiTextRow;
  const col = 4 + plain(shown).length + 1;
  process.stdout.write(`${up > 0 ? `\x1b[${up}A` : ""}\r\x1b[${col}G`);
}

function startTui() {
  if (tuiOn) return;
  tuiOn = true;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", feedTui);
}

function stopTui() {
  if (!tuiOn) return;
  eraseTui();
  process.stdin.removeListener("data", feedTui);
  try {
    process.stdin.setRawMode(false);
  } catch {
    // Not a tty any more; nothing to restore.
  }
  process.stdin.pause();
  tuiOn = false;
}

function tuiAsk(label = "", options = {}) {
  return new Promise((resolve) => {
    tuiLine = {
      text: "",
      label: plain(label).trim(),
      mask: Boolean(options.mask),
      resolve,
    };
    tuiHistoryAt = -1;
    renderTui();
  });
}

function finishTui(value) {
  const line = tuiLine;
  if (!line) return;
  tuiLine = null;
  eraseTui();
  if (value === null) {
    process.stdout.write(`\n  ${paint("canceled", C.faint)}\n\n`);
    line.resolve(null);
    return;
  }
  if (!line.mask && value.trim()) {
    tuiHistory.push(value);
    if (tuiHistory.length > 200) tuiHistory.shift();
    process.stdout.write(`  ${paint("›", C.faint)} ${value}\n\n`);
  } else {
    process.stdout.write("\n");
  }
  line.resolve(value);
}

function toggleTuiMode() {
  if (!tuiCtx) return;
  tuiCtx.ctx.mode = tuiCtx.ctx.mode === "plan" ? "build" : "plan";
  tuiCtx.config.mode = tuiCtx.ctx.mode;
  void saveConfig(tuiCtx.config).catch(() => {});
  renderTui();
}

function historyStep(direction) {
  if (!tuiHistory.length) return;
  if (tuiHistoryAt === -1) tuiHistoryAt = tuiHistory.length;
  tuiHistoryAt = Math.min(tuiHistory.length, Math.max(0, tuiHistoryAt + direction));
  tuiLine.text = tuiHistoryAt >= tuiHistory.length ? "" : tuiHistory[tuiHistoryAt];
  renderTui();
}

/**
 * Splits what arrives on stdin into single keys.
 *
 * A keypress is one character, but a paste — or anything typed before the app
 * was ready — arrives as one string. Feeding that whole string to the key
 * handler meant `/exit\r` was treated as the word "/exit" with the Return
 * removed: the box filled in and Enter did nothing.
 */
function feedTui(input) {
  let index = 0;
  while (index < input.length) {
    if (input[index] === "\u001b") {
      const rest = input.slice(index);
      const sequence = /^\u001b\[[0-9;]*[A-Za-z~]/.exec(rest) || /^\u001bO[A-Za-z]/.exec(rest);
      if (sequence) {
        onTuiKey(sequence[0]);
        index += sequence[0].length;
        continue;
      }
      onTuiKey("\u001b");
      index += 1;
      continue;
    }
    onTuiKey(input[index]);
    index += 1;
  }
}

function onTuiKey(chunk) {
  if (!tuiLine) {
    if (chunk === "\u0003" && interruptHandler) interruptHandler();
    return;
  }
  if (chunk === "\u0003") {
    finishTui(null);
    return;
  }
  if (chunk === "\r" || chunk === "\n") {
    finishTui(tuiLine.text);
    return;
  }
  if (chunk === "\u007f" || chunk === "\b") {
    tuiLine.text = tuiLine.text.slice(0, -1);
    renderTui();
    return;
  }
  if (chunk === "\u0015") {
    tuiLine.text = "";
    renderTui();
    return;
  }
  if (chunk === "\u0017") {
    tuiLine.text = tuiLine.text.replace(/\s*\S+\s*$/, "");
    renderTui();
    return;
  }
  if (chunk === "\t" && !tuiLine.label) {
    toggleTuiMode();
    return;
  }
  if (chunk === "\u0010") {
    eraseTui();
    console.log(
      `  ${paint("/model  /provider  /plan  /build  /auto  /clear  /setup  /help  /exit", C.faint)}`,
    );
    console.log();
    renderTui();
    return;
  }
  if (chunk === "\u001b[A") {
    historyStep(-1);
    return;
  }
  if (chunk === "\u001b[B") {
    historyStep(1);
    return;
  }
  if (chunk.startsWith("\u001b")) return;
  const text = chunk.replace(/[\u0000-\u001f\u007f]/g, "");
  if (!text) return;
  tuiLine.text += text;
  renderTui();
}

/* --------------------------------------------------------------- streaming */

async function readSSE(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      onData(data);
    }
  }
}

async function readNdjson(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) onData(line);
    }
  }
  if (buffer.trim()) onData(buffer.trim());
}

async function streamChat({ config, provider, model, system, messages, signal, onDelta }) {
  const meta = PROVIDERS[provider];
  if (!meta) throw new Error(`Unknown provider: ${provider}`);
  const key = apiKey(config, provider);
  if (meta.needsKey && !key) {
    throw new Error(`No ${meta.name} key. Run \`lantas setup\`.`);
  }
  const base = baseUrl(config, provider);
  if (!base) throw new Error("This provider has no base URL. Run `lantas setup`.");

  let url;
  let headers = { "content-type": "application/json", accept: "text/event-stream" };
  let body;

  if (meta.kind === "anthropic") {
    url = `${base}/v1/messages`;
    headers = {
      ...headers,
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    };
    body = {
      model,
      max_tokens: 4096,
      system,
      stream: true,
      messages: messages.map(({ role, content }) => ({ role, content })),
    };
  } else if (meta.kind === "google") {
    url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(({ role, content }) => ({
        role: role === "assistant" ? "model" : "user",
        parts: [{ text: content }],
      })),
    };
  } else if (meta.kind === "ollama") {
    url = `${base}/api/chat`;
    headers = { "content-type": "application/json", accept: "application/x-ndjson" };
    body = {
      model,
      stream: true,
      messages: [{ role: "system", content: system }, ...messages],
      options: { temperature: 0.2 },
    };
  } else {
    url = `${base}/chat/completions`;
    headers = { ...headers, authorization: `Bearer ${key}` };
    body = {
      model,
      stream: true,
      temperature: 0.2,
      messages: [{ role: "system", content: system }, ...messages],
    };
  }

  // A provider that never answers used to leave the spinner turning forever,
  // which looks exactly like a frozen app. The timer only covers reaching the
  // provider: once headers arrive the stream keeps its own signal and a long
  // answer is never cut short.
  const headerTimeout = Number(process.env.LANTAS_TIMEOUT_MS) || 45_000;
  let response;
  let headerTimer;
  try {
    response = await Promise.race([
      fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      }),
      new Promise((_, reject) => {
        headerTimer = setTimeout(() => {
          const error = new Error(
            `No answer from ${meta.name} after ${Math.round(headerTimeout / 1000)}s. Check the connection${base ? ` or ${base}` : ""}.`,
          );
          error.name = "TimeoutError";
          reject(error);
        }, headerTimeout);
      }),
    ]);
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw error;
    throw new Error(`Could not reach ${meta.name} at ${base}. ${error?.message || ""}`.trim());
  } finally {
    clearTimeout(headerTimer);
  }

  if (!response.ok) {
    const raw = await response.text().catch(() => "");
    let detail = raw.slice(0, 320);
    try {
      const parsed = JSON.parse(raw);
      detail = parsed?.error?.message || parsed?.message || detail;
    } catch {
      /* keep raw */
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`${meta.name} rejected the API key (${response.status}). Run \`lantas setup\`.`);
    }
    if (response.status === 404) {
      throw new Error(`${meta.name} does not know the model “${model}”. Run \`lantas models\` or \`/model\`.`);
    }
    throw new Error(`${meta.name} error ${response.status}: ${detail}`);
  }

  if (meta.kind === "ollama") {
    await readNdjson(response, (line) => {
      try {
        const event = JSON.parse(line);
        const text = event?.message?.content;
        if (text) onDelta(text);
      } catch {
        /* a short final line can be incomplete */
      }
    });
    return;
  }

  await readSSE(response, (data) => {
    try {
      const event = JSON.parse(data);
      if (meta.kind === "anthropic") {
        if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
          onDelta(event.delta.text || "");
        }
      } else if (meta.kind === "google") {
        const parts = event?.candidates?.[0]?.content?.parts || [];
        for (const part of parts) if (part?.text) onDelta(part.text);
      } else {
        const text = event?.choices?.[0]?.delta?.content;
        if (text) onDelta(text);
      }
    } catch {
      /* ignore keep-alives and provider notices */
    }
  });
}

/* ------------------------------------------------------------------- tools */

const IGNORE = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".turbo",
  ".cache",
  ".venv",
  "__pycache__",
  ".logs",
  "Library",
  "Pods",
  ".DS_Store",
]);

const MAX_FILE = 400_000;

function safePath(cwd, raw) {
  const value = String(raw || "").replace(/\\/g, "/").trim();
  if (!value) throw new Error("A path is required.");
  if (path.isAbsolute(value)) throw new Error("Use a path relative to this folder.");
  const resolved = path.resolve(cwd, value);
  const relative = path.relative(cwd, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("That path leaves this folder.");
  }
  return { absolute: resolved, relative: relative || "." };
}

async function walk(cwd, limit = 6000) {
  const out = [];
  const visit = async (dir, prefix) => {
    if (out.length >= limit) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (IGNORE.has(entry.name) || entry.name.startsWith(".git")) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(path.join(dir, entry.name), relative);
      } else if (entry.isFile()) {
        out.push(relative);
      }
    }
  };
  await visit(cwd, "");
  return out;
}

function globToRegex(pattern) {
  const escaped = String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const source = escaped
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, ".")
    .replace(/\u0000/g, "(?:.*/)?");
  return new RegExp(`^${source}$`, "i");
}

function diff(before, after) {
  const oldLines = before ? before.split("\n") : [];
  const newLines = after ? after.split("\n") : [];
  if (oldLines.length > 1200 || newLines.length > 1200) {
    return {
      lines: [
        ...oldLines.slice(0, 60).map((text) => ({ type: "del", text })),
        ...newLines.slice(0, 60).map((text) => ({ type: "add", text })),
      ],
      added: newLines.length,
      removed: oldLines.length,
      truncated: true,
    };
  }
  const table = Array.from({ length: oldLines.length + 1 }, () =>
    new Array(newLines.length + 1).fill(0),
  );
  for (let i = oldLines.length - 1; i >= 0; i -= 1) {
    for (let j = newLines.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        oldLines[i] === newLines[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const lines = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ type: "ctx", text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ type: "del", text: oldLines[i] });
      removed += 1;
      i += 1;
    } else {
      lines.push({ type: "add", text: newLines[j] });
      added += 1;
      j += 1;
    }
  }
  while (i < oldLines.length) {
    lines.push({ type: "del", text: oldLines[i++] });
    removed += 1;
  }
  while (j < newLines.length) {
    lines.push({ type: "add", text: newLines[j++] });
    added += 1;
  }
  return { lines, added, removed, truncated: false };
}

function printDiff(before, after) {
  const result = diff(before, after);
  const limit = 160;
  let shown = 0;
  for (const line of result.lines) {
    if (shown >= limit) break;
    shown += 1;
    const text = sanitize(line.text);
    if (line.type === "add") console.log(`  ${paint(`+ ${text}`, C.green)}`);
    else if (line.type === "del") console.log(`  ${paint(`- ${text}`, C.red)}`);
    else console.log(`  ${paint(`  ${text}`, C.faint)}`);
  }
  if (result.lines.length > limit || result.truncated) {
    console.log(`  ${paint("… diff shortened", C.faint)}`);
  }
  return result;
}

async function confirm(ctx, action) {
  if (ctx.mode === "plan") return false;
  if (ctx.autoApprove) return true;
  if (!process.stdin.isTTY && !IN_APP) {
    console.log(`  ${paint("non-interactive: rerun with --yes to allow this", C.yellow)}`);
    return false;
  }
  const answer = (await promptLine(
    `  ${paint(action, C.yellow)} ${paint("[y/N/a]", C.faint)} `,
  )) || "";
  const clean = answer.trim().toLowerCase();
  if (clean === "a") {
    ctx.autoApprove = true;
    return true;
  }
  return clean === "y" || clean === "yes";
}

/* ---- coding edits shared by write/edit/apply_patch ---- */

const TRUNCATED_MIN_LINES = 30;

function netOpenBrackets(text) {
  let open = 0;
  for (const ch of String(text)) {
    if (ch === "(" || ch === "[" || ch === "{") open += 1;
    else if (ch === ")" || ch === "]" || ch === "}") open -= 1;
  }
  return open;
}

/** Refuse a write that looks like a cut-off copy of a much larger file. */
function truncationRefusal(pathLabel, before, after) {
  if (!before) return "";
  const oldLines = before.split("\n").length;
  if (oldLines < TRUNCATED_MIN_LINES) return "";
  if (after.length >= before.length * 0.6) return "";
  if (netOpenBrackets(before) !== 0) return "";
  const openBrackets = netOpenBrackets(after);
  if (openBrackets <= 0) return "";
  const trimmed = after.trimEnd();
  const lastLineRaw = trimmed.slice(trimmed.lastIndexOf("\n") + 1).trim();
  const lastLine = lastLineRaw.length > 120 ? `…${lastLineRaw.slice(-120)}` : lastLineRaw;
  return `Refused to write ${pathLabel}: the new content (${after.split("\n").length} lines) is far shorter than the current file (${oldLines} lines) and ends with ${openBrackets} unclosed bracket${openBrackets === 1 ? "" : "s"} (last line: \`${lastLine}\`), so it looks like a cut-off copy of the file. Nothing was written; the existing file is unchanged. To change part of this file, use edit or apply_patch; to replace it, send the complete file in one write.`;
}

const PATCH_MARKER_CLI =
  /^\*\*\* (?:Begin Patch|End Patch|Add File:|Update File:|Delete File:|Move to:|End of File)(?:\s|$)/;

/** Real patch markers only; Markdown lines such as ` *** bold` are content. */
function isPatchMarkerCli(line) {
  return PATCH_MARKER_CLI.test(String(line ?? "").trim());
}

function cleanDiffText(raw) {
  const text = String(raw ?? "");
  const fenced =
    text.match(/```diff\r?\n([\s\S]*?)\r?\n```/i) ||
    text.trim().match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/);
  return (fenced ? fenced[1] : text).replace(/\r\n/g, "\n");
}

function findContextLines(inputLines, context, cursor, eof) {
  if (!context.length) return eof ? inputLines.length : cursor;
  const find = (from, map) => {
    for (let start = Math.max(0, from); start + context.length <= inputLines.length; start += 1) {
      let same = true;
      for (let offset = 0; offset < context.length; offset += 1) {
        if (map(inputLines[start + offset]) !== map(context[offset])) {
          same = false;
          break;
        }
      }
      if (same) return start;
    }
    return -1;
  };
  const maps = [(value) => value, (value) => value.trimEnd(), (value) => value.trim()];
  if (eof) {
    const from = Math.max(0, inputLines.length - context.length);
    for (const map of maps) {
      const hit = find(from, map);
      if (hit >= 0) return hit;
    }
  }
  for (const map of maps) {
    const hit = find(cursor, map);
    if (hit >= 0) return hit;
  }
  return -1;
}

function applyDiffToSourceCli(source, diff) {
  const lines = diff.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const sections = [];
  let section = null;
  for (const line of lines) {
    if (line.startsWith("@@")) {
      if (section) sections.push(section);
      section = { header: line, body: [] };
    } else {
      if (!section) section = { header: "", body: [] };
      section.body.push(line);
    }
  }
  if (section) sections.push(section);
  const inputLines = source.split("\n");
  const chunks = [];
  let cursor = 0;
  for (const rawSection of sections) {
    let anchor = "";
    const header = rawSection.header.trim();
    if (header.startsWith("@@ ") && !/^@@.*@@/.test(header)) anchor = header.slice(3).trim();
    const context = [];
    const sectionChunks = [];
    let del = [];
    let ins = [];
    let eof = false;
    const flush = () => {
      if (!del.length && !ins.length) return;
      sectionChunks.push({ contextIndex: context.length - del.length, del, ins });
      del = [];
      ins = [];
    };
    for (const rawLine of rawSection.body) {
      if (isPatchMarkerCli(rawLine)) {
        if (rawLine.trim() === "*** End of File") eof = true;
        break;
      }
      if (rawLine.startsWith("\\ No newline at end of file")) continue;
      const line = rawLine === "" ? " " : rawLine;
      const prefix = line[0];
      if (prefix !== " " && prefix !== "+" && prefix !== "-") {
        throw new Error(`Invalid diff line: ${rawLine}`);
      }
      const content = line.slice(1);
      if (prefix === " ") {
        flush();
        context.push(content);
      } else if (prefix === "-") {
        if (ins.length > 0) flush();
        del.push(content);
        context.push(content);
      } else {
        ins.push(content);
      }
    }
    flush();
    if (!context.length && !sectionChunks.length) continue;
    if (anchor) {
      let at = inputLines.findIndex((line, i) => i >= cursor && line === anchor);
      if (at < 0) at = inputLines.findIndex((line, i) => i >= cursor && line.trim() === anchor.trim());
      if (at >= 0) cursor = at + 1;
    }
    const matched = findContextLines(inputLines, context, cursor, eof);
    if (matched < 0) {
      throw new Error(
        `The patch context was not found in the file (near "${context.find((line) => line.trim()) ?? ""}"). Read the current file and copy the lines verbatim.`,
      );
    }
    for (const chunk of sectionChunks) {
      chunks.push({ origIndex: matched + chunk.contextIndex, del: chunk.del, ins: chunk.ins });
    }
    cursor = matched + context.length;
  }
  if (!chunks.length) throw new Error("The patch diff has no +/- changes.");
  chunks.sort((a, b) => a.origIndex - b.origIndex);
  const output = [];
  let at = 0;
  for (const chunk of chunks) {
    if (chunk.origIndex < at) throw new Error("Patch hunks overlap.");
    if (chunk.origIndex + chunk.del.length > inputLines.length) {
      throw new Error("A patch hunk falls outside the end of the file.");
    }
    output.push(...inputLines.slice(at, chunk.origIndex), ...chunk.ins);
    at = chunk.origIndex + chunk.del.length;
  }
  output.push(...inputLines.slice(at));
  return output.join("\n");
}

function applyUpdateDiffCli(source, rawDiff) {
  const diff = cleanDiffText(rawDiff);
  if (!diff.trim()) throw new Error("The patch diff is empty.");
  const normalized = source.replace(/\r\n/g, "\n");
  const attempts = [normalized, normalized.endsWith("\n") ? normalized.slice(0, -1) : `${normalized}\n`];
  const intended = diff
    .split("\n")
    .some((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"));
  let lastError;
  for (const attempt of attempts) {
    try {
      const patched = applyDiffToSourceCli(attempt, diff);
      if (intended && patched === attempt) throw new Error("The patch produced no content changes.");
      return patched;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function parsePatchOpsCli(args) {
  const createKinds = new Set(["create_file", "create", "add", "add_file", "write_file", "write"]);
  const updateKinds = new Set(["update_file", "update", "modify", "edit", "replace"]);
  const deleteKinds = new Set(["delete_file", "delete", "remove", "rm"]);
  const input =
    typeof args.input === "string" ? args.input : typeof args.patch === "string" ? args.patch : "";
  if (input.trim()) {
    const text = input
      .trim()
      .replace(/^```[a-zA-Z0-9_-]*\r?\n/, "")
      .replace(/\r?\n```$/, "")
      .replace(/\r\n/g, "\n");
    const lines = text.split("\n");
    const ops = [];
    let index = 0;
    let sawMarker = false;
    const collect = () => {
      const body = [];
      while (index < lines.length && !isPatchMarkerCli(lines[index])) {
        body.push(lines[index]);
        index += 1;
      }
      return body;
    };
    while (index < lines.length) {
      const line = lines[index];
      const trimmed = line.trim();
      if (!trimmed || trimmed === "*** Begin Patch" || trimmed === "*** End Patch" || trimmed === "*** End of File") {
        index += 1;
        continue;
      }
      if (trimmed.startsWith("*** Add File:")) {
        sawMarker = true;
        const target = trimmed.slice("*** Add File:".length).trim();
        if (!target) throw new Error("Add File needs a path.");
        index += 1;
        const body = collect();
        ops.push({
          type: "create_file",
          path: target,
          diff: body
            .map((row) => (row.startsWith("+") ? row.slice(1) : row))
            .join("\n")
            .replace(/\n+$/, ""),
        });
        continue;
      }
      if (trimmed.startsWith("*** Update File:")) {
        sawMarker = true;
        const target = trimmed.slice("*** Update File:".length).trim();
        if (!target) throw new Error("Update File needs a path.");
        index += 1;
        ops.push({ type: "update_file", path: target, diff: collect().join("\n") });
        continue;
      }
      if (trimmed.startsWith("*** Delete File:")) {
        sawMarker = true;
        const target = trimmed.slice("*** Delete File:".length).trim();
        if (!target) throw new Error("Delete File needs a path.");
        index += 1;
        ops.push({ type: "delete_file", path: target });
        continue;
      }
      if (trimmed.startsWith("*** Move to:")) {
        throw new Error("apply_patch does not support Move to. Use update_file, then delete_file.");
      }
      if (isPatchMarkerCli(trimmed)) throw new Error(`Invalid apply_patch line: ${trimmed}`);
      if (!sawMarker && /^(---|\+\+\+|@@| |\+|-)/.test(line)) {
        const opsFromDiff = [];
        let cursor = 0;
        while (cursor < lines.length) {
          if (!lines[cursor].startsWith("--- ")) {
            cursor += 1;
            continue;
          }
          let target = "";
          let start = cursor + 1;
          if (lines[start]?.startsWith("+++ ")) {
            target = lines[start].slice(4).split("\t")[0].trim();
            start += 1;
          }
          if (!target) {
            cursor += 1;
            continue;
          }
          const clean = target.replace(/^"(.*)"$/, "$1").replace(/^[ab]\//, "");
          const body = [];
          let next = start;
          while (next < lines.length && !lines[next].startsWith("--- ")) {
            body.push(lines[next]);
            next += 1;
          }
          opsFromDiff.push({ type: "update_file", path: clean, diff: body.join("\n") });
          cursor = next;
        }
        if (opsFromDiff.length) return opsFromDiff;
        throw new Error(
          "No file changes found in the diff. Use *** Begin Patch ... *** End Patch, or a unified diff with --- and +++ headers.",
        );
      }
      throw new Error(`Invalid apply_patch line: ${line}`);
    }
    if (!ops.length) {
      throw new Error(
        "No files found in the patch. Use *** Begin Patch, *** Add/Update/Delete File: path, then *** End Patch.",
      );
    }
    return ops;
  }
  const rawOps = Array.isArray(args.operations)
    ? args.operations
    : args.operation && typeof args.operation === "object"
      ? [args.operation]
      : Array.isArray(args.edits)
        ? args.edits
        : typeof args.type === "string"
          ? [args]
          : [];
  if (!rawOps.length) {
    throw new Error(
      'apply_patch needs {"input":"*** Begin Patch\\n*** Update File: path\\n@@\\n-old\\n+new\\n*** End Patch"} or {"operation":{"type":"update_file","path":"…","diff":"…"}}.',
    );
  }
  return rawOps.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Each apply_patch operation must be an object.");
    const kind = String(raw.type ?? raw.action ?? raw.op ?? "")
      .trim()
      .toLowerCase()
      .replace(/[-\s]+/g, "_");
    const target = String(raw.path ?? raw.file ?? raw.filename ?? "").trim();
    if (!target) throw new Error("Each apply_patch operation needs a path.");
    const diff =
      typeof raw.diff === "string"
        ? raw.diff
        : typeof raw.patch === "string"
          ? raw.patch
          : typeof raw.content === "string"
            ? raw.content
            : "";
    if (createKinds.has(kind)) {
      if (!diff.trim()) throw new Error(`create_file ${target} needs a diff or content.`);
      return { type: "create_file", path: target, diff };
    }
    if (updateKinds.has(kind)) {
      if (!diff.trim()) throw new Error(`update_file ${target} needs a diff.`);
      return { type: "update_file", path: target, diff };
    }
    if (deleteKinds.has(kind)) return { type: "delete_file", path: target };
    throw new Error(
      `Unknown apply_patch operation type "${kind || "(empty)"}". Use create_file, update_file or delete_file.`,
    );
  });
}

async function executeTool(call, ctx) {
  const name = String(call.name || "").toLowerCase();
  const args = call.args || {};
  const readOnly =
    ["read", "list", "glob", "grep"].includes(name) ||
    (name === "git" &&
      ["status", "diff", "log", "show", "branch", "branches"].includes(
        String(args.action || "status").toLowerCase(),
      )) ||
    (name === "mcp" && ["servers", "tools"].includes(String(args.action || "servers").toLowerCase()));

  if (ctx.mode === "plan" && !readOnly) {
    console.log(`  ${paint(`· ${name} skipped (plan mode)`, C.faint)}`);
    return {
      ok: false,
      summary: "read-only",
      content: "Plan mode is read-only. Answer with a plan; do not retry this tool.",
    };
  }

  try {
    switch (name) {
      case "read": {
        const multi = Array.isArray(args.paths) ? args.paths : Array.isArray(args.files) ? args.files : [];
        const requests = [];
        for (const entry of multi) {
          if (typeof entry === "string") requests.push({ path: entry });
          else if (entry && typeof entry === "object") requests.push(entry);
        }
        if (!requests.length) {
          requests.push({ path: args.path, offset: args.offset, limit: args.limit });
        }
        const readOne = async (request) => {
          const target = safePath(ctx.cwd, request.path);
          const info = await stat(target.absolute);
          if (info.size > MAX_FILE) {
            return {
              ok: false,
              summary: "too large",
              content: `${target.relative} is ${formatBytes(info.size)}; read a slice with offset/limit.`,
            };
          }
          const buffer = await readFile(target.absolute);
          if (buffer.includes(0)) {
            return { ok: false, summary: "binary", content: `${target.relative} is binary.` };
          }
          const text = buffer.toString("utf8");
          const all = text.split("\n");
          const offset = Math.max(0, Number(request.offset ?? 0) || 0);
          const limit = Math.min(2000, Math.max(1, Number(request.limit ?? args.limit ?? 300) || 300));
          const slice = all.slice(offset, offset + limit);
          const body = slice
            .map((line, index) => `${String(offset + index + 1).padStart(5)} | ${line}`)
            .join("\n");
          return {
            ok: true,
            summary: `${slice.length} lines`,
            content: `${target.relative} (${all.length} lines)\n${body}`,
          };
        };
        if (requests.length === 1) {
          const target = safePath(ctx.cwd, requests[0].path);
          console.log(`  ${paint("· read", C.faint)} ${target.relative}`);
          let result;
          try {
            result = await readOne(requests[0]);
          } catch (error) {
            result = {
              ok: false,
              summary: "could not read",
              content: `${target.relative}: ${error instanceof Error ? error.message : String(error)}`,
            };
          }
          if (result.ok) console.log(`  ${paint(`✓ ${result.summary}`, C.faint)}`);
          return result;
        }
        console.log(`  ${paint(`· read ${requests.length} files`, C.faint)}`);
        const outcomes = [];
        for (const request of requests.slice(0, 20)) {
          try {
            outcomes.push(await readOne(request));
          } catch (error) {
            outcomes.push({
              ok: false,
              summary: "error",
              content: `Failed to read ${request.path}: ${error instanceof Error ? error.message : String(error)}`,
            });
          }
        }
        const okCount = outcomes.filter((outcome) => outcome.ok).length;
        return {
          ok: okCount > 0,
          summary: `${okCount}/${outcomes.length} files`,
          content: outcomes
            .map((outcome) => (outcome.ok ? outcome.content : `Failed: ${outcome.content}`))
            .join("\n\n"),
        };
      }

      case "list": {
        const wanted = String(args.path || "").trim();
        const dir = wanted ? safePath(ctx.cwd, wanted) : { absolute: ctx.cwd, relative: "." };
        console.log(`  ${paint("· list", C.faint)} ${dir.relative}`);
        let entries;
        try {
          entries = await readdir(dir.absolute, { withFileTypes: true });
        } catch {
          return { ok: false, summary: "not found", content: `No folder at ${dir.relative}.` };
        }
        const rows = [];
        for (const entry of entries) {
          if (entry.name === ".git") continue;
          let size = 0;
          if (entry.isFile()) {
            try {
              size = (await stat(path.join(dir.absolute, entry.name))).size;
            } catch {
              /* the size is optional */
            }
          }
          rows.push({ name: entry.name, dir: entry.isDirectory(), size });
        }
        rows.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
        return {
          ok: true,
          summary: `${rows.length} entries`,
          content: `${dir.relative}:\n${
            rows
              .slice(0, 400)
              .map((row) => `${row.name}${row.dir ? "/" : row.size ? ` (${formatBytes(row.size)})` : ""}`)
              .join("\n") || "(empty folder)"
          }${rows.length > 400 ? `\n… ${rows.length - 400} more` : ""}`,
        };
      }

      case "glob": {
        const pattern = String(args.pattern || "**/*");
        console.log(`  ${paint("· glob", C.faint)} ${pattern}`);
        const regex = globToRegex(pattern);
        const files = (await walk(ctx.cwd)).filter((file) => regex.test(file)).slice(0, 300);
        console.log(`  ${paint(`✓ ${files.length} files`, C.faint)}`);
        return {
          ok: true,
          summary: `${files.length} files`,
          content: files.length
            ? files.join("\n")
            : `Nothing matched ${pattern}. Try **/*${pattern.includes(".") ? "" : ".*"}.`,
        };
      }

      case "grep": {
        const pattern = String(args.pattern || "");
        if (!pattern) throw new Error("grep needs a pattern.");
        console.log(`  ${paint("· grep", C.faint)} ${pattern}`);
        let regex;
        try {
          regex = new RegExp(pattern, "i");
        } catch {
          regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        }
        const scope = args.path ? safePath(ctx.cwd, args.path).relative : "";
        const limit = Math.min(200, Math.max(1, Number(args.limit || 60) || 60));
        const files = (await walk(ctx.cwd)).filter(
          (file) => !scope || file === scope || file.startsWith(`${scope.replace(/\/$/, "")}/`),
        );
        const hits = [];
        for (const file of files) {
          if (hits.length >= limit) break;
          let text;
          try {
            const info = await stat(path.join(ctx.cwd, file));
            if (info.size > MAX_FILE) continue;
            text = await readFile(path.join(ctx.cwd, file), "utf8");
          } catch {
            continue;
          }
          if (text.includes("\u0000")) continue;
          const lines = text.split("\n");
          for (let index = 0; index < lines.length; index += 1) {
            if (!regex.test(lines[index])) continue;
            hits.push(`${file}:${index + 1}: ${lines[index].trim().slice(0, 180)}`);
            if (hits.length >= limit) break;
          }
        }
        console.log(`  ${paint(`✓ ${hits.length} matches`, C.faint)}`);
        return {
          ok: true,
          summary: `${hits.length} matches`,
          content: hits.length ? hits.join("\n") : `No match for ${pattern}.`,
        };
      }

      case "write": {
        const target = safePath(ctx.cwd, args.path);
        const content = String(args.content ?? "");
        let before = "";
        let existed = true;
        try {
          before = await readFile(target.absolute, "utf8");
        } catch {
          existed = false;
        }
        if (existed) {
          const refused = truncationRefusal(target.relative, before, content);
          if (refused) return { ok: false, summary: "refused", content: refused };
        }
        console.log(`\n  ${paint(existed ? "update" : "create", C.text)} ${paint(target.relative, C.soft)}`);
        printDiff(before, content);
        const allowed = await confirm(ctx, existed ? `Overwrite ${target.relative}?` : `Create ${target.relative}?`);
        if (!allowed) {
          console.log(`  ${paint("declined", C.faint)}`);
          return { ok: false, summary: "declined", content: "The user declined this write. Do not retry it." };
        }
        await mkdir(path.dirname(target.absolute), { recursive: true });
        await writeFile(target.absolute, content, "utf8");
        console.log(`  ${paint(`✓ ${target.relative}`, C.green)}`);
        return {
          ok: true,
          summary: `${existed ? "updated" : "created"} ${target.relative}`,
          content: `${existed ? "Updated" : "Created"} ${target.relative} (${content.split("\n").length} lines).`,
        };
      }

      case "edit": {
        const target = safePath(ctx.cwd, args.path);
        const replacements = [];
        const topOld = String(args.oldString ?? args.old_string ?? "");
        if (topOld) {
          replacements.push({
            oldString: topOld,
            newString: String(args.newString ?? args.new_string ?? ""),
            replaceAll: Boolean(args.replaceAll ?? args.allowMultiple),
          });
        }
        const rawReplacements = Array.isArray(args.replacements)
          ? args.replacements
          : Array.isArray(args.edits)
            ? args.edits
            : [];
        for (const item of rawReplacements) {
          if (!item || typeof item !== "object") continue;
          const oldString = String(item.oldString ?? item.old_string ?? item.old_str ?? item.search ?? "");
          if (!oldString) continue;
          replacements.push({
            oldString,
            newString: String(item.newString ?? item.new_string ?? item.new_str ?? item.replace ?? ""),
            replaceAll: Boolean(item.replaceAll ?? item.allowMultiple ?? item.all),
          });
        }
        if (!replacements.length) throw new Error("edit needs oldString or replacements.");
        const before = await readFile(target.absolute, "utf8");
        let next = before;
        for (let index = 0; index < replacements.length; index += 1) {
          const { oldString, newString, replaceAll } = replacements[index];
          const where = replacements.length > 1 ? ` (replacement ${index + 1} of ${replacements.length})` : "";
          const occurrences = next.split(oldString).length - 1;
          if (occurrences === 0) {
            return {
              ok: false,
              summary: "not found",
              content: `That exact text is not in ${target.relative}${where}. Read it and copy the text verbatim.${
                replacements.length > 1 ? " Replacements apply in order; an earlier one may have changed this text." : ""
              }`,
            };
          }
          if (occurrences > 1 && !replaceAll) {
            return {
              ok: false,
              summary: "ambiguous",
              content: `${oldString.slice(0, 60)} appears ${occurrences} times in ${target.relative}${where}. Include more context or pass replaceAll.`,
            };
          }
          // A function replacer keeps `$&`, `$1` and `$'` literal in the new text;
          // model-written code uses those characters for real.
          next = replaceAll ? next.split(oldString).join(newString) : next.replace(oldString, () => newString);
        }
        const refused = truncationRefusal(target.relative, before, next);
        if (refused) return { ok: false, summary: "refused", content: refused };
        console.log(`\n  ${paint("edit", C.text)} ${paint(target.relative, C.soft)}`);
        printDiff(before, next);
        const allowed = await confirm(
          ctx,
          `Apply ${replacements.length > 1 ? `${replacements.length} edits` : "edit"} to ${target.relative}?`,
        );
        if (!allowed) {
          console.log(`  ${paint("declined", C.faint)}`);
          return { ok: false, summary: "declined", content: "The user declined this edit. Do not retry it." };
        }
        await writeFile(target.absolute, next, "utf8");
        console.log(`  ${paint(`✓ ${target.relative}`, C.green)}`);
        return {
          ok: true,
          summary: `edited ${target.relative}`,
          content: `Edited ${target.relative}${
            replacements.length > 1 ? ` (${replacements.length} replacements)` : ""
          }.`,
        };
      }

      case "apply_patch": {
        let ops;
        try {
          ops = parsePatchOpsCli(args);
        } catch (error) {
          return {
            ok: false,
            summary: "invalid patch",
            content: error instanceof Error ? error.message : String(error),
          };
        }
        const applied = [];
        const failures = [];
        for (const op of ops) {
          const target = safePath(ctx.cwd, op.path);
          if (op.type === "delete_file") {
            let exists = true;
            try {
              await stat(target.absolute);
            } catch {
              exists = false;
            }
            if (!exists) {
              failures.push(`No file at ${target.relative} to delete.`);
              continue;
            }
            console.log(`\n  ${paint("delete", C.text)} ${paint(target.relative, C.soft)}`);
            const allowed = await confirm(ctx, `Delete ${target.relative}?`);
            if (!allowed) {
              failures.push(`The user declined deleting ${target.relative}.`);
              continue;
            }
            await rm(target.absolute, { force: true });
            applied.push(`Deleted ${target.relative}`);
            continue;
          }
          let before = "";
          let exists = false;
          try {
            before = await readFile(target.absolute, "utf8");
            exists = true;
          } catch {
            exists = false;
          }
          let next;
          if (op.type === "create_file") {
            if (exists && before.trim()) {
              failures.push(`${target.relative} already exists. Use update_file to change it.`);
              continue;
            }
            const lines = cleanDiffText(op.diff).split("\n");
            while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
            const nonEmpty = lines.filter((line) => line.trim().length > 0);
            const plus = nonEmpty.filter((line) => line.startsWith("+")).length;
            next =
              nonEmpty.length > 0 && plus === nonEmpty.length
                ? lines.map((line) => (line.startsWith("+") ? line.slice(1) : line)).join("\n")
                : lines
                    .filter(
                      (line) =>
                        !line.startsWith("--- ") &&
                        !line.startsWith("+++ ") &&
                        !line.startsWith("@@") &&
                        !isPatchMarkerCli(line),
                    )
                    .join("\n");
          } else {
            if (!exists) {
              failures.push(`No file at ${target.relative} to update. Use create_file for a new file.`);
              continue;
            }
            try {
              next = applyUpdateDiffCli(before, op.diff);
            } catch (error) {
              failures.push(
                `Failed to apply patch to ${target.relative}: ${error instanceof Error ? error.message : String(error)}`,
              );
              continue;
            }
            const refused = truncationRefusal(target.relative, before, next);
            if (refused) {
              failures.push(refused);
              continue;
            }
          }
          console.log(`\n  ${paint(exists ? "update" : "create", C.text)} ${paint(target.relative, C.soft)}`);
          if (exists) printDiff(before, next);
          const allowed = await confirm(ctx, `${exists ? "Apply patch to" : "Create"} ${target.relative}?`);
          if (!allowed) {
            failures.push(`The user declined the patch to ${target.relative}.`);
            continue;
          }
          await mkdir(path.dirname(target.absolute), { recursive: true });
          await writeFile(target.absolute, next, "utf8");
          console.log(`  ${paint(`✓ ${target.relative}`, C.green)}`);
          applied.push(`${exists ? "Updated" : "Created"} ${target.relative}`);
        }
        const ok = failures.length === 0;
        return {
          ok,
          summary: ok ? `patched ${applied.length} file${applied.length === 1 ? "" : "s"}` : "patch failed",
          content:
            [...applied, ...failures.map((failure) => `Error: ${failure}`)].join("\n") ||
            "The patch changed nothing.",
        };
      }

      case "git": {
        const action = String(args.action || "status").toLowerCase();
        const pathArg = args.path ? safePath(ctx.cwd, args.path).relative : "";
        const branchArg = String(args.branch || args.name || "").trim();
        const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;
        const limit = Math.min(50, Math.max(1, Number(args.limit || 12) || 12));
        let command = "";
        let confirmText = "";
        if (action === "status") command = "git status --short --branch";
        else if (action === "diff") {
          command = `git diff${args.staged ? " --staged" : ""}${pathArg ? ` -- ${quote(pathArg)}` : ""}`;
        } else if (action === "log") command = `git log --oneline -n ${limit}`;
        else if (action === "show") command = `git show --stat --oneline -n ${limit}`;
        else if (action === "branch" || action === "branches") command = "git branch -a";
        else if (action === "add") command = pathArg ? `git add -- ${quote(pathArg)}` : "git add -A";
        else if (action === "commit") {
          const message = String(args.message || "").trim();
          if (!message) {
            return { ok: false, summary: "no message", content: 'Pass {"action":"commit","message":"…"}.' };
          }
          command = `${args.all === false ? "" : "git add -A && "}git commit -m ${quote(message)}`;
          confirmText = `Commit with message "${message.slice(0, 60)}"?`;
        } else if (action === "pull") {
          command = `git pull --ff-only${args.remote ? ` ${quote(args.remote)}` : ""}${branchArg ? ` ${quote(branchArg)}` : ""}`;
          confirmText = "Pull from the remote (fast-forward only)?";
        } else if (action === "push") {
          command = `git push${args.remote ? ` ${quote(args.remote)}` : ""}${branchArg ? ` ${quote(branchArg)}` : ""}`;
          confirmText = "Push to the remote?";
        } else if (action === "checkout") {
          const branchName = String(args.name ?? args.branch ?? "").trim();
          if (!branchName) return { ok: false, summary: "no branch", content: "Pass a branch name." };
          command = `git checkout ${args.create || args.new ? "-b " : ""}${quote(branchName)}`;
        } else if (action === "init") command = "git init -b main";
        else if (action === "remote") {
          const url = String(args.url || "").trim();
          if (!url) return { ok: false, summary: "no url", content: "Pass a repository URL." };
          command = `(git remote get-url origin >/dev/null 2>&1 && git remote set-url origin ${quote(url)} || git remote add origin ${quote(url)})`;
        } else {
          return {
            ok: false,
            summary: "unknown git action",
            content: "Use status, diff, log, show, branch, branches, add, commit, pull, push, checkout, init or remote.",
          };
        }
        if (confirmText) {
          console.log(`\n  ${paint("git", C.text)} ${paint(command, C.soft)}`);
          const allowed = await confirm(ctx, confirmText);
          if (!allowed) {
            console.log(`  ${paint("declined", C.faint)}`);
            return { ok: false, summary: "declined", content: "The user declined this git action. Do not retry it." };
          }
        } else {
          console.log(`  ${paint("· git", C.faint)} ${action}`);
        }
        const result = await runShell(command, ctx, 120_000);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
        let content = `command: ${command}\nexit: ${result.code}\n${output.slice(-16_000) || "(no output)"}`;
        if (result.code !== 0 && /authentication|permission denied|could not read username/i.test(output)) {
          content += "\nHint: sign in with `gh auth login` and run `gh auth setup-git` once, or use an SSH remote.";
        }
        return {
          ok: result.code === 0,
          summary: result.code === 0 ? `git ${action}` : `git ${action} failed · exit ${result.code}`,
          content,
        };
      }

      case "web": {
        const url = String(args.url || "").trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error("web needs a complete http(s) URL, for example https://example.com/docs");
        }
        const response = await fetch(url, {
          redirect: "follow",
          signal: AbortSignal.timeout(20_000),
          headers: { "user-agent": `LantasCLI/${VERSION} (+local)` },
        });
        if (!response.ok) throw new Error(`${url} answered ${response.status} ${response.statusText}`);
        const html = await response.text();
        const text = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/&lt;/gi, "<")
          .replace(/&gt;/gi, ">")
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/[ \t]+/g, " ")
          .replace(/\n\s*\n\s*\n+/g, "\n\n")
          .trim();
        return {
          ok: true,
          summary: `Read ${url}`,
          content: text.slice(0, 22_000) || "(the page has no readable text)",
        };
      }

      case "bash": {
        const command = String(args.command || "").trim();
        if (!command) throw new Error("bash needs a command.");
        console.log(`\n  ${paint("$", C.faint)} ${paint(command, C.soft)}`);
        const allowed = await confirm(ctx, "Run this command?");
        if (!allowed) {
          console.log(`  ${paint("declined", C.faint)}`);
          return { ok: false, summary: "declined", content: "The user declined this command. Do not retry it." };
        }
        const result = await runShell(
          command,
          ctx,
          ctx.harnessId === "swe-agent" ? 30_000 : 120_000,
        );
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
        if (output) {
          const lines = output.split("\n");
          const tail = lines.slice(-24);
          for (const line of tail) console.log(`  ${paint(sanitize(line).slice(0, 220), C.faint)}`);
          if (lines.length > tail.length) console.log(`  ${paint(`… ${lines.length - tail.length} more lines`, C.faint)}`);
        }
        console.log(
          `  ${result.code === 0 ? paint(`✓ exit 0`, C.green) : paint(`✗ exit ${result.code}`, C.red)}`,
        );
        return {
          ok: result.code === 0,
          summary: `exit ${result.code}`,
          content: `command: ${command}\nexit: ${result.code}\n${output.slice(-20000) || "(no output)"}`,
        };
      }

      case "mcp": {
        const servers = ctx.mcp?.servers || [];
        const action = String(args.action || "servers").trim().toLowerCase();
        if (action === "servers") {
          console.log(`  ${paint("· mcp servers", C.faint)}`);
          const lines = servers.map((server) =>
            server.transport === "http"
              ? `${server.name} (http) ${server.url}`
              : `${server.name} (stdio) ${server.command} ${(server.args || []).join(" ")}`.trim(),
          );
          lines.push(...(ctx.mcp?.warnings || []).map((warning) => `warning: ${warning}`));
          return {
            ok: true,
            summary: `${servers.length} MCP servers`,
            content: lines.length
              ? lines.join("\n")
              : "No MCP servers configured. Add mcp.json to .agents/ or ~/.agents/.",
          };
        }
        const server = servers.find((entry) => entry.name === String(args.server || "").trim());
        if (!server) {
          return {
            ok: false,
            summary: "unknown MCP server",
            content: `No MCP server named "${String(args.server || "")}". Configured: ${
              servers.map((entry) => entry.name).join(", ") || "none"
            }.`,
          };
        }
        if (action === "tools") {
          console.log(`  ${paint(`· mcp tools ${server.name}`, C.faint)}`);
          const client = await mcpSession(server);
          const result = await client.request("tools/list", {});
          const tools = result?.tools || [];
          return {
            ok: true,
            summary: `${server.name}: ${tools.length} tools`,
            content:
              tools
                .map(
                  (tool) =>
                    `- ${tool.name}: ${tool.description || ""}\n  schema: ${JSON.stringify(tool.inputSchema || {}).slice(0, 1000)}`,
                )
                .join("\n") || "This server lists no tools.",
          };
        }
        if (action === "call") {
          const tool = String(args.tool || "").trim();
          if (!tool) {
            return {
              ok: false,
              summary: "tool required",
              content: `Say which tool to call on ${server.name}. Read its list first with {\"action\":\"tools\",\"server\":\"${server.name}\"}.`,
            };
          }
          console.log(`  ${paint(`· mcp call ${server.name}/${tool}`, C.faint)}`);
          const client = await mcpSession(server);
          const result = await client.request("tools/call", {
            name: tool,
            arguments: args.arguments && typeof args.arguments === "object" ? args.arguments : {},
          });
          const mapped = mcpResultText(result);
          return {
            ok: mapped.ok,
            summary: `${server.name}: ${tool}`,
            content: mapped.text,
          };
        }
        return {
          ok: false,
          summary: "unknown mcp action",
          content: "Actions are servers, tools and call.",
        };
      }

      default:
        return {
          ok: false,
          summary: "unknown tool",
          content: `There is no tool named ${name}. Use read, glob, grep, write, edit, bash or mcp.`,
        };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`  ${paint(`✗ ${message}`, C.red)}`);
    return { ok: false, summary: message, content: `Tool failed: ${message}` };
  }
}

function runShell(command, ctx, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", command], {
      cwd: ctx.cwd,
      env: { ...process.env, LANTAS_CLI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let done = false;
    let timedOut = false;
    let aborted = false;
    const timer = setTimeout(() => {
      if (!done) {
        timedOut = true;
        child.kill("SIGTERM");
      }
    }, timeoutMs);
    const onAbort = () => {
      if (!done) {
        aborted = true;
        child.kill("SIGTERM");
      }
    };
    ctx.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 1_000_000) stdout = stdout.slice(-1_000_000);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 1_000_000) stderr = stderr.slice(-1_000_000);
    });
    child.on("error", (error) => {
      done = true;
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onAbort);
      resolve({ code: 1, stdout, stderr: `${stderr}\n${error.message}`.trim() });
    });
    child.on("close", (code) => {
      done = true;
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onAbort);
      if (timedOut) stderr = `${stderr}\nCommand timed out after ${Math.round(timeoutMs / 1000)} seconds.`.trim();
      if (aborted) stderr = `${stderr}\nCommand stopped.`.trim();
      resolve({ code: aborted ? 130 : timedOut ? 124 : (code ?? 0), stdout, stderr });
    });
  });
}

/* -------------------------------------------------------------- agent loop */

const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";

function trailingPrefix(text, token) {
  const max = Math.min(token.length - 1, text.length);
  for (let size = max; size > 0; size -= 1) {
    if (text.endsWith(token.slice(0, size))) return size;
  }
  return 0;
}

function trailingFencePrefix(text) {
  const block = text.lastIndexOf("```");
  if (block !== -1) {
    const tail = text.slice(block);
    if (/^```[a-z]{0,10}$/i.test(tail)) return tail.length;
  }
  const ticks = /`{1,2}$/.exec(text);
  if (ticks) {
    const before = text[text.length - ticks[0].length - 1];
    if (before !== "`") return ticks[0].length;
  }
  return 0;
}

class ToolStream {
  constructor(emit, { fence = false } = {}) {
    this.emit = emit;
    this.fence = fence;
    this.buffer = "";
  }

  push(chunk) {
    this.buffer += chunk;
    this.drain();
  }

  end() {
    this.drain(true);
    const openFence = this.fence && /```(?:bash|sh|shell|zsh)\b/i.test(this.buffer);
    if (this.buffer && !this.buffer.includes(OPEN) && !openFence) this.emit(this.buffer);
    this.buffer = "";
  }

  drain(final = false) {
    while (true) {
      const toolStart = this.buffer.indexOf(OPEN);
      const fenceMatch = this.fence
        ? /```(?:bash|sh|shell|zsh)[^\n]*\n?/i.exec(this.buffer)
        : null;
      const fenceStart = fenceMatch ? fenceMatch.index : -1;
      let start = -1;
      let kind = "";
      if (toolStart !== -1 && (fenceStart === -1 || toolStart <= fenceStart)) {
        start = toolStart;
        kind = "tool";
      } else if (fenceStart !== -1) {
        start = fenceStart;
        kind = "fence";
      }
      if (start === -1) {
        if (final) return;
        let keep = trailingPrefix(this.buffer, OPEN);
        if (this.fence) keep = Math.max(keep, trailingFencePrefix(this.buffer));
        const cut = this.buffer.length - keep;
        if (cut > 0) {
          this.emit(this.buffer.slice(0, cut));
          this.buffer = this.buffer.slice(cut);
        }
        return;
      }
      if (start > 0) {
        this.emit(this.buffer.slice(0, start));
        this.buffer = this.buffer.slice(start);
        continue;
      }
      if (kind === "tool") {
        const end = this.buffer.indexOf(CLOSE);
        if (end === -1) return;
        this.buffer = this.buffer.slice(end + CLOSE.length);
        continue;
      }
      const opener = fenceMatch[0].length;
      const end = this.buffer.indexOf("```", opener);
      if (end === -1) return;
      this.buffer = this.buffer.slice(end + 3);
    }
  }
}

function parseFenceCommands(raw) {
  const pattern = /```(?:bash|sh|shell|zsh)(?:\n|[ \t]+)([\s\S]*?)```/gi;
  const calls = [];
  let match;
  while ((match = pattern.exec(raw))) {
    const command = match[1].trim();
    if (command) calls.push({ name: "bash", args: { command } });
  }
  return { calls, text: raw.replace(pattern, "").trim() };
}

function parseToolCalls(raw, harnessId = "") {
  if (HARNESSES[harnessId]?.format === "bash-fence") {
    const fenced = parseFenceCommands(raw);
    if (fenced.calls.length || /```(?:bash|sh|shell|zsh)\b/i.test(raw)) return fenced;
  }
  const pattern = /<(tool_call|tool|function_call)>\s*([\s\S]*?)\s*<\/\1>/gi;
  const calls = [];
  let match;
  while ((match = pattern.exec(raw))) {
    const body = match[2].trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    try {
      const parsed = JSON.parse(body);
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of entries) {
        const name = String(entry?.name ?? entry?.tool ?? entry?.function?.name ?? "");
        let args = entry?.args ?? entry?.arguments ?? entry?.parameters ?? entry?.function?.arguments ?? {};
        if (typeof args === "string") {
          try {
            args = JSON.parse(args);
          } catch {
            args = {};
          }
        }
        if (name) calls.push({ name, args });
      }
    } catch {
      /* malformed: the model gets told below */
    }
  }
  return { calls, text: raw.replace(pattern, "").trim() };
}

async function fileMap(cwd) {
  const files = await walk(cwd, 4000);
  return files.slice(0, 180).join("\n") + (files.length > 180 ? `\n… ${files.length - 180} more` : "");
}

async function projectRules(cwd) {
  for (const name of ["AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md"]) {
    try {
      const text = await readFile(path.join(cwd, name), "utf8");
      return `\n<project_rules file="${name}">\n${text.slice(0, 8000)}\n</project_rules>`;
    } catch {
      /* none */
    }
  }
  return "";
}

async function systemPrompt(cwd, mode, harness = "native", mcp = null) {
  const rules = await projectRules(cwd);
  const harnessId = resolveHarness(harness) || "native";
  const profile = HARNESSES[harnessId];
  const mcpServers = mcp?.servers || [];
  const toolLines =
    profile.format === "bash-fence"
      ? [
          "Tool call format: write one fenced bash block for each command, exactly:",
          "```bash",
          "ls src",
          "```",
          "No <tool_call> tags. All reading, searching and editing goes through bash commands (cat, sed, rg, find, python or a heredoc).",
          "One command block at a time. Read the observation before the next command.",
        ]
      : [
          "Tool call format, exactly:",
          '<tool_call>{"name":"read","args":{"path":"src/App.tsx","offset":0,"limit":300}}</tool_call>',
          "",
          "Tools:",
          '  read {"path"?: string, "paths"?: (string|{path,offset?,limit?})[], "offset"?: number, "limit"?: number} — numbered lines; read several files in one call with paths',
          '  list {"path"?: string} — list a folder (folders end with /)',
          '  glob {"pattern": string} — find paths, e.g. "src/**/*.ts"',
          '  grep {"pattern": string, "path"?: string, "limit"?: number} — search contents',
          '  write {"path": string, "content": string} — create or replace a complete file',
          '  edit {"path": string, "oldString"?: string, "newString"?: string, "replaceAll"?: boolean, "replacements"?: [{oldString,newString,replaceAll?}]} — exact replacements; several apply in order',
          '  apply_patch {"input"?: string, "operation"?: {type,path,diff}, "operations"?: [...]} — Codex-style patch: *** Add File, *** Update File with @@ hunks, *** Delete File',
          '  git {"action": string, "message"?: string, "path"?: string, "name"?: string, "url"?: string, "create"?: boolean, "staged"?: boolean} — status, diff, log, show, branch, branches, add, commit, pull, push, checkout, init, remote. Read actions run without approval; commit, push and pull ask first.',
          '  bash {"command": string} — run one shell command in the folder',
          '  web {"url": string} — read a public http(s) page as text',
          ...(mcpServers.length
            ? [
                '  mcp {"action": "servers"|"tools"|"call", "server"?: string, "tool"?: string, "arguments"?: object} — MCP servers from .agents/mcp.json or ~/.agents/mcp.json. servers lists them, tools lists one server\'s tools and schemas, call runs one. Read the tool list before you call.',
              ]
            : []),
        ];
  return [
    "You are Lantas, a coding agent running in the user's terminal.",
    `Working folder: ${cwd}`,
    `Platform: ${os.platform()} ${os.release()}`,
    `Date: ${new Date().toISOString().slice(0, 10)}`,
    mode === "plan"
      ? "Mode: PLAN. Read and explain only. Never write, edit or run a command that changes anything."
      : "Mode: BUILD. You may change files and run commands, but each one needs the user's approval.",
    "",
    "Use tools to look at the real repository. Never invent file contents or command output.",
    "Work in batches: put every independent tool call that does not need another result in the same reply, as separate <tool_call> blocks. Read several files with read paths, make all known edits with edit replacements or apply_patch, then run one check command that echoes each exit status. Fewer round trips is faster; never do less of the task.",
    "Do all of what the user asked and nothing more. A question gets an answer, not a change. A small request gets a direct fix. If a request is broad, choose the smallest version that meets the goal, build it, and say what you chose.",
    "Follow the project's conventions. Use a library only if the project already uses it. Edit existing files before you create new ones. Stay in the project folder.",
    "Read a file before editing it. Copy oldString exactly, including indentation. Prefer edit, apply_patch and write; use apply_patch for multi-hunk or multi-file changes.",
    "Check the result against the request: paths, names and formats. Keep verification minimal: run the smallest relevant compile, typecheck or build check, not broad suites unless asked.",
    "When the task is done, answer directly with no tool call. Start the final message with what you changed, not a verdict. Say what you checked, what failed, and what you could not check.",
    "For GitHub: commit and push with the git tool only when the user asks to commit or push, or when they ask you to save to GitHub. Never force push or reset. If push fails on authentication, suggest gh auth login and gh auth setup-git once.",
    `Harness: ${profile.name}${harnessId === "native" ? "" : ` — ${profile.note}`}.`,
    ...profile.rules.map((rule) => `- ${rule}`),
    ...(profile.guidance ? [`- ${profile.guidance}`] : []),
    ...(profile.setup
      ? ["- The environment setup exchange above gives the date, OS, working folder and a folder listing."]
      : []),
    "",
    ...toolLines,
    "",
    "Answers: plain text, short paragraphs, no headings. Use a fenced code block only when code is the answer.",
    "If a tool fails, say what happened and try one different approach; do not loop.",
    "",
    "<files>",
    await fileMap(cwd),
    "</files>",
    mcpServers.length || mcp?.warnings?.length
      ? `<mcp_servers>\n${[
          ...mcpServers.map(
            (server) =>
              `${server.name} (${server.transport})${server.transport === "http" ? ` ${server.url}` : ` ${server.command}`}`,
          ),
          ...(mcp?.warnings || []).map((warning) => `warning: ${warning}`),
        ].join("\n")}\n</mcp_servers>`
      : "",
    rules,
  ].join("\n");
}

async function runAgent(question, ctx) {
  const harnessId = harnessFor(ctx);
  ctx.harnessId = harnessId;
  const profile = HARNESSES[harnessId];
  const fence = profile.format === "bash-fence";
  const system = await systemPrompt(ctx.cwd, ctx.mode, harnessId, ctx.mcp);
  let messages = [...ctx.history, { role: "user", content: question }];
  if (profile.setup) {
    let listing = "";
    try {
      listing = await fileMap(ctx.cwd);
    } catch {
      listing = "(folder listing unavailable)";
    }
    // Qwen Code starts with a synthetic environment exchange containing the
    // date, OS, current directory and a small folder listing.
    messages = [
      {
        role: "user",
        content: [
          "Environment setup for this session:",
          `Date: ${new Date().toISOString().slice(0, 10)}`,
          `OS: ${os.platform()} ${os.release()}`,
          `Working folder: ${ctx.cwd}`,
          "Files:",
          listing,
        ].join("\n"),
      },
      {
        role: "assistant",
        content: "Environment noted. I will use this context for the task.",
      },
      ...messages,
    ];
  }
  const repeated = new Set();

  for (let step = 0; step < 10; step += 1) {
    if (ctx.signal?.aborted) throw new DOMException("aborted", "AbortError");
    let raw = "";
    let printed = false;
    const spin = spinner(step === 0 ? "Thinking" : "Working");
    const streamer = new ToolStream(
      (chunk) => {
        if (!printed) {
          spin.stop();
          printed = true;
        }
        process.stdout.write(sanitize(chunk));
      },
      { fence },
    );

    try {
      await streamChat({
        config: ctx.config,
        provider: ctx.config.provider,
        model: ctx.config.model,
        system,
        messages,
        signal: ctx.signal,
        onDelta: (chunk) => {
          raw += chunk;
          streamer.push(chunk);
        },
      });
    } finally {
      // A rejected key or an unreachable provider throws out of streamChat. The
      // spinner's interval used to survive that: "Thinking" kept turning under
      // the error and the interval kept the process alive after /exit.
      spin.stop();
    }
    streamer.end();

    const parsed = parseToolCalls(raw, harnessId);
    if (fence && !parsed.calls.length && /```(?:bash|sh|shell|zsh)\b/i.test(raw)) {
      if (!printed) process.stdout.write("\n");
      messages.push({ role: "assistant", content: raw.slice(0, 16_000) });
      messages.push({
        role: "user",
        content:
          "That bash block is not closed. Send one complete fenced bash block, ending with ``` on its own line, or answer with no code block if the task is done.",
      });
      continue;
    }
    if (!parsed.calls.length && raw.includes(OPEN)) {
      if (!printed) process.stdout.write("\n");
      messages.push({ role: "assistant", content: raw.slice(0, 16_000) });
      messages.push({
        role: "user",
        content:
          'That tool call did not parse. Send exactly one complete block, with valid JSON: <tool_call>{"name":"read","args":{"path":"src/App.tsx"}}</tool_call>. Do not wrap it in a code fence.',
      });
      continue;
    }
    if (!parsed.calls.length) {
      const answer = parsed.text || raw.trim();
      if (!printed && answer) {
        process.stdout.write(sanitize(answer));
        printed = true;
      }
      if (printed) process.stdout.write("\n");
      ctx.history.push({ role: "user", content: question });
      if (answer) ctx.history.push({ role: "assistant", content: answer });
      ctx.history = ctx.history.slice(-16);
      return;
    }

    if (!printed) process.stdout.write("\n");
    messages.push({ role: "assistant", content: raw.slice(0, 16_000) });

    const results = [];
    const observations = [];
    for (const call of parsed.calls) {
      const signature = `${call.name}:${JSON.stringify(call.args)}`;
      if (repeated.has(signature)) {
        results.push(
          `<tool_result name="${call.name}" ok="false">\nThis exact call already ran in this turn. Use its earlier result or answer.\n</tool_result>`,
        );
        observations.push("This exact command already ran in this turn. Use its earlier observation or answer.");
        continue;
      }
      repeated.add(signature);
      const outcome = await executeTool(call, ctx);
      results.push(
        `<tool_result name="${call.name}" ok="${outcome.ok}">\n${outcome.content.slice(0, 24_000)}\n</tool_result>`,
      );
      observations.push(outcome.content.slice(0, 24_000));
    }

    if (fence) {
      messages.push({
        role: "user",
        content: `Observation:\n\n${observations.join("\n\n")}\n\nWhat is the next step? Send one fenced bash block for a command, or answer with no code block if the task is done.`,
      });
    } else {
      messages.push({
        role: "user",
        content: `Tool results:\n\n${results.join("\n\n")}\n\nContinue the task. If it is finished, answer with no tool call.`,
      });
    }
  }

  console.log(`\n  ${paint("Stopped after 10 tool rounds. Ask a narrower next step.", C.yellow)}`);
  ctx.history.push({ role: "user", content: question });
  ctx.history = ctx.history.slice(-16);
}

/** The two models a /compare asks, and why: the current one plus the next
 * connected one, unless the user chose a second with /compare-model. */
function compareTargets(config) {
  const modelsFor = (id) =>
    Array.from(
      new Set([
        ...(config.providers?.[id]?.models || []),
        ...(PROVIDERS[id]?.models || []),
      ]),
    );
  const left = { provider: config.provider, model: config.model };
  const connected = Object.keys(PROVIDERS).filter((id) => isConfigured(config, id));
  let right = null;

  const wanted = String(config.compareModel || "").trim();
  if (wanted) {
    if (modelsFor(left.provider).includes(wanted)) {
      right = { provider: left.provider, model: wanted };
    } else {
      const owner = connected.find((id) => modelsFor(id).includes(wanted));
      if (owner) right = { provider: owner, model: wanted };
    }
  }

  if (!right) {
    outer: for (const id of connected) {
      for (const model of modelsFor(id)) {
        if (id === left.provider && model === left.model) continue;
        right = { provider: id, model };
        break outer;
      }
    }
  }

  if (!right || (right.provider === left.provider && right.model === left.model)) {
    const alternate = modelsFor(left.provider).find((model) => model !== left.model);
    if (alternate) right = { provider: left.provider, model: alternate };
  }

  return [left, right];
}

function indentBlock(text) {
  return text
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

/**
 * Ask two models the same question at once and print both answers with their
 * time and rough token cost. This is the terminal version of the app's
 * Compare pane: same question, two very different answers, one place to see
 * which one actually did the work.
 */
async function compareModels(question, ctx) {
  const targets = compareTargets(ctx.config).filter(Boolean);
  if (targets.length < 2) {
    console.log(`  ${paint("Only one model is available to compare. Connect another provider, or /compare-model <name>.", C.yellow)}`);
    return;
  }

  const system = await systemPrompt(ctx.cwd, ctx.mode, harnessFor(ctx));
  const ask = async (target) => {
    const started = Date.now();
    let text = "";
    try {
      await streamChat({
        config: ctx.config,
        provider: target.provider,
        model: target.model,
        system,
        messages: [{ role: "user", content: question }],
        signal: ctx.signal,
        onDelta: (chunk) => {
          text += chunk;
        },
      });
      return { ...target, text: text.trim(), ms: Date.now() - started, error: "" };
    } catch (error) {
      return {
        ...target,
        text: "",
        ms: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  console.log(`\n  ${paint("Both models", C.text)} ${paint(`· ${question}`, C.faint)}`);
  const spin = spinner("Asking both models");
  const results = await Promise.all(targets.map(ask));
  spin.stop();

  const width = Math.max(28, Math.min(56, COLUMNS - 4));
  for (const result of results) {
    const tokens = Math.max(1, Math.round(result.text.length / 4));
    console.log(
      `\n  ${paint(prettyModel(result.model), C.text)} ${paint(
        `· ${result.provider} · ${(result.ms / 1000).toFixed(1)}s · ~${tokens} tok`,
        C.faint,
      )}`,
    );
    console.log(`  ${paint("─".repeat(width), C.faint)}`);
    console.log(result.error ? `  ${paint(result.error, C.red)}` : indentBlock(result.text));
  }

  const finished = results.filter((result) => !result.error);
  if (finished.length === 2) {
    const [fast, slow] = [...finished].sort((a, b) => a.ms - b.ms);
    const diff = ((slow.ms - fast.ms) / 1000).toFixed(1);
    console.log(
      `\n  ${paint(
        fast.ms === slow.ms
          ? "Finished together"
          : `${prettyModel(fast.model)} was ${diff}s faster`,
        C.green,
      )}`,
    );
  }
  console.log();
}

/* --------------------------------------------------------------- commands */

async function setup(config) {
  printBrand({ compact: true });
  console.log(`  ${paint("Connect a provider", C.text)}`);
  console.log(`  ${paint("Keys are stored once in ~/.lantas/config.json (mode 0600).", C.faint)}`);
  console.log();
  const ids = Object.keys(PROVIDERS);
  ids.forEach((id, index) => {
    const meta = PROVIDERS[id];
    const ready = isConfigured(config, id);
    console.log(
      `  ${paint(String(index + 1).padStart(2, " "), C.faint)}  ${paint(meta.name, ready ? C.text : C.soft)}  ${paint(meta.note, C.faint)}`,
    );
  });
  console.log();
  const choice = (await promptLine(`  ${paint("Provider", C.soft)} ${paint("[1-" + ids.length + "]", C.faint)} `)) || "";
  const selected = ids[Number(choice) - 1] || (PROVIDERS[choice.trim()] ? choice.trim() : null);
  if (!selected) {
    console.log(`  ${paint("That is not one of the listed providers.", C.red)}`);
    return false;
  }
  const meta = PROVIDERS[selected];
  const entry = { ...(config.providers?.[selected] || {}) };

  if (meta.needsKey) {
    const existing = entry.apiKey || apiKey(config, selected);
    if (existing) {
      const keep = (await promptLine(`  ${paint(`A ${meta.name} key is already saved. Keep it? [Y/n] `, C.soft)}`)) || "y";
      if (!/^n/i.test(keep)) entry.apiKey = existing;
    }
    if (!entry.apiKey) {
      entry.apiKey = (await readSecret(`  ${paint(`${meta.name} API key`, C.soft)} ${paint("(hidden)", C.faint)} `)).trim();
      if (!entry.apiKey) {
        console.log(`  ${paint("No key saved. Nothing was changed.", C.faint)}`);
        return false;
      }
    }
  }

  if (meta.kind === "openai" && (selected === "custom" || selected === "lmstudio")) {
    const base = (await promptLine(`  ${paint("Base URL", C.soft)} ${paint(`[${entry.baseUrl || meta.baseUrl}]`, C.faint)} `)) || "";
    if (base.trim()) entry.baseUrl = base.trim();
  }
  if (selected === "custom" && !entry.baseUrl) {
    // A custom endpoint with no URL cannot be reached; saving it would look
    // connected and fail on the first message.
    console.log(`  ${paint("A custom endpoint needs a base URL. Nothing was changed.", C.yellow)}`);
    return false;
  }

  config.providers = { ...(config.providers || {}), [selected]: entry };
  config.provider = selected;

  const models = meta.models.length ? meta.models : [];
  console.log();
  if (models.length) {
    console.log(`  ${paint("Model", C.text)}`);
    models.forEach((model, index) => {
      console.log(`  ${paint(String(index + 1).padStart(2, " "), C.faint)}  ${paint(prettyModel(model), C.soft)}  ${paint(model, C.faint)}`);
    });
    const pick = (await promptLine(`  ${paint("Choose", C.soft)} ${paint("[1]", C.faint)} `)) || "1";
    config.model = models[Number(pick) - 1] || models[0];
  } else {
    const custom = (await promptLine(`  ${paint("Model name", C.soft)} `)) || "";
    config.model = custom.trim() || "local-model";
  }

  await saveConfig(config);
  console.log();
  console.log(`  ${paint(`✓ ${PROVIDERS[config.provider].name} · ${prettyModel(config.model)}`, C.green)}`);
  console.log(`  ${paint("Start with", C.faint)} ${paint("lantas", C.text)}`);
  console.log();
  return true;
}

async function listModels(config) {
  console.log();
  for (const [id, meta] of Object.entries(PROVIDERS)) {
    const ready = isConfigured(config, id);
    const current = config.provider === id;
    console.log(
      `  ${paint(ready ? "●" : "○", ready ? C.green : C.faint)} ${paint(meta.name, current ? C.text : C.soft)}${current ? paint("  current", C.green) : ""}`,
    );
    const models = Array.from(new Set([...(config.providers?.[id]?.models || []), ...meta.models]));
    if (models.length) {
      console.log(`    ${paint(models.map(prettyModel).join(" · "), C.faint)}`);
    } else {
      console.log(`    ${paint(meta.note, C.faint)}`);
    }
  }
  console.log();
  console.log(`  ${paint("Change with", C.faint)} ${paint("/model <name>", C.soft)}${paint(" in a session, or", C.faint)} ${paint("lantas setup", C.soft)}`);
  console.log();
}

function help() {
  printBrand({ compact: true });
  console.log(`  ${paint("Usage", C.text)}`);
  console.log(`    lantas                      start a session in this folder`);
  console.log(`    lantas --here               stay in this terminal (default opens a new one)`);
  console.log(`    lantas "fix the failed test"  one task, then exit`);
  console.log(`    lantas compare "question"    ask two models, side by side`);
  console.log(`    lantas setup                connect a provider`);
  console.log(`    lantas models               list providers and models`);
  console.log();
  console.log(`  ${paint("Flags", C.text)}`);
  console.log(`    ${paint("--plan", C.soft)}              read-only; no writes or commands`);
  console.log(`    ${paint("--build", C.soft)}             allow changes (asks first)`);
  console.log(`    ${paint("--yes", C.soft)}               approve file writes and commands without asking`);
  console.log(`    ${paint("--model <name>", C.soft)}      use a model for this run`);
  console.log(`    ${paint("--provider <id>", C.soft)}     use a provider for this run`);
      console.log(`    ${paint("--harness <id>", C.soft)}      prompt profile: auto, ${HARNESS_IDS.join(", ")}`);
  console.log(`    ${paint("--cwd <folder>", C.soft)}      work in another folder`);
  console.log(`    ${paint("--continue[=<id>]", C.soft)}   resume this folder's last session, or an id`);
  console.log(`    ${paint("--trust-agents", C.soft)}      trust this project's .agents/mcp.json and rules`);
  console.log(`    ${paint("--base-url <url>", C.soft)}    send requests to another endpoint`);
  console.log(`    ${paint("--light / --dark", C.soft)}    override the terminal palette`);
  console.log(`    ${paint("--version", C.soft)}           print the version`);
  console.log();
  console.log(`  ${paint("In a session", C.text)}`);
  console.log(`    ${paint("/model [name]", C.soft)}  ${paint("switch model", C.faint)}`);
  console.log(`    ${paint("/provider <id>", C.soft)} ${paint("switch provider", C.faint)}`);
  console.log(`    ${paint("/plan, /build", C.soft)}  ${paint("change what the agent may do", C.faint)}`);
  console.log(`    ${paint("/auto", C.soft)}          ${paint("toggle approval prompts", C.faint)}`);
  console.log(`    ${paint("/compare <question>", C.soft)}  ${paint("ask two models, side by side", C.faint)}`);
  console.log(`    ${paint("/compare-model <name>", C.soft)} ${paint("pick the second model", C.faint)}`);
  console.log(`    ${paint("/harness [id]", C.soft)}   ${paint("switch the prompt profile", C.faint)}`);
  console.log(`    ${paint("/web <url>", C.soft)}      ${paint("read a page as text", C.faint)}`);
  console.log(`    ${paint("/clear, /help, /exit", C.soft)}`);
  console.log();
}

/* -------------------------------------------------------------------- main */

function parseArgs(argv) {
  const options = { cwd: process.cwd(), mode: null, yes: false, light: null, trustAgents: false };
  const rest = [];
  let index = 0;
  // A flag that takes a value must get one; without this, `--cwd` with nothing
  // after it reached path.resolve as undefined and printed an internal error.
  const valueFor = (name) => {
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      console.error(`Option ${name} needs a value. Try lantas --help.`);
      process.exit(2);
    }
    index += 1;
    return value;
  };
  for (index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--plan") options.mode = "plan";
    else if (arg === "--build") options.mode = "build";
    else if (arg === "--here") options.here = true;
    else if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--light") options.light = true;
    else if (arg === "--dark") options.light = false;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version" || arg === "-v") options.version = true;
    else if (arg === "--model") options.model = valueFor(arg);
    else if (arg === "--model2") options.model2 = valueFor(arg);
    else if (arg === "--provider") options.provider = valueFor(arg);
    else if (arg === "--harness") options.harness = valueFor(arg);
    else if (arg === "--cwd") options.cwd = valueFor(arg);
    else if (arg === "--trust-agents") options.trustAgents = true;
    else if (arg === "--continue" || arg === "-c") options.resume = true;
    else if (arg.startsWith("--continue=")) {
      options.resume = true;
      options.resumeId = arg.slice("--continue=".length).trim();
    } else if (arg === "--session") {
      options.resume = true;
      options.resumeId = valueFor(arg);
    } else if (arg === "--base-url") options.baseUrl = valueFor(arg);
    else if (arg.startsWith("--")) {
      console.error(`Unknown option ${arg}. Try lantas --help.`);
      process.exit(2);
    } else rest.push(arg);
  }
  options.rest = rest;
  return options;
}

async function changeModel(config, argument) {
  const meta = PROVIDERS[config.provider];
  const available = Array.from(new Set([...(config.providers?.[config.provider]?.models || []), ...meta.models]));
  const clean = argument.trim();
  if (!clean) {
    console.log(
      `  ${paint("Available", C.faint)}  ${available.map(prettyModel).join(" · ") || "no model list"}`,
    );
    return;
  }
  const index = Number(clean) - 1;
  const chosen = available[index] || clean;
  config.model = chosen;
  await saveConfig(config);
  console.log(`  ${paint(`Model → ${prettyModel(chosen)}`, C.green)}`);
}

async function interactive(config, options) {
  const ctx = {
    cwd: options.cwd,
    config,
    mode: options.mode || config.mode || "build",
    harness: config.harness || "auto",
    autoApprove: options.yes,
    sessionId: options.resumed?.id || `chat-${Date.now().toString(36)}`,
    history: options.resumed ? options.resumed.history.slice(-40) : [],
    mcp: await loadMcpConfig(options.cwd, options.trustAgents),
    signal: null,
  };

  printBrand();
  printHeader(config, ctx.cwd, ctx.mode);
  if (options.resumed) {
    console.log(`  ${paint(`Resumed session · ${ctx.history.length} messages`, C.green)}`);
  }
  for (const warning of ctx.mcp.warnings) {
    console.log(`  ${paint("warning:", C.yellow)} ${paint(warning, C.faint)}`);
  }

  let abortController = null;
  let exiting = false;
  tuiCtx = { ctx, config };
  if (IS_TTY) startTui();
  else startInput();
  interruptHandler = () => {
    if (abortController) {
      abortController.abort();
      abortController = null;
      process.stdout.write(`\n  ${paint("stopped", C.faint)}\n\n`);
      if (pendingLine) {
        const resolve = pendingLine;
        pendingLine = null;
        resolve("");
      }
      return;
    }
    if (exiting) {
      stopTui();
      process.exit(0);
    }
    exiting = true;
    stopTui();
    process.stdout.write(`\n  ${paint("bye", C.faint)}\n`);
    setTimeout(() => process.exit(0), 60);
  };

  while (!closed) {
    const line = await promptLine("");
    if (line === null) break;
    const text = line.trim();
    if (!text) continue;

    if (text.startsWith("/")) {
      const [command, ...rest] = text.slice(1).split(/\s+/);
      const argument = rest.join(" ");
      if (command === "exit" || command === "quit") break;
      if (command === "help") {
        help();
        continue;
      }
      if (command === "clear") {
        ctx.history = [];
        await rememberSession(ctx).catch(() => {});
        console.log(`  ${paint("Thread cleared", C.faint)}`);
        continue;
      }
      if (command === "web") {
        const url = argument.trim();
        if (!/^https?:\/\//i.test(url)) {
          console.log(`  ${paint("Usage: /web https://example.com", C.yellow)}`);
          continue;
        }
        const outcome = await executeTool({ name: "web", args: { url } }, ctx);
        console.log(indentBlock(outcome.content.slice(0, 12_000)));
        continue;
      }
      if (command === "plan" || command === "build") {
        ctx.mode = command;
        config.mode = command;
        await saveConfig(config);
        console.log(`  ${paint(command === "plan" ? "Plan · read-only" : "Build · asks before changes", command === "plan" ? C.yellow : C.green)}`);
        continue;
      }
      if (command === "auto") {
        ctx.autoApprove = !ctx.autoApprove;
        console.log(`  ${paint(ctx.autoApprove ? "Approvals off for this session" : "Approvals on", ctx.autoApprove ? C.yellow : C.faint)}`);
        continue;
      }
      if (command === "harness") {
        const requested = argument.trim();
        if (!requested) {
          console.log(`  ${paint("Harnesses", C.faint)}  auto · ${HARNESS_IDS.join(" · ")}`);
          console.log(`    ${paint("auto".padEnd(18), C.soft)} ${paint(`pick from the provider and model (now ${HARNESSES[autoHarness(config)].name})`, C.faint)}`);
          for (const id of HARNESS_IDS) {
            console.log(`    ${paint(id.padEnd(18), C.soft)} ${paint(HARNESSES[id].note, C.faint)}`);
          }
          const current = isAutoHarness(ctx.harness || config.harness)
            ? `auto (${HARNESSES[harnessFor(ctx)].name})`
            : ctx.harness || config.harness;
          console.log(`  ${paint(`Current: ${current}`, C.faint)}`);
          continue;
        }
        if (requested.toLowerCase() === "auto") {
          ctx.harness = "auto";
          config.harness = "auto";
          await saveConfig(config);
          console.log(`  ${paint(`Harness → Auto (${HARNESSES[autoHarness(config)].name})`, C.green)}  ${paint("follows the provider and model", C.faint)}`);
          continue;
        }
        const resolved = resolveHarness(requested);
        if (!resolved) {
          console.log(`  ${paint(`Unknown harness ${requested}. Use: auto, ${HARNESS_IDS.join(", ")}`, C.yellow)}`);
          continue;
        }
        ctx.harness = resolved;
        config.harness = resolved;
        await saveConfig(config);
        console.log(`  ${paint(`Harness → ${HARNESSES[resolved].name}`, C.green)}  ${paint(HARNESSES[resolved].note, C.faint)}`);
        continue;
      }
      if (command === "model") {
        await changeModel(config, argument);
        continue;
      }
      if (command === "provider") {
        const id = argument.trim();
        if (!PROVIDERS[id]) {
          console.log(`  ${paint("Providers: " + Object.keys(PROVIDERS).join(", "), C.faint)}`);
          continue;
        }
        if (!isConfigured(config, id)) {
          console.log(`  ${paint(`No credential for ${PROVIDERS[id].name}. Run lantas setup.`, C.yellow)}`);
          continue;
        }
        config.provider = id;
        config.model = PROVIDERS[id].models[0] || config.model;
        await saveConfig(config);
        console.log(`  ${paint(`Provider → ${PROVIDERS[id].name} · ${prettyModel(config.model)}`, C.green)}`);
        continue;
      }
      if (command === "setup") {
        await setup(config);
        continue;
      }
      if (command === "compare") {
        const question = argument.trim();
        if (!question) {
          console.log(`  ${paint("Usage: /compare <question>", C.yellow)}  ${paint("asks two models and prints both answers", C.faint)}`);
          continue;
        }
        abortController = new AbortController();
        ctx.signal = abortController.signal;
        try {
          await compareModels(question, ctx);
        } catch (error) {
          console.log(`  ${paint(error instanceof Error ? error.message : String(error), C.red)}`);
        } finally {
          abortController = null;
          ctx.signal = null;
        }
        continue;
      }
      if (command === "compare-model") {
        const clean = argument.trim();
        if (!clean) {
          console.log(`  ${paint(`Second model: ${config.compareModel || "auto (next connected provider)"}`, C.faint)}`);
          continue;
        }
        config.compareModel = clean;
        await saveConfig(config);
        console.log(`  ${paint(`Compare model → ${prettyModel(clean)}`, C.green)}`);
        continue;
      }
      console.log(`  ${paint(`Unknown command /${command}. /help lists them.`, C.yellow)}`);
      continue;
    }

    abortController = new AbortController();
    ctx.signal = abortController.signal;
    try {
      await runAgent(text, ctx);
      await rememberSession(ctx).catch(() => {});
      console.log();
    } catch (error) {
      if (error?.name === "AbortError") {
        console.log(`  ${paint("stopped", C.faint)}\n`);
      } else {
        console.log(`  ${paint(error instanceof Error ? error.message : String(error), C.red)}\n`);
      }
    } finally {
      abortController = null;
      ctx.signal = null;
    }
  }

  stopTui();
  if (rl) rl.close();
  console.log(`  ${paint("bye", C.faint)}\n`);
  // Provider sockets and timers can keep the loop alive for seconds after the
  // last line; leaving on the user's keystroke should be immediate.
  process.exit(0);
}

async function oneShot(config, options, prompt) {
  printBrand({ compact: true });
  printHeader(config, options.cwd, options.mode || config.mode || "build");
  if (options.resumed) {
    console.log(`  ${paint(`Resumed session · ${options.resumed.history.length} messages`, C.green)}`);
  }
  const mcp = await loadMcpConfig(options.cwd, options.trustAgents);
  for (const warning of mcp.warnings) {
    console.log(`  ${paint("warning:", C.yellow)} ${paint(warning, C.faint)}`);
  }
  const ctx = {
    cwd: options.cwd,
    config,
    mode: options.mode || config.mode || "build",
    harness: config.harness || "auto",
    autoApprove: options.yes,
    sessionId: options.resumed?.id || `chat-${Date.now().toString(36)}`,
    history: options.resumed ? options.resumed.history.slice(-40) : [],
    mcp,
    signal: null,
  };
  const controller = new AbortController();
  ctx.signal = controller.signal;
  process.on("SIGINT", () => controller.abort());
  startInput();
  interruptHandler = () => controller.abort();
  try {
    await runAgent(prompt, ctx);
    await rememberSession(ctx).catch(() => {});
    console.log();
  } catch (error) {
    if (error?.name === "AbortError") {
      console.log(`\n  ${paint("stopped", C.faint)}`);
      process.exitCode = 130;
    } else {
      console.log(`  ${paint(error instanceof Error ? error.message : String(error), C.red)}`);
      process.exitCode = 1;
    }
  } finally {
    if (rl) rl.close();
    // A stdio MCP server keeps the process alive until its pipes close.
    closeMcpClients();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.version) {
    console.log(`lantas ${VERSION}`);
    return;
  }
  if (options.help) {
    help();
    return;
  }

  const cwd = path.resolve(options.cwd);
  try {
    const info = await stat(cwd);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch {
    console.error(`Not a folder: ${cwd}`);
    process.exitCode = 2;
    return;
  }
  options.cwd = cwd;
  options.trustAgents = Boolean(options.trustAgents || process.env.LANTAS_TRUST_AGENTS === "1");

  const config = await loadConfig();
  if (options.baseUrl) process.env.LANTAS_BASE_URL = options.baseUrl;
  if (options.provider) {
    if (!PROVIDERS[options.provider]) {
      console.error(`Unknown provider ${options.provider}. Try lantas models.`);
      process.exitCode = 2;
      return;
    }
    config.provider = options.provider;
    config.model = PROVIDERS[options.provider].models[0] || config.model;
  }
  if (options.model) config.model = options.model;
  if (options.model2) config.compareModel = options.model2;
  if (options.harness) {
    if (String(options.harness).trim().toLowerCase() === "auto") {
      config.harness = "auto";
    } else {
      const resolved = resolveHarness(options.harness);
      if (!resolved) {
        console.error(`Unknown harness ${options.harness}. Use one of: auto, ${HARNESS_IDS.join(", ")}.`);
        process.exitCode = 2;
        return;
      }
      config.harness = resolved;
    }
  }

  if (options.resume) {
    const sessions = await loadSessions();
    const wanted = String(options.resumeId || "").trim();
    const entry = wanted
      ? Object.values(sessions).find((item) => item && item.id === wanted)
      : sessions[cwd];
    if (entry && Array.isArray(entry.history)) {
      options.resumed = entry;
    } else if (wanted) {
      console.error(`No session named ${wanted}. Try lantas --continue.`);
      process.exitCode = 2;
      return;
    } else {
      console.log(`  ${paint("No earlier session in this folder; starting fresh.", C.faint)}`);
    }
  }

  const command = options.rest[0];
  if (command === "setup") {
    const saved = await setup(config);
    if (rl) rl.close();
    if (!saved) process.exitCode = 1;
    return;
  }
  if (command === "models") {
    await listModels(config);
    if (rl) rl.close();
    return;
  }

  if (!isConfigured(config, config.provider)) {
    if (IS_TTY && process.stdin.isTTY && !options.rest.length) {
      // First run in a terminal window: ask right here instead of printing a
      // dead end and exiting. The same list holds Ollama and LM Studio, which
      // need no key at all, so this is not a paywall.
      printBrand({ compact: true });
      console.log(`  ${paint("No model connected yet.", C.yellow)} ${paint("One step, then you can code.", C.faint)}`);
      console.log();
      await setup(config);
      const fresh = await loadConfig();
      if (!isConfigured(fresh, fresh.provider)) {
        console.log(`  ${paint("Nothing was connected. Run lantas setup when you are ready.", C.faint)}`);
        process.exitCode = 1;
        return;
      }
      Object.assign(config, fresh);
    } else {
      printBrand({ compact: true });
      const missingUrl = config.provider === "custom";
      console.log(
        `  ${paint(
          missingUrl
            ? "The custom endpoint has no base URL yet."
            : `No ${PROVIDERS[config.provider].name} credential yet.`,
          C.yellow,
        )}`,
      );
      console.log(
        missingUrl
          ? `  ${paint("Run", C.faint)} ${paint("lantas setup", C.text)} ${paint("and enter its URL.", C.faint)}`
          : `  ${paint("Run", C.faint)} ${paint("lantas setup", C.text)} ${paint("to connect a provider.", C.faint)}`,
      );
      console.log(`  ${paint("Local models work too: Ollama or LM Studio need no key.", C.faint)}`);
      console.log();
      process.exitCode = 1;
      return;
    }
  }

  if (options.rest[0] === "compare") {
    const question = options.rest.slice(1).join(" ").trim();
    if (!question) {
      console.error('Usage: lantas compare "your question"');
      process.exitCode = 2;
      return;
    }
    const controller = new AbortController();
    process.on("SIGINT", () => controller.abort());
    await compareModels(question, { cwd, config, signal: controller.signal });
    return;
  }

  const prompt = options.rest.join(" ").trim();
  if (prompt) {
    await oneShot(config, options, prompt);
  } else {
    await interactive(config, options);
  }
}

main().catch((error) => {
  console.error(`lantas: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
