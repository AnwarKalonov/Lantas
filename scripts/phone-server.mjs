#!/usr/bin/env node
/**
 * Lantas phone server.
 *
 * Lets the Lantas Android app use this computer as a server:
 * - pair once with the 6-digit code shown in Lantas → Settings → Phone;
 * - chats, projects, skills, MCP servers and settings sync both ways;
 * - computer actions from the phone (volume, screenshot, open link) run here;
 * - the computer's local models work on the phone through /local/openai/v1;
 * - remote MCP servers run through /mcp;
 * - phone screen control runs through Android's ADB tool on /mobile.
 *
 * The desktop app starts this server from Settings → Phone. To start it by
 * hand:  npm run phone-server
 */

import http from "node:http";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const VERSION = "1.70.0";
const PORT = Number(process.env.LANTAS_PHONE_PORT || 47820);
const MAX_BODY = 30 * 1024 * 1024;
/** Synced Shelf files live here on the computer, next to phone-sync.json. */
const BOARD_MAX_FILE = 3 * 1024 * 1024;
const BOARD_SYNC_BUDGET = 12 * 1024 * 1024;
const SHARED_SETTING_KEYS = [
  "defaultAgent",
  "defaultProvider",
  "defaultModel",
  "permissionMode",
  "musicProvider",
  "favoriteModels",
  "accent",
  "chatSize",
  "reduceMotion",
  "avatar",
  "customAvatars",
  "avatarColors",
  "fileAccess",
  "screenAccess",
  "computerControl",
  "githubToken",
  "githubUser",
  "composioKey",
];

function appDataDir() {
  if (process.env.LANTAS_DATA_DIR) return process.env.LANTAS_DATA_DIR;
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Lantas");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Lantas");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "Lantas");
}

const DATA_DIR = appDataDir();
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const SYNC_FILE = path.join(DATA_DIR, "phone-sync.json");
const SHOTS_DIR = path.join(DATA_DIR, "phone-shots");
const BOARD_SHELF_DIR = path.join(DATA_DIR, "phone-shelf");
// The desktop app's clipboard history and the snapshot its notch reads.
const DESKTOP_CLIPBOARD_FILE = path.join(os.homedir(), ".lantas", "clipboard-history.json");
const DESKTOP_NOTCH_CLIPBOARD_FILE = path.join(os.homedir(), ".lantas", "notch", "clipboard.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

function log(message) {
  console.log(`[${new Date().toLocaleTimeString()}] ${message}`);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

function loadSyncState() {
  const saved = readJson(SYNC_FILE, {}) || {};
  return {
    tokens: Array.isArray(saved.tokens) ? saved.tokens : [],
    tombstones: Array.isArray(saved.tombstones) ? saved.tombstones : [],
    settingsUpdatedAt: typeof saved.settingsUpdatedAt === "number" ? saved.settingsUpdatedAt : 0,
    lastDesktopSettings: typeof saved.lastDesktopSettings === "string" ? saved.lastDesktopSettings : "",
    knownDesktopSessions: Array.isArray(saved.knownDesktopSessions) ? saved.knownDesktopSessions : [],
    lastSyncAt: typeof saved.lastSyncAt === "number" ? saved.lastSyncAt : null,
    pairingCode: typeof saved.pairingCode === "string" ? saved.pairingCode : "",
    phoneMcpServers: Array.isArray(saved.phoneMcpServers) ? saved.phoneMcpServers : [],
    phoneSharedSettings: saved.phoneSharedSettings && typeof saved.phoneSharedSettings === "object" ? saved.phoneSharedSettings : {},
    phoneProviders: saved.phoneProviders && typeof saved.phoneProviders === "object" ? saved.phoneProviders : {},
    desktopBeforePhone: typeof saved.desktopBeforePhone === "string" ? saved.desktopBeforePhone : "",
    board: normalizeBoard(saved.board),
  };
}

/* ------------------------------------------------------ clipboard & shelf */

/** The shared board: phone clipboard clips, the Shelf, and delete tombstones. */
function normalizeBoard(raw) {
  const b = raw && typeof raw === "object" ? raw : {};
  const tombstones = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((item) => item && typeof item.id === "string" && item.id)
      .map((item) => ({ id: String(item.id), at: Number(item.at) || 0 }));
  return {
    clips: (Array.isArray(b.clips) ? b.clips : [])
      .filter((clip) => clip && typeof clip.id === "string" && typeof clip.text === "string" && clip.text.trim())
      .map((clip) => ({
        id: String(clip.id),
        text: String(clip.text).slice(0, 4000),
        at: Number(clip.at) || 0,
        source: "phone",
      })),
    clipDeleted: tombstones(b.clipDeleted),
    shelf: (Array.isArray(b.shelf) ? b.shelf : [])
      .filter((item) => item && typeof item.id === "string" && item.id)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name || "Shared file").slice(0, 160),
        size: Number(item.size) || 0,
        kind: String(item.kind || "file"),
        added: Number(item.added) || 0,
        source: item.source === "desktop" ? "desktop" : "phone",
        mime: String(item.mime || ""),
      })),
    shelfDeleted: tombstones(b.shelfDeleted),
    clearedAt: Number(b.clearedAt) || 0,
  };
}

function mergeTombstones(a, b) {
  const map = new Map();
  for (const item of [...(a || []), ...(b || [])]) {
    if (!item || !item.id) continue;
    const at = Number(item.at) || 0;
    const existing = map.get(item.id);
    if (!existing || at > existing.at) map.set(item.id, { id: item.id, at });
  }
  return [...map.values()].sort((x, y) => y.at - x.at).slice(0, 400);
}

function shelfFilePath(id) {
  return path.join(BOARD_SHELF_DIR, `${String(id).replace(/[^a-zA-Z0-9_-]/g, "_")}.bin`);
}

function writeShelfData(id, base64) {
  try {
    fs.mkdirSync(BOARD_SHELF_DIR, { recursive: true });
    const bytes = Buffer.from(String(base64), "base64");
    if (!bytes.length || bytes.length > BOARD_MAX_FILE) return 0;
    fs.writeFileSync(shelfFilePath(id), bytes);
    return bytes.length;
  } catch {
    return 0;
  }
}

function readShelfData(id) {
  try {
    const file = shelfFilePath(id);
    if (!fs.existsSync(file)) return "";
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0 || stat.size > BOARD_MAX_FILE) return "";
    return fs.readFileSync(file).toString("base64");
  } catch {
    return "";
  }
}

function deleteShelfData(id) {
  try {
    fs.rmSync(shelfFilePath(id), { force: true });
  } catch {
    /* already gone */
  }
}

/** Desktop clipboard history, read from the file the desktop app keeps. */
function readDesktopClips() {
  const raw = readJson(DESKTOP_CLIPBOARD_FILE, []);
  const rows = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const row of rows) {
    if (!row || typeof row.text !== "string" || !row.text.trim()) continue;
    // Clips that came from the phone are stored in the board itself.
    if (String(row.source || "").toLowerCase() === "phone") continue;
    out.push({
      id: String(row.id || `c${Number(row.at) || 0}`),
      text: row.text,
      at: Number(row.at) || 0,
      source: "desktop",
    });
  }
  return out;
}

/** Mirrors the merged clipboard into the desktop history and the notch snapshot. */
function writeDesktopClips(items) {
  try {
    const history = items.map((clip) => ({
      id: clip.id,
      text: clip.text,
      at: clip.at,
      source: clip.source === "phone" ? "phone" : "desktop",
    }));
    for (const file of [DESKTOP_CLIPBOARD_FILE, DESKTOP_NOTCH_CLIPBOARD_FILE]) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const compact = file === DESKTOP_NOTCH_CLIPBOARD_FILE;
        const temp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temp, compact ? JSON.stringify(history) : JSON.stringify(history, null, 2));
        fs.renameSync(temp, file);
      } catch {
        /* the computer may not have the desktop app installed */
      }
    }
  } catch {
    /* never let the board break a sync */
  }
}

/** Merges the phone's clipboard and Shelf with the computer's and answers both lists. */
function mergeBoard(incomingRaw) {
  const board = state.board;
  const incoming = normalizeBoard(incomingRaw);
  board.clearedAt = Math.max(Number(board.clearedAt) || 0, Number(incoming.clearedAt) || 0);
  board.clipDeleted = mergeTombstones(board.clipDeleted, incoming.clipDeleted);
  board.shelfDeleted = mergeTombstones(board.shelfDeleted, incoming.shelfDeleted);
  const clipDead = new Map(board.clipDeleted.map((t) => [t.id, t.at]));
  const shelfDead = new Map(board.shelfDeleted.map((t) => [t.id, t.at]));

  // Phone clipboard clips.
  for (const clip of incoming.clips) {
    if (clipDead.has(clip.id) || clip.at <= board.clearedAt) continue;
    const existing = board.clips.find((item) => item.id === clip.id);
    if (existing) {
      existing.text = clip.text;
      existing.at = Math.max(existing.at || 0, clip.at);
    } else {
      board.clips.push({ id: clip.id, text: clip.text.slice(0, 4000), at: clip.at, source: "phone" });
    }
  }
  board.clips = board.clips
    .filter((clip) => !clipDead.has(clip.id) && (Number(clip.at) || 0) > board.clearedAt)
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 80);

  // Phone Shelf items and their files.
  for (const item of incoming.shelf) {
    if (shelfDead.has(item.id)) continue;
    let stored = board.shelf.find((row) => row.id === item.id);
    if (!stored) {
      stored = { ...item, source: item.source === "desktop" ? "desktop" : "phone" };
      board.shelf.push(stored);
    }
    const raw = incomingRaw && Array.isArray(incomingRaw.shelf) ? incomingRaw.shelf.find((row) => row && row.id === item.id) : null;
    if (raw && typeof raw.data === "string" && raw.data.length > 0 && raw.data.length <= Math.ceil(BOARD_MAX_FILE * 1.4)) {
      if (!readShelfData(item.id)) {
        const size = writeShelfData(item.id, raw.data);
        if (size > 0) stored.size = size;
      }
    }
  }
  for (const key of [...shelfDead.keys()]) deleteShelfData(key);
  board.shelf = board.shelf.filter((item) => !shelfDead.has(item.id));

  // Merged clipboard: computer clips + phone clips, newest first, deletes applied.
  const desktop = readDesktopClips().filter((clip) => !clipDead.has(clip.id) && clip.at > board.clearedAt);
  const byText = new Map();
  for (const clip of [...desktop, ...board.clips]) {
    if (!clip.text || !clip.text.trim()) continue;
    if (clipDead.has(clip.id) || clip.at <= board.clearedAt) continue;
    const prev = byText.get(clip.text);
    if (!prev || (clip.at || 0) >= (prev.at || 0)) byText.set(clip.text, clip);
  }
  const clips = [...byText.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 80);
  writeDesktopClips(clips);

  // Merged Shelf: send files the phone does not have yet (within the sync budget).
  const shelf = board.shelf.slice().sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 80);
  const serverIds = new Set(shelf.map((item) => item.id));
  const incomingShelfIds = new Set(incoming.shelf.map((item) => item.id));
  const shelfRemove = [...incomingShelfIds].filter((id) => !serverIds.has(id));
  const answerShelf = [];
  let budget = BOARD_SYNC_BUDGET;
  for (const item of shelf) {
    const out = { ...item };
    if (!incomingShelfIds.has(item.id) && budget > 0) {
      const data = readShelfData(item.id);
      if (data && data.length * 0.75 <= budget) {
        out.data = data;
        budget -= Math.floor(data.length * 0.75);
      }
    }
    answerShelf.push(out);
  }
  return { clips, shelf: answerShelf, shelfRemove, clipClearedAt: board.clearedAt };
}

const state = loadSyncState();
// The code stays the same across restarts so the desktop Phone panel can show it.
if (!/^\d{6}$/.test(state.pairingCode)) {
  state.pairingCode = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}
const PAIRING_CODE = state.pairingCode;
function saveSyncState() {
  writeJsonAtomic(SYNC_FILE, state);
}
saveSyncState();

/* ------------------------------------------------------------- sessions */

function normalizeSession(raw) {
  const created = typeof raw.created === "number" ? raw.created : Date.now();
  return {
    ...raw,
    id: String(raw.id ?? `ses_${created}`),
    title: String(raw.title ?? "New session"),
    cwd: typeof raw.cwd === "string" ? raw.cwd : "",
    branch: typeof raw.branch === "string" ? raw.branch : "",
    created,
    updated: typeof raw.updated === "number" ? raw.updated : created,
    messages: Array.isArray(raw.messages)
      ? raw.messages.map((message) => ({
          ...message,
          parts: Array.isArray(message?.parts) ? message.parts : [],
        }))
      : [],
    todos: Array.isArray(raw.todos) ? raw.todos : [],
    files: Array.isArray(raw.files) ? raw.files : [],
    tokens: typeof raw.tokens === "number" ? raw.tokens : 0,
    ...(typeof raw.contextTokens === "number" ? { contextTokens: raw.contextTokens } : {}),
    contextWindow: typeof raw.contextWindow === "number" ? raw.contextWindow : 128000,
    ...(typeof raw.lastInputTokens === "number" ? { lastInputTokens: raw.lastInputTokens } : {}),
    ...(typeof raw.lastOutputTokens === "number" ? { lastOutputTokens: raw.lastOutputTokens } : {}),
    ...(typeof raw.usageEstimated === "boolean" ? { usageEstimated: raw.usageEstimated } : {}),
    cost: typeof raw.cost === "number" ? raw.cost : 0,
    agent: raw.agent === "plan" || raw.agent === "chat" ? raw.agent : "build",
    provider: raw.provider,
    model: String(raw.model ?? ""),
    surface: raw.surface === "browser" ? "browser" : "chat",
    ...(raw.pinned ? { pinned: true } : {}),
    ...(typeof raw.projectId === "string" && raw.projectId ? { projectId: raw.projectId } : {}),
  };
}

function mergeMessages(local, incoming) {
  const map = new Map();
  for (const message of [...(local || []), ...(incoming || [])]) {
    if (!message || typeof message !== "object" || !message.id) continue;
    const existing = map.get(message.id);
    if (!existing) {
      map.set(message.id, message);
      continue;
    }
    const existingParts = existing.parts?.length ?? 0;
    const nextParts = message.parts?.length ?? 0;
    const better =
      existing.streaming && !message.streaming
        ? message
        : nextParts > existingParts
          ? message
          : existing;
    map.set(message.id, better);
  }
  return [...map.values()].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

function mergeTwoSessions(a, b) {
  const newer = (b.updated ?? 0) >= (a.updated ?? 0) ? b : a;
  const older = newer === a ? b : a;
  return {
    ...older,
    ...newer,
    messages: mergeMessages(a.messages, b.messages),
    created: Math.min(a.created || newer.created || Date.now(), b.created || newer.created || Date.now()),
    updated: Math.max(a.updated ?? 0, b.updated ?? 0),
    tokens: Math.max(a.tokens ?? 0, b.tokens ?? 0),
    todos: newer.todos ?? older.todos ?? [],
    files: newer.files ?? older.files ?? [],
  };
}

function mergeDeleted(local, incoming) {
  const map = new Map();
  for (const item of [...(local || []), ...(incoming || [])]) {
    if (!item || typeof item.id !== "string") continue;
    const at = Number(item.at) || 0;
    const existing = map.get(item.id);
    if (!existing || at > existing.at) map.set(item.id, { id: item.id, at });
  }
  return [...map.values()].sort((a, b) => b.at - a.at).slice(0, 500);
}

function applyTombstones(sessions, tombstones) {
  if (!tombstones.length) return sessions;
  return sessions.filter((session) => {
    const tomb = tombstones.find((item) => item.id === session.id);
    return !tomb || (session.updated ?? 0) > tomb.at;
  });
}

function normalizeProject(raw) {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const now = Date.now();
  const created = typeof raw.created === "number" ? raw.created : now;
  return {
    ...raw,
    id: String(raw.id),
    name: String(raw.name ?? "Project"),
    description: typeof raw.description === "string" ? raw.description : "",
    ...(typeof raw.color === "string" && raw.color ? { color: raw.color } : {}),
    ...(typeof raw.githubRepo === "string" && raw.githubRepo ? { githubRepo: raw.githubRepo } : {}),
    ...(typeof raw.githubBranch === "string" && raw.githubBranch ? { githubBranch: raw.githubBranch } : {}),
    created,
    updated: typeof raw.updated === "number" ? raw.updated : created,
  };
}

function mergeProjects(local, incoming) {
  const map = new Map();
  for (const item of [...(local || []), ...(incoming || [])]) {
    const project = normalizeProject(item);
    if (!project) continue;
    const existing = map.get(project.id);
    if (!existing || project.updated >= existing.updated) map.set(project.id, project);
  }
  return [...map.values()].sort((a, b) => b.updated - a.updated);
}

/* ------------------------------------------------------------- settings */

function applyPhoneSettings(desktopSettings, incoming) {
  const next = { ...desktopSettings };
  for (const key of SHARED_SETTING_KEYS) {
    if (incoming[key] !== undefined) next[key] = incoming[key];
  }
  if (incoming.providers && typeof incoming.providers === "object") {
    const providers = { ...(desktopSettings.providers || {}) };
    for (const [id, config] of Object.entries(incoming.providers)) {
      if (!config || typeof config !== "object" || id === "computer") continue;
      const previous =
        providers[id] && typeof providers[id] === "object"
          ? providers[id]
          : { apiKey: "", baseUrl: "", enabled: true, models: [] };
      providers[id] = {
        ...previous,
        ...(typeof config.apiKey === "string" && config.apiKey ? { apiKey: config.apiKey } : {}),
        ...(typeof config.baseUrl === "string" && config.baseUrl ? { baseUrl: config.baseUrl } : {}),
        ...(typeof config.enabled === "boolean" ? { enabled: config.enabled } : {}),
        ...(Array.isArray(config.models) && config.models.length ? { models: config.models } : {}),
      };
    }
    next.providers = providers;
  }
  return next;
}

/* ------------------------------------------------------------- HTTP core */

function cors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type, authorization, mcp-session-id");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
}

function send(res, status, body) {
  cors(res);
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("The data is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function authorized(req) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return false;
  return state.tokens.some((entry) => entry.token && safeEqual(entry.token, token));
}

function readDesktop() {
  const raw = readJson(SESSIONS_FILE, null);
  if (!raw || typeof raw !== "object") return { raw: null, sessions: [], settings: {} };
  return {
    raw,
    sessions: (Array.isArray(raw.sessions) ? raw.sessions : [])
      .filter((session) => session && typeof session === "object" && session.id)
      .map(normalizeSession),
    settings: raw.settings && typeof raw.settings === "object" ? raw.settings : {},
  };
}

function writeDesktop(sessions, settings, projects) {
  const current = readJson(SESSIONS_FILE, {}) || {};
  writeJsonAtomic(SESSIONS_FILE, {
    ...current,
    savedAt: Date.now(),
    sessions,
    settings,
    ...(projects !== undefined ? { projects } : {}),
  });
}

/* --------------------------------------------------------------- pairing */

async function handlePair(req, res) {
  const body = await readBody(req);
  const code = String(body.code ?? "").trim();
  if (!safeEqual(PAIRING_CODE, code)) {
    send(res, 401, {
      error: "That pairing code is wrong. Use the 6-digit code shown in Lantas → Settings → Phone on the computer.",
    });
    return;
  }
  const token = crypto.randomBytes(24).toString("hex");
  const deviceId = String(body.deviceId || "phone");
  const deviceName = String(body.deviceName || "Android phone");
  state.tokens = [
    ...state.tokens.filter((entry) => entry.deviceId !== deviceId),
    { token, deviceId, deviceName, pairedAt: Date.now() },
  ];
  saveSyncState();
  log(`Paired with ${deviceName}.`);
  send(res, 200, {
    ok: true,
    token,
    computer: { name: os.hostname().replace(/\.local$/i, "") || "Computer", version: VERSION },
  });
}

/* ------------------------------------------------------------------ sync */

async function handleSync(req, res) {
  const body = await readBody(req);
  const incomingSessions = (Array.isArray(body.sessions) ? body.sessions : [])
    .filter((session) => session && typeof session === "object" && session.id)
    .map(normalizeSession);
  const incomingDeleted = (Array.isArray(body.deleted) ? body.deleted : [])
    .filter((item) => item && typeof item.id === "string")
    .map((item) => ({ id: String(item.id), at: Number(item.at) || 0 }));
  const incomingSettings = body.settings && typeof body.settings === "object" ? body.settings : null;
  const incomingStamp = typeof body.settingsUpdatedAt === "number" ? body.settingsUpdatedAt : 0;
  const incomingProjects = Array.isArray(body.projects) ? body.projects : [];
  const incomingBoard = body.board && typeof body.board === "object" ? body.board : null;

  const desktop = readDesktop();
  let desktopSettings = desktop.settings;
  let desktopSettingsJson = JSON.stringify(desktopSettings);

  // The desktop app autosaves its in-memory settings over this file. If the
  // file matches the desktop settings from before the phone's last win, the
  // desktop did not make a real edit: put the phone's shared settings back.
  if (
    state.desktopBeforePhone &&
    state.lastDesktopSettings &&
    desktopSettingsJson === state.desktopBeforePhone &&
    desktopSettingsJson !== state.lastDesktopSettings
  ) {
    desktopSettings = applyPhoneSettings(desktopSettings, {
      ...state.phoneSharedSettings,
      providers: state.phoneProviders,
    });
    desktopSettingsJson = JSON.stringify(desktopSettings);
  }

  // Notice settings changed in the desktop app since the last sync.
  if (state.lastDesktopSettings && desktopSettingsJson !== state.lastDesktopSettings) {
    state.settingsUpdatedAt = Date.now();
  } else if (!state.lastDesktopSettings) {
    state.lastDesktopSettings = desktopSettingsJson;
  }

  let settingsSource = "desktop";
  if (incomingSettings && incomingStamp > state.settingsUpdatedAt) {
    state.desktopBeforePhone = JSON.stringify(desktopSettings);
    desktopSettings = applyPhoneSettings(desktopSettings, incomingSettings);
    state.settingsUpdatedAt = incomingStamp;
    settingsSource = "phone";
    const shared = {};
    for (const key of SHARED_SETTING_KEYS) {
      if (incomingSettings[key] !== undefined) shared[key] = incomingSettings[key];
    }
    state.phoneSharedSettings = shared;
    state.phoneProviders = incomingSettings.providers && typeof incomingSettings.providers === "object" ? incomingSettings.providers : {};
  }
  if (incomingSettings && Array.isArray(incomingSettings.mcpServers)) {
    state.phoneMcpServers = incomingSettings.mcpServers.filter((item) => item && typeof item === "object");
  }

  // Deletions: from the phone, and desktop sessions that vanished since last sync.
  let tombstones = mergeDeleted(state.tombstones, incomingDeleted);
  if (state.knownDesktopSessions.length) {
    const present = new Set(desktop.sessions.map((session) => session.id));
    const now = Date.now();
    for (const known of state.knownDesktopSessions) {
      if (!present.has(known.id) && !tombstones.some((item) => item.id === known.id)) {
        tombstones = mergeDeleted(tombstones, [{ id: known.id, at: Math.max(now, known.updated ?? 0) + 1 }]);
      }
    }
  }

  const usableDesktop = applyTombstones(desktop.sessions, tombstones.filter((t) => !incomingSessions.some((s) => s.id === t.id)));
  const merged = new Map();
  for (const session of [...usableDesktop, ...incomingSessions]) {
    const existing = merged.get(session.id);
    merged.set(session.id, existing ? mergeTwoSessions(existing, session) : session);
  }
  const sessions = applyTombstones([...merged.values()], tombstones).sort(
    (a, b) => (b.updated ?? 0) - (a.updated ?? 0),
  );
  const projects = mergeProjects(desktop.raw?.projects, incomingProjects);
  const boardAnswer = mergeBoard(incomingBoard);

  writeDesktop(sessions, desktopSettings, projects);
  state.lastDesktopSettings = JSON.stringify(desktopSettings);
  state.tombstones = tombstones;
  state.knownDesktopSessions = sessions.map((session) => ({ id: session.id, updated: session.updated ?? 0 }));
  state.lastSyncAt = Date.now();
  saveSyncState();

  const phoneSessions = incomingSessions.length;
  log(
    `Sync with ${body.deviceName || "phone"}: ${sessions.length} chats (${phoneSessions} from the phone), ${projects.length} projects, settings from ${settingsSource}.`,
  );
  send(res, 200, {
    ok: true,
    sessions,
    settings: desktopSettings,
    settingsUpdatedAt: state.settingsUpdatedAt,
    deleted: tombstones,
    serverTime: Date.now(),
    projects,
    skills: Array.isArray(desktop.raw?.skills) ? desktop.raw.skills : desktopSettings.skills ?? [],
    mcpServers: Array.isArray(desktop.raw?.mcpServers) ? desktop.raw.mcpServers : desktopSettings.mcpServers ?? [],
    board: boardAnswer,
  });
}

/* ----------------------------------------------------- computer actions */

function run(command, args, timeout = 10000, binary = false) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout, maxBuffer: 64 * 1024 * 1024, encoding: binary ? "buffer" : "utf8" },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout,
          stderr: String(stderr || (error ? error.message : "")),
        });
      },
    );
  });
}

function windowsKeys(keys) {
  const script = `$w = New-Object -ComObject WScript.Shell; ${keys
    .map((key) => `$w.SendKeys([char]${key})`)
    .join("; ")}`;
  return run("powershell", ["-NoProfile", "-Command", script]);
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(
    now.getMinutes(),
  )}.${pad(now.getSeconds())}`;
}

async function runComputerAction(action, body) {
  const platform = process.platform;

  if (action === "volume_up" || action === "volume_down") {
    const up = action === "volume_up";
    if (platform === "darwin") {
      const result = await run("osascript", [
        "-e",
        `set volume output volume ((output volume of (get volume settings)) ${up ? "+" : "-"} 10)`,
      ]);
      return { ok: result.ok, text: result.ok ? `Computer volume ${up ? "up" : "down"} 10%.` : `Could not change the computer volume: ${result.stderr}` };
    }
    if (platform === "win32") {
      const result = await windowsKeys(new Array(5).fill(up ? 175 : 174));
      return { ok: result.ok, text: result.ok ? `Computer volume ${up ? "up" : "down"}.` : `Could not change the computer volume: ${result.stderr}` };
    }
    let result = await run("amixer", ["-D", "pulse", "sset", "Master", up ? "5%+" : "5%-", "unmute"]);
    if (!result.ok) result = await run("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", up ? "5%+" : "5%-"]);
    return { ok: result.ok, text: result.ok ? `Computer volume ${up ? "up" : "down"}.` : `Could not change the computer volume: ${result.stderr}` };
  }

  if (action === "mute" || action === "unmute") {
    const mute = action === "mute";
    if (platform === "darwin") {
      const result = await run("osascript", ["-e", `set volume output muted ${mute ? "true" : "false"}`]);
      return { ok: result.ok, text: result.ok ? `Computer ${mute ? "muted" : "unmuted"}.` : `Could not change the computer volume: ${result.stderr}` };
    }
    if (platform === "win32") {
      const result = await windowsKeys([173]);
      return { ok: result.ok, text: result.ok ? "Toggled the computer mute." : `Could not toggle the computer mute: ${result.stderr}` };
    }
    let result = await run("amixer", ["-D", "pulse", "sset", "Master", mute ? "mute" : "unmute"]);
    if (!result.ok) result = await run("wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", mute ? "1" : "0"]);
    return { ok: result.ok, text: result.ok ? `Computer ${mute ? "muted" : "unmuted"}.` : `Could not change the computer volume: ${result.stderr}` };
  }

  if (action === "play_pause" || action === "next_song" || action === "previous_song") {
    const command = action === "play_pause" ? "play-pause" : action === "next_song" ? "next" : "previous";
    if (platform === "win32") {
      const result = await windowsKeys([action === "play_pause" ? 179 : action === "next_song" ? 176 : 177]);
      return { ok: result.ok, text: result.ok ? "Sent the media key to the computer." : `Could not send the media key: ${result.stderr}` };
    }
    if (platform === "linux") {
      const result = await run("playerctl", [command]);
      return { ok: result.ok, text: result.ok ? "Sent the media key to the computer." : `Could not send the media key: ${result.stderr}` };
    }
    const script =
      action === "play_pause"
        ? 'tell application "Music" to playpause'
        : action === "next_song"
          ? 'tell application "Music" to next track'
          : 'tell application "Music" to previous track';
    let result = await run("osascript", ["-e", script]);
    if (!result.ok) {
      const spotify = script.replace(/Music/g, "Spotify");
      result = await run("osascript", ["-e", spotify]);
    }
    return { ok: result.ok, text: result.ok ? "Sent the media key to the computer." : `Could not send the media key: ${result.stderr}` };
  }

  if (action === "open_url") {
    const raw = String(body.url || "").trim();
    if (!/^https?:\/\/[^\s"'`<>]+$/i.test(raw)) {
      return { ok: false, text: "Give a full http(s) URL to open on the computer." };
    }
    let result;
    if (platform === "darwin") result = await run("open", [raw]);
    else if (platform === "win32") result = await run("cmd", ["/c", "start", "", raw]);
    else result = await run("xdg-open", [raw]);
    return { ok: result.ok, text: result.ok ? `Opened ${raw} on the computer.` : `Could not open the link on the computer: ${result.stderr}` };
  }

  if (action === "screenshot") {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    const file = path.join(SHOTS_DIR, `computer-${timestamp()}.png`);
    let result;
    if (platform === "darwin") {
      result = await run("screencapture", ["-x", file], 15000);
    } else if (platform === "win32") {
      const script =
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; " +
        "$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; " +
        "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; " +
        "$g=[System.Drawing.Graphics]::FromImage($bmp); " +
        "$g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); " +
        `$bmp.Save('${file.replace(/'/g, "''")}');`;
      result = await run("powershell", ["-NoProfile", "-Command", script], 20000);
    } else {
      result = await run("gnome-screenshot", ["-f", file], 15000);
      if (!result.ok || !fs.existsSync(file)) result = await run("scrot", [file], 15000);
      if (!result.ok || !fs.existsSync(file)) result = await run("import", ["-window", "root", file], 15000);
    }
    if (!fs.existsSync(file)) {
      return { ok: false, text: `The computer screenshot failed: ${result?.stderr || "no screenshot tool was found"}` };
    }
    const data = fs.readFileSync(file).toString("base64");
    log("Took a computer screenshot for the phone.");
    return { ok: true, text: "Took a screenshot on the computer.", image: { mime: "image/png", data, path: file } };
  }

  return {
    ok: false,
    text: `Unknown computer action "${action}". Use volume_up, volume_down, mute, unmute, screenshot, open_url, play_pause, next_song, previous_song.`,
  };
}

async function handleComputer(req, res) {
  const body = await readBody(req);
  const action = String(body.action || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const result = await runComputerAction(action, body);
  send(res, 200, result);
}

/* -------------------------------------------------- desktop local models */

const LOCAL_CANDIDATES = [
  { id: "lantas", label: "Lantas Local", base: "http://127.0.0.1:1337/v1", key: "" },
  { id: "ollama", label: "Ollama", base: "http://127.0.0.1:11434/v1", key: "" },
  { id: "lmstudio", label: "LM Studio", base: "http://127.0.0.1:1234/v1", key: "" },
  { id: "llamacpp", label: "llama.cpp", base: "http://127.0.0.1:8080/v1", key: "" },
];

/** Local model servers: the desktop's own local providers plus the common ones. */
function localBackends() {
  const desktop = readDesktop();
  const providers = desktop.settings.providers || {};
  const list = [];
  const seen = new Set();
  const add = (id, label, base, key) => {
    const clean = String(base || "").replace(/\/+$/, "");
    if (!clean || seen.has(clean)) return;
    if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(:\d+)?/i.test(clean)) return;
    seen.add(clean);
    list.push({ id, label, base: clean, key: String(key || "") });
  };
  for (const id of ["lantas", "local", "ollama", "lmstudio", "lm_studio", "custom"]) {
    const config = providers[id];
    if (!config || typeof config !== "object" || !config.baseUrl) continue;
    const fallback = LOCAL_CANDIDATES.find((item) => item.id === id || item.id === id.replace("_", ""));
    add(id, fallback?.label || id, config.baseUrl, config.apiKey || fallback?.key || "");
  }
  for (const item of LOCAL_CANDIDATES) add(item.id, item.label, item.base, item.key);
  return list;
}

let localCache = { at: 0, alive: [] };
async function aliveLocalBackends(force = false) {
  if (!force && Date.now() - localCache.at < 8000) return localCache.alive;
  const candidates = localBackends();
  const results = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 700);
        const response = await fetch(`${candidate.base}/models`, { signal: controller.signal });
        clearTimeout(timer);
        if (!response.ok) return null;
        const data = await response.json().catch(() => null);
        const models = Array.isArray(data?.data)
          ? data.data.map((row) => String(row?.id ?? "")).filter(Boolean)
          : Array.isArray(data?.models)
            ? data.models.map((row) => String(row?.id ?? row?.name ?? "")).filter(Boolean)
            : [];
        return { ...candidate, models };
      } catch {
        return null;
      }
    }),
  );
  localCache = { at: Date.now(), alive: results.filter(Boolean) };
  return localCache.alive;
}

async function handleLocal(req, res, url) {
  if (req.method === "GET" && /\/models\/?$/.test(url.pathname)) {
    const backends = await aliveLocalBackends();
    const rows = [];
    for (const backend of backends) {
      for (const model of backend.models) rows.push({ id: `${backend.id}::${model}`, object: "model", owned_by: backend.label });
    }
    send(res, 200, { object: "list", data: rows });
    return;
  }
  if (req.method === "POST" && /\/chat\/completions\/?$/.test(url.pathname)) {
    const body = await readBody(req);
    const rawModel = String(body.model || "");
    const sep = rawModel.indexOf("::");
    const wanted = sep > 0 ? rawModel.slice(0, sep) : "";
    const model = sep > 0 ? rawModel.slice(sep + 2) : rawModel;
    const backends = await aliveLocalBackends();
    const backend =
      backends.find((item) => item.id === wanted) || (wanted ? null : backends[0]) || null;
    if (!backend) {
      send(res, 503, {
        error: "No local model server answered on the computer. Start Lantas Local, Ollama or LM Studio on the computer, then try again.",
      });
      return;
    }
    try {
      const upstream = await fetch(`${backend.base}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(backend.key ? { authorization: `Bearer ${backend.key}` } : {}),
        },
        body: JSON.stringify({ ...body, model: model || backend.models[0] }),
      });
      cors(res);
      res.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") || "application/json",
        "cache-control": "no-cache",
      });
      if (upstream.body) {
        const reader = upstream.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        res.write(await upstream.text());
      }
      res.end();
    } catch (error) {
      send(res, 502, { error: `Could not reach the local model on the computer: ${error.message}` });
    }
    return;
  }
  send(res, 404, { error: "Use /local/openai/v1/models or /local/openai/v1/chat/completions." });
}

/* ------------------------------------------------------------------- mcp */

let rpcId = 0;
function parseXmlEntities(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

function mcpServers() {
  const desktop = readDesktop();
  const list = [...(Array.isArray(desktop.raw?.mcpServers) ? desktop.raw.mcpServers : [])];
  for (const server of state.phoneMcpServers) {
    if (server && server.name && !list.some((item) => item.name === server.name)) list.push(server);
  }
  return list;
}

async function mcpRpc(server, method, params, sessionId, notification = false) {
  if (!/^https?:\/\//i.test(String(server.url || ""))) throw new Error("This MCP server has no http(s) URL.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(server.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        ...(server.headers && typeof server.headers === "object" ? server.headers : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method,
        params: params || {},
        ...(notification ? {} : { id: ++rpcId }),
      }),
    });
    const nextSession = response.headers.get("mcp-session-id") || sessionId || "";
    const text = await response.text();
    if (!response.ok && !text) throw new Error(`MCP server answered ${response.status}.`);
    let data = null;
    const type = response.headers.get("content-type") || "";
    if (type.includes("text/event-stream")) {
      const lines = text.split("\n").filter((line) => line.startsWith("data:"));
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
          const parsed = JSON.parse(lines[index].slice(5).trim());
          if (parsed && (parsed.id !== undefined || parsed.result || parsed.error)) {
            data = parsed;
            break;
          }
        } catch {
          /* skip keep-alive lines */
        }
      }
    } else if (text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { result: { content: [{ type: "text", text }] } };
      }
    }
    return { data, sessionId: nextSession };
  } finally {
    clearTimeout(timer);
  }
}

async function mcpOpen(server) {
  const init = await mcpRpc(server, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "Lantas", version: VERSION },
  });
  if (init.data?.error) throw new Error(String(init.data.error.message || "MCP initialize failed."));
  await mcpRpc(server, "notifications/initialized", {}, init.sessionId, true).catch(() => undefined);
  return init.sessionId;
}

async function handleMcp(req, res) {
  const body = await readBody(req);
  const action = String(body.action || "list")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const servers = mcpServers();
  if (action === "list" || action === "servers") {
    send(res, 200, {
      ok: true,
      text: servers.length
        ? `MCP servers:\n${servers
            .map((server) => `- ${server.name} [${server.transport || "http"}] ${server.url || server.command || ""}${server.enabled === false ? " (off)" : ""}`)
            .join("\n")}`
        : "No MCP servers are set up on the computer or the phone yet. Add one in Settings → MCP servers.",
    });
    return;
  }
  const server = servers.find(
    (item) =>
      item &&
      item.enabled !== false &&
      (String(item.name || "").toLowerCase() === String(body.server || "").toLowerCase() ||
        String(item.id || "") === String(body.server || "")),
  );
  if (!server) {
    send(res, 200, {
      ok: false,
      text: `No MCP server named "${String(body.server || "")}" is set up. Servers: ${servers.map((item) => item.name).join(", ") || "none"}.`,
    });
    return;
  }
  if (server.transport === "stdio" || server.command) {
    send(res, 200, {
      ok: false,
      text: `"${server.name}" is a local command server on the computer. Local command MCP servers run in Lantas desktop, not through the phone link. Add a remote HTTP MCP server to use it from the phone.`,
    });
    return;
  }
  try {
    const sessionId = await mcpOpen(server);
    if (action === "tools" || action === "list_tools") {
      const { data } = await mcpRpc(server, "tools/list", {}, sessionId);
      if (data?.error) throw new Error(String(data.error.message || "tools/list failed."));
      const tools = Array.isArray(data?.result?.tools) ? data.result.tools : [];
      const lines = tools.slice(0, 60).map((tool) => {
        const props = Object.keys(tool?.inputSchema?.properties || {});
        return `- ${tool.name}(${props.join(", ")})${tool.description ? `: ${String(tool.description).replace(/\s+/g, " ").slice(0, 180)}` : ""}`;
      });
      send(res, 200, {
        ok: true,
        text: lines.length ? `Tools on ${server.name} (${tools.length}):\n${lines.join("\n")}` : `${server.name} has no tools.`,
      });
      return;
    }
    if (action === "call") {
      const tool = String(body.tool || body.name || "").trim();
      if (!tool) {
        send(res, 200, { ok: false, text: "Give the MCP tool name to call." });
        return;
      }
      const args = body.arguments && typeof body.arguments === "object" ? body.arguments : {};
      const { data } = await mcpRpc(server, "tools/call", { name: tool, arguments: args }, sessionId);
      if (data?.error) throw new Error(String(data.error.message || "tools/call failed."));
      const content = Array.isArray(data?.result?.content) ? data.result.content : [];
      const text = content
        .map((part) => (part?.type === "text" ? String(part.text ?? "") : part?.type === "image" ? "[image]" : JSON.stringify(part)))
        .join("\n")
        .trim();
      const output = text || JSON.stringify(data?.result ?? data ?? {}, null, 2);
      send(res, 200, { ok: !data?.result?.isError, text: output.slice(0, 9000) });
      return;
    }
    send(res, 200, { ok: false, text: `Unknown MCP action "${action}". Use list, tools or call.` });
  } catch (error) {
    send(res, 200, { ok: false, text: `MCP error from ${server.name}: ${error.message}` });
  }
}

/* --------------------------------------------------------- mobile control */

const ANDROID_PACKAGES = {
  youtube: "com.google.android.youtube",
  youtube_music: "com.google.android.apps.youtube.music",
  spotify: "com.spotify.music",
  chrome: "com.android.chrome",
  maps: "com.google.android.apps.maps",
  gmail: "com.google.android.gm",
  settings: "com.android.settings",
  play_store: "com.android.vending",
  whatsapp: "com.whatsapp",
  instagram: "com.instagram.android",
  telegram: "org.telegram.messenger",
  photos: "com.google.android.apps.photos",
  calendar: "com.google.android.calendar",
  clock: "com.google.android.deskclock",
  messages: "com.google.android.apps.messaging",
  phone: "com.google.android.dialer",
  camera: "com.android.camera2",
};

const KEYCODES = {
  home: 3,
  back: 4,
  recents: 187,
  app_switch: 187,
  enter: 66,
  tab: 61,
  delete: 67,
  backspace: 67,
  escape: 111,
  search: 84,
  up: 19,
  down: 20,
  left: 21,
  right: 22,
  volume_up: 24,
  volume_down: 25,
  mute: 164,
  unmute: 164,
  media_play_pause: 85,
  play_pause: 85,
  media_next: 87,
  next_song: 87,
  media_previous: 88,
  previous_song: 88,
  power: 26,
  wakeup: 224,
  camera: 27,
};

function adbCandidates() {
  const home = os.homedir();
  const list = [];
  if (process.env.ADB_PATH) list.push(process.env.ADB_PATH);
  if (process.env.ANDROID_HOME) list.push(path.join(process.env.ANDROID_HOME, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb"));
  if (process.env.ANDROID_SDK_ROOT) list.push(path.join(process.env.ANDROID_SDK_ROOT, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb"));
  if (process.platform === "darwin") list.push(path.join(home, "Library", "Android", "sdk", "platform-tools", "adb"));
  if (process.platform === "linux") list.push(path.join(home, "Android", "Sdk", "platform-tools", "adb"));
  if (process.platform === "win32") list.push(path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Android", "Sdk", "platform-tools", "adb.exe"));
  list.push("adb");
  return list;
}

let adbPathCache = "";
async function adbPath() {
  if (adbPathCache) return adbPathCache;
  for (const candidate of adbCandidates()) {
    const probe = await run(candidate, ["version"], 4000);
    if (probe.ok) {
      adbPathCache = candidate;
      return candidate;
    }
  }
  return "";
}

async function adb(args, timeout = 15000, binary = false) {
  const bin = await adbPath();
  if (!bin) {
    return {
      ok: false,
      stdout: binary ? Buffer.alloc(0) : "",
      stderr: "ADB was not found on the computer. Install Android platform tools (adb) and connect the phone with USB debugging or Wireless debugging.",
    };
  }
  return run(bin, args, timeout, binary);
}

async function adbDevice(requested) {
  const list = await adb(["devices"]);
  if (!list.ok) return { ok: false, id: "", error: list.stderr || "adb devices failed." };
  const devices = String(list.stdout || "")
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2 && parts[1] === "device")
    .map((parts) => parts[0]);
  if (requested && devices.includes(String(requested))) return { ok: true, id: String(requested), error: "" };
  if (devices.length) return { ok: true, id: devices[0], error: "" };
  const unauthorized = String(list.stdout || "").includes("unauthorized");
  return {
    ok: false,
    id: "",
    error: unauthorized
      ? "The phone is connected but USB debugging is not allowed yet. Tap Allow on the phone, then try again."
      : "No Android phone is connected to the computer. Connect it with a USB cable and turn on USB debugging, or turn on Wireless debugging (Android 11+) and run adb pair and adb connect on the computer.",
  };
}

function parseUi(xml) {
  const nodes = [];
  const re = /<node\b([^>]*)>/g;
  let match;
  while ((match = re.exec(xml)) && nodes.length < 120) {
    const attrs = {};
    const attrRe = /([a-zA-Z0-9-]+)="([^"]*)"/g;
    let attr;
    while ((attr = attrRe.exec(match[1]))) attrs[attr[1]] = parseXmlEntities(attr[2]);
    const bounds = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(attrs.bounds || "");
    if (!bounds) continue;
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
    if (x2 - x1 < 6 || y2 - y1 < 6) continue;
    const label = (attrs.text || attrs["content-desc"] || attrs.hint || "").trim();
    const clickable = attrs.clickable === "true" || attrs["long-clickable"] === "true";
    const editable = /EditText/i.test(attrs.class || "");
    if (!label && !clickable && !editable) continue;
    nodes.push({
      text: label.slice(0, 120),
      cls: String(attrs.class || "").split(".").pop(),
      x: Math.round((x1 + x2) / 2),
      y: Math.round((y1 + y2) / 2),
      clickable,
      editable,
      package: attrs.package || "",
    });
  }
  return nodes;
}

async function uiDump(device) {
  const dump = await adb(["-s", device, "shell", "uiautomator", "dump", "/sdcard/lantas-ui.xml"], 20000);
  if (!dump.ok) throw new Error(String(dump.stderr || "uiautomator dump failed."));
  const cat = await adb(["-s", device, "exec-out", "cat", "/sdcard/lantas-ui.xml"], 15000);
  if (!cat.ok) throw new Error(String(cat.stderr || "Could not read the screen layout."));
  return parseUi(String(cat.stdout || ""));
}

async function screenCapture(device) {
  const shot = await adb(["-s", device, "exec-out", "screencap", "-p"], 20000, true);
  if (!shot.ok || !shot.stdout || !shot.stdout.length) return null;
  const buffer = Buffer.isBuffer(shot.stdout) ? shot.stdout : Buffer.from(shot.stdout);
  if (buffer.length < 200) return null;
  return { mime: "image/png", data: buffer.toString("base64") };
}

function screenSize(device) {
  return adb(["-s", device, "shell", "wm", "size"], 8000).then((result) => {
    const match = /(\d+)x(\d+)/.exec(String(result.stdout || ""));
    return match ? { w: Number(match[1]), h: Number(match[2]) } : { w: 1080, h: 2400 };
  });
}

function formatNodes(nodes, title) {
  const lines = nodes.map((node) => {
    const kind = node.editable ? "field" : node.clickable ? "button" : node.cls || "item";
    return `(${node.x},${node.y}) [${kind}] ${node.text || "(no text)"}`;
  });
  return `${title}\n${lines.join("\n") || "(no labelled controls found)"}`;
}

async function mobileAction(action, body) {
  const dev = await adbDevice(body.device);
  if (!dev.ok) return { ok: false, text: dev.error };
  const device = dev.id;
  const clampNum = (value, max) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(max, Math.round(number))) : NaN;
  };

  try {
    if (action === "devices") {
      const list = await adb(["devices", "-l"]);
      return { ok: true, text: String(list.stdout || "No devices.") };
    }
    if (action === "screen" || action === "screenshot") {
      const nodes = await uiDump(device);
      const image = await screenCapture(device);
      return {
        ok: true,
        text: `${formatNodes(nodes, `Phone screen (${nodes.length} controls):`)}\n\nTap with the mobile tool: tap {x,y} using the points above.`,
        ...(image ? { image } : {}),
      };
    }
    if (action === "tap") {
      const x = clampNum(body.x, 10000);
      const y = clampNum(body.y, 10000);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, text: "Give tap x and y numbers." };
      const result = await adb(["-s", device, "shell", "input", "tap", String(x), String(y)]);
      return { ok: result.ok, text: result.ok ? `Tapped (${x},${y}).` : `Tap failed: ${result.stderr}` };
    }
    if (action === "tap_text" || action === "click_text") {
      const wanted = String(body.text || "").trim().toLowerCase();
      if (!wanted) return { ok: false, text: "Give the text of the control to tap." };
      const nodes = await uiDump(device);
      let node = nodes.find((item) => item.text.toLowerCase() === wanted);
      if (!node) node = nodes.find((item) => item.text.toLowerCase().includes(wanted));
      if (!node) {
        return {
          ok: false,
          text: `No control with "${body.text}" is on the screen. Visible: ${nodes.slice(0, 12).map((item) => item.text || "(icon)").join(", ")}`,
        };
      }
      const result = await adb(["-s", device, "shell", "input", "tap", String(node.x), String(node.y)]);
      return { ok: result.ok, text: result.ok ? `Tapped "${node.text || "control"}" at (${node.x},${node.y}).` : `Tap failed: ${result.stderr}` };
    }
    if (action === "type" || action === "type_text") {
      const text = String(body.text || "");
      if (!text) return { ok: false, text: "Give the text to type." };
      const escaped = text.replace(/([\\()<>;&|*?~[\]{}"`$!'#$^])/g, "\\$1").replace(/\s/g, "%s");
      const result = await adb(["-s", device, "shell", "input", "text", escaped]);
      return { ok: result.ok, text: result.ok ? `Typed "${text.slice(0, 60)}".` : `Typing failed: ${result.stderr}` };
    }
    if (action === "swipe" || action === "scroll") {
      const { w, h } = await screenSize(device);
      const direction = String(body.direction || "").toLowerCase();
      let x1 = Number(body.x1);
      let y1 = Number(body.y1);
      let x2 = Number(body.x2);
      let y2 = Number(body.y2);
      if (![x1, y1, x2, y2].every(Number.isFinite)) {
        if (direction === "down") [x1, y1, x2, y2] = [w / 2, h * 0.3, w / 2, h * 0.75];
        else if (direction === "left") [x1, y1, x2, y2] = [w * 0.8, h / 2, w * 0.2, h / 2];
        else if (direction === "right") [x1, y1, x2, y2] = [w * 0.2, h / 2, w * 0.8, h / 2];
        else [x1, y1, x2, y2] = [w / 2, h * 0.75, w / 2, h * 0.3];
      }
      const duration = Math.max(100, Math.min(3000, Number(body.duration) || 300));
      const result = await adb([
        "-s", device, "shell", "input", "swipe",
        String(Math.round(x1)), String(Math.round(y1)), String(Math.round(x2)), String(Math.round(y2)), String(duration),
      ]);
      return { ok: result.ok, text: result.ok ? `Swiped ${direction || "across the screen"}.` : `Swipe failed: ${result.stderr}` };
    }
    if (action === "key" || action === "press") {
      const name = String(body.key || body.name || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
      const code = KEYCODES[name] ?? (/^\d+$/.test(name) ? Number(name) : NaN);
      if (!Number.isFinite(code)) {
        return { ok: false, text: `Unknown key "${body.key}". Keys: ${Object.keys(KEYCODES).join(", ")}.` };
      }
      const result = await adb(["-s", device, "shell", "input", "keyevent", String(code)]);
      const labels = {
        volume_up: "Volume up pressed.",
        volume_down: "Volume down pressed.",
        mute: "Mute pressed.",
        unmute: "Mute key pressed.",
        media_play_pause: "Play/pause key sent.",
        media_next: "Next song key sent.",
        media_previous: "Previous song key sent.",
        home: "Went to the home screen.",
        back: "Pressed back.",
        recents: "Opened recent apps.",
      };
      return { ok: result.ok, text: result.ok ? labels[name] || `Pressed ${name}.` : `Key failed: ${result.stderr}` };
    }
    if (action === "volume_set") {
      const level = Number(body.level);
      if (!Number.isFinite(level)) return { ok: false, text: "Give a volume level from 0 to 100." };
      const index = Math.round((Math.max(0, Math.min(100, level)) / 100) * 15);
      let result = await adb(["-s", device, "shell", "cmd", "media_session", "volume", "--stream", "3", "--set", String(index)]);
      if (!result.ok || /error|unknown/i.test(String(result.stdout || result.stderr || ""))) {
        // Older Android: step with volume keys from silent.
        for (let step = 0; step < 15; step += 1) {
          await adb(["-s", device, "shell", "input", "keyevent", "24"], 4000);
        }
        for (let step = 0; step < 15 - index; step += 1) {
          await adb(["-s", device, "shell", "input", "keyevent", "25"], 4000);
        }
        result = { ok: true };
      }
      return { ok: result.ok, text: result.ok ? `Phone media volume set to about ${Math.max(0, Math.min(100, Math.round(level)))}%.` : `Could not set the volume: ${result.stderr}` };
    }
    if (action === "open_app" || action === "launch") {
      const raw = String(body.package || body.app || "").trim();
      if (!raw) return { ok: false, text: "Say which app to open." };
      const key = raw.toLowerCase().replace(/[\s-]+/g, "_");
      const pkg = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(raw) ? raw : ANDROID_PACKAGES[key] || "";
      if (!pkg) {
        return { ok: false, text: `I do not know the package for "${raw}". Give a package name like com.google.android.youtube.` };
      }
      let result = await adb(["-s", device, "shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"], 12000);
      if (!result.ok || /No activities found|monkey aborted/i.test(String(result.stdout || "") + String(result.stderr || ""))) {
        const started = await adb(["-s", device, "shell", "cmd", "package", "resolve-activity", "--brief", pkg]);
        const component = String(started.stdout || "").trim().split("\n").pop();
        if (started.ok && component && component.includes("/")) {
          result = await adb(["-s", device, "shell", "am", "start", "-n", component.trim()]);
        }
      }
      return { ok: result.ok, text: result.ok ? `Opened ${raw}.` : `Could not open ${raw}: ${result.stderr || result.stdout}` };
    }
    if (action === "wait") {
      const ms = Math.max(0, Math.min(10000, Number(body.ms) || 1000));
      await new Promise((resolve) => setTimeout(resolve, ms));
      return { ok: true, text: `Waited ${ms} ms.` };
    }
    return {
      ok: false,
      text: `Unknown mobile action "${action}". Use screen, screenshot, tap, tap_text, type, swipe, key, volume_set, open_app, wait, devices.`,
    };
  } catch (error) {
    return { ok: false, text: `Mobile control failed: ${error.message}` };
  }
}

async function handleMobile(req, res) {
  const body = await readBody(req);
  const action = String(body.action || "screen")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const result = await mobileAction(action, body);
  send(res, 200, result);
}

/* --------------------------------------------------------------- server */

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      cors(res);
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/info")) {
      send(res, 200, {
        app: "Lantas",
        kind: "phone-server",
        version: VERSION,
        name: os.hostname().replace(/\.local$/i, "") || "Computer",
        port: PORT,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/pair") {
      await handlePair(req, res);
      return;
    }

    if (url.pathname === "/sync" || url.pathname === "/computer" || url.pathname === "/mobile" || url.pathname === "/mcp" || url.pathname.startsWith("/local/")) {
      if (!authorized(req)) {
        send(res, 401, { error: "Pair this phone again: the computer does not recognize its token." });
        return;
      }
      if (req.method === "POST" && url.pathname === "/sync") {
        await handleSync(req, res);
        return;
      }
      if (req.method === "POST" && url.pathname === "/computer") {
        await handleComputer(req, res);
        return;
      }
      if (req.method === "POST" && url.pathname === "/mobile") {
        await handleMobile(req, res);
        return;
      }
      if (req.method === "POST" && url.pathname === "/mcp") {
        await handleMcp(req, res);
        return;
      }
      if (url.pathname.startsWith("/local/")) {
        await handleLocal(req, res, url);
        return;
      }
    }

    send(res, 404, { error: "Not found." });
  } catch (error) {
    send(res, 400, { error: error instanceof Error ? error.message : String(error) });
  }
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === "IPv4" && !item.internal) out.push(item.address);
    }
  }
  return out;
}

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Is another phone server running?`);
  } else {
    console.error(`The phone server could not start: ${error.message}`);
  }
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", () => {
  const addresses = lanAddresses();
  saveSyncState();
  console.log("");
  console.log(`Lantas phone server  ${VERSION}`);
  console.log("--------------------------------------------------");
  console.log(`Open Lantas on the phone -> Settings -> Computer -> Find my computer.`);
  console.log(`Pairing code:  ${PAIRING_CODE}`);
  console.log("Server address:");
  if (addresses.length) {
    for (const address of addresses) console.log(`  http://${address}:${PORT}`);
  } else {
    console.log(`  http://<this computer's Wi-Fi address>:${PORT}`);
  }
  console.log(`Data folder: ${DATA_DIR}`);
  console.log("Keep this window open. The phone and the computer need the same Wi-Fi.");
  console.log("--------------------------------------------------");
  const paired = state.tokens.length;
  console.log(paired ? `${paired} paired phone${paired === 1 ? "" : "s"} saved.` : "No phone paired yet.");
  console.log("");
});

process.on("SIGINT", () => {
  console.log("\nPhone server stopped.");
  server.close(() => process.exit(0));
});
