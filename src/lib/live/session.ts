/**
 * Lantas Live session: the one-step-at-a-time screen agent behind the notch
 * Live tab.
 *
 * The loop, direct spoken commands, labels, review cards, annotations and the
 * step schema are adapted from OpenSkydive (MIT, Copyright (c) 2026 Nafis
 * Faysal). The line-command language, safety gate, dry run, risk words and
 * task/note commands are adapted from Freefall (MIT, Copyright (c) 2026
 * Freefall contributors). The change check and reflection come from Agent-S
 * (Apache-2.0, Simular); the JSON fallback reads UI-TARS actions (Apache-2.0,
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates); planned runs,
 * quick commands and find-by-name follow Opensky (MIT, Copyright (c) 2026
 * Saad Kamal and Opensky contributors).
 *
 * See THIRD_PARTY_NOTICES.md.
 */

import {
  canSeeImages,
  getProvider,
  isConfigured,
  prettyModel,
  streamChat,
  type ChatImage,
  type ChatTurn,
} from "../providers";
import type { ProviderConfig, ProviderId } from "../types";
import { readSettings } from "../notch";
import {
  captureShot,
  clickScreen,
  dragScreen,
  focusScreenApp,
  hideScreenCursor,
  holdScreenKey,
  holdScreenMouse,
  moveScreenPointer,
  openScreenTarget,
  pressScreenKey,
  readDesktop,
  readScreenTree,
  releaseScreenInput,
  releaseScreenKey,
  releaseScreenMouse,
  screenInfo,
  screenPointer,
  scrollScreen,
  showScreenCursor,
  typeScreenText,
  type ScreenRect,
  type ScreenShot,
  type ScreenTree,
} from "../screenControl";
import { parseSky } from "../sky";
import type { AnnotationMark, AnnotationTarget } from "./annotations";
import {
  LineParser,
  normalizeKey,
  parseCommands,
  parseCombo,
  parseSpokenCommands,
  type LiveCommand,
  type ParsedLine,
  type RejectedCommand,
  type SpokenStep,
} from "./commands";
import { ALL_DRAW_VERBS, DrawBudget, baseVerb as drawBaseVerb, type DrawCommand } from "./draw";
import { InstantError, matchInstant, planInstant } from "./instant";
import { parseRoutinePhrase } from "./schedule";
import {
  describeElements,
  elementTable,
  findTarget,
  gridPoint,
  targetsFromTree,
  type LiveTarget,
} from "./labels";
import { annotateOnScreen, clearAnnotations, hideAnnotations, nextMarkId } from "./overlay";
import {
  buildCommandContext,
  buildCommandSystem,
} from "./prompts";
import {
  DENY_TEXT,
  guideIntent,
  isInputAction,
  isRestrictedApp,
  needsReview,
  needsRiskCheck,
  riskLevel,
  ruleCheck,
  validateAppName,
  type GateCommand,
  type LiveMode,
} from "./safety";
import { isStopPhrase, normalizeSpoken } from "./speech";

/* ------------------------------------------------------------------ *\
 * Public state
\* ------------------------------------------------------------------ */

export type LivePhase = "idle" | "listening" | "thinking" | "working" | "approval";

export type LiveAction =
  | "open"
  | "click"
  | "doubleClick"
  | "rightClick"
  | "move"
  | "drag"
  | "scroll"
  | "type"
  | "key"
  | "hold"
  | "release"
  | "point"
  | "circle"
  | "box"
  | "arrow"
  | "note"
  | "clear"
  | "wait"
  | "ask"
  | "done";

export type EntryKind = "heard" | "plan" | "mark" | "action" | "review" | "done" | "error" | "info" | "say";

export interface LiveEntry {
  id: string;
  at: number;
  kind: EntryKind;
  text: string;
  detail?: string;
  ms?: number;
}

export interface LiveApproval {
  id: string;
  summary: string;
  detail: string;
  reason: string;
  raw: string;
  intent?: LiveIntent;
}

export interface LiveStep {
  observe: number;
  plan: number;
  act: number;
}

export interface LiveTask {
  id: number;
  text: string;
  active: boolean;
  done: boolean;
}

export interface LiveOutcome {
  status: "ok" | "error" | "paused";
  reply: string;
}

export interface LiveStartOptions {
  spoken?: boolean;
  routine?: { name: string; askFirst: boolean };
}

export interface LiveState {
  phase: LivePhase;
  mode: LiveMode;
  dryRun: boolean;
  speak: boolean;
  wake: boolean;
  active: boolean;
  goal: string;
  partial: string;
  entries: LiveEntry[];
  steps: LiveStep[];
  tasks: LiveTask[];
  held: string[];
  approval: LiveApproval | null;
  reply: string | null;
  error: string | null;
  startedAt: number | null;
  totalMs: number | null;
}

export interface LivePrefs {
  mode: LiveMode;
  dryRun: boolean;
  speak: boolean;
  wake: boolean;
}

/** A landed target in global screen points. x and y are the top-left corner. */
export interface IntentStart {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LiveIntent {
  action: LiveAction;
  text: string;
  reason: string;
  start?: IntentStart;
  end?: { x: number; y: number };
  submit?: boolean;
}

/* ------------------------------------------------------------------ *\
 * Store and saved preferences
\* ------------------------------------------------------------------ */

const PREF_KEY = "lantas.live.prefs.v1";
const LOG_KEY = "lantas.live.log.v1";
const DEFAULT_PREFS: LivePrefs = { mode: "assist", dryRun: false, speak: true, wake: false };

function loadPrefs(): LivePrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<LivePrefs>;
    const mode: LiveMode =
      parsed.mode === "guide" || parsed.mode === "assist" || parsed.mode === "review"
        ? parsed.mode
        : DEFAULT_PREFS.mode;
    return {
      mode,
      dryRun: Boolean(parsed.dryRun),
      speak: parsed.speak !== false,
      wake: Boolean(parsed.wake),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

const prefs: LivePrefs = loadPrefs();

function savePrefs(): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    /* private mode */
  }
}

const ENTRY_KINDS: EntryKind[] = ["heard", "plan", "mark", "action", "review", "done", "error", "info", "say"];

function loadLog(): Partial<Pick<LiveState, "entries" | "reply" | "goal">> {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { entries?: unknown; reply?: unknown; goal?: unknown };
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries
          .filter((entry): entry is LiveEntry => {
            if (!entry || typeof entry !== "object") return false;
            const record = entry as Record<string, unknown>;
            return (
              typeof record.id === "string" &&
              typeof record.text === "string" &&
              ENTRY_KINDS.includes(record.kind as EntryKind)
            );
          })
          .slice(-60)
      : [];
    return {
      entries,
      reply: typeof parsed.reply === "string" ? parsed.reply : null,
      goal: typeof parsed.goal === "string" ? parsed.goal : "",
    };
  } catch {
    return {};
  }
}

function persistLog(): void {
  try {
    localStorage.setItem(
      LOG_KEY,
      JSON.stringify({ entries: state.entries.slice(-40), reply: state.reply, goal: state.goal, at: Date.now() }),
    );
  } catch {
    /* private mode */
  }
}

let state: LiveState = {
  phase: "idle",
  mode: prefs.mode,
  dryRun: prefs.dryRun,
  speak: prefs.speak,
  wake: prefs.wake,
  active: false,
  goal: "",
  partial: "",
  entries: [],
  steps: [],
  tasks: [],
  held: [],
  approval: null,
  reply: null,
  error: null,
  startedAt: null,
  totalMs: null,
  ...loadLog(),
};

const listeners = new Set<() => void>();

function setState(patch: Partial<LiveState>): void {
  state = { ...state, ...patch };
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      /* a detached view */
    }
  }
}

export function subscribeLive(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLiveState(): LiveState {
  return state;
}

export function readLivePrefs(): LivePrefs {
  return { ...prefs };
}

function updatePrefs(patch: Partial<LivePrefs>): void {
  Object.assign(prefs, patch);
  savePrefs();
  setState({ mode: prefs.mode, dryRun: prefs.dryRun, speak: prefs.speak, wake: prefs.wake });
}

export function setLiveMode(mode: LiveMode): void {
  updatePrefs({ mode });
}

export function setLiveDryRun(dryRun: boolean): void {
  updatePrefs({ dryRun });
}

export function setLiveSpeak(speak: boolean): void {
  const was = prefs.speak;
  updatePrefs({ speak });
  if (was && !speak) void stopSpeaking();
}

export function setLiveWake(wake: boolean): void {
  updatePrefs({ wake });
}

/** Called by the Live tab while the microphone listens. */
export function setLiveListening(listening: boolean, partial = ""): void {
  if (listening) {
    if (state.active) return;
    setState({ phase: "listening", partial, error: null });
    return;
  }
  if (state.phase === "listening") setState({ phase: "idle", partial: "" });
}

/** Live dictation words, shown while the user speaks. */
export function setLivePartial(partial: string): void {
  if (state.phase === "listening") setState({ partial });
}

/* ------------------------------------------------------------------ *\
 * Small helpers
\* ------------------------------------------------------------------ */

let seq = 0;

function uid(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}

function shorten(text: string, limit: number): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, Math.max(1, limit - 1))}…` : clean;
}

function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error ?? "Something went wrong.");
}

let heldLabels: string[] = [];

function parseHoldSpec(
  raw: string,
): { kind: "mouse"; button: string } | { kind: "key"; key: string } | { kind: "all" } {
  const text = String(raw ?? "").trim().toLowerCase();
  if (text === "all" || text === "everything") return { kind: "all" };
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts[0] === "mouse") {
    const button = parts.length > 1 ? parts[1] : "left";
    if (button !== "left" && button !== "right" && button !== "middle") {
      throw new Error("The mouse button must be left, right or middle.");
    }
    return { kind: "mouse", button };
  }
  if (parts.length === 1) {
    const key = normalizeKey(parts[0]);
    if (key) return { kind: "key", key };
  }
  throw new Error(`“${shorten(raw, 40)}” is not a key, a mouse button or all.`);
}

/** Holds or releases one key or mouse button, matching Freefall's HeldState. */
async function applyHold(pressed: boolean, rawSpec: string): Promise<string> {
  const parsed = parseHoldSpec(rawSpec);
  if (parsed.kind === "all") {
    if (pressed) throw new Error("Choose a key or mouse button to hold, such as hold cmd or hold mouse.");
    await releaseScreenInput();
    heldLabels = [];
    setState({ held: [] });
    return "Released all held keys and mouse buttons";
  }
  if (parsed.kind === "mouse") {
    if (pressed) {
      await holdScreenMouse(parsed.button);
      const label = `mouse ${parsed.button}`;
      if (!heldLabels.includes(label)) heldLabels.push(label);
      setState({ held: [...heldLabels] });
      return `Held the ${parsed.button} mouse button`;
    }
    await releaseScreenMouse();
    heldLabels = heldLabels.filter((label) => !label.startsWith("mouse "));
    setState({ held: [...heldLabels] });
    return "Released the mouse button";
  }
  if (pressed) {
    await holdScreenKey(parsed.key);
    if (!heldLabels.includes(parsed.key)) heldLabels.push(parsed.key);
    setState({ held: [...heldLabels] });
    return `Held ${parsed.key}`;
  }
  await releaseScreenKey(parsed.key);
  heldLabels = heldLabels.filter((label) => label !== parsed.key);
  setState({ held: [...heldLabels] });
  return `Released ${parsed.key}`;
}

async function releaseHeld(): Promise<void> {
  heldLabels = [];
  try {
    await releaseScreenInput();
  } catch {
    /* not in the desktop app */
  }
  if (state.held.length) setState({ held: [] });
}

function routinePaused(run: RunContext, summary: string): boolean {
  if (!run.routine || !run.routine.askFirst) return false;
  finish(
    run,
    `Routine paused: ${shorten(summary, 100)} needs your approval. Run it yourself, or turn off “Ask before changes” for this routine.`,
    "info",
    "paused",
  );
  return true;
}

function isRoutineHeadless(run: RunContext): boolean {
  return Boolean(run.routine && !run.routine.askFirst);
}

function addEntry(kind: EntryKind, text: string, extra?: { detail?: string; ms?: number }): void {
  const entry: LiveEntry = {
    id: uid("e"),
    at: Date.now(),
    kind,
    text: shorten(text, 400),
  };
  if (extra?.detail) entry.detail = shorten(extra.detail, 500);
  if (extra?.ms !== undefined && Number.isFinite(extra.ms)) entry.ms = Math.max(0, Math.round(extra.ms));
  setState({ entries: [...state.entries.slice(-79), entry] });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

function liveNorm(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/* ------------------------------------------------------------------ *\
 * Speech output
\* ------------------------------------------------------------------ */

function speechLine(text: string): string {
  const clean = String(text ?? "")
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 220) return clean;
  const cut = clean.slice(0, 220);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return stop > 60 ? cut.slice(0, stop + 1) : `${cut}…`;
}

async function speakReply(text: string): Promise<void> {
  if (!prefs.speak || !text.trim()) return;
  try {
    const { liveSpeechSay } = await import("../native");
    await liveSpeechSay(speechLine(text));
  } catch {
    /* spoken replies are optional */
  }
}

/** Stops a spoken reply in progress. */
export async function stopSpeaking(): Promise<void> {
  try {
    const { liveSpeechStopSpeaking } = await import("../native");
    await liveSpeechStopSpeaking();
  } catch {
    /* not in the desktop app */
  }
}

/* ------------------------------------------------------------------ *\
 * Model and image helpers
\* ------------------------------------------------------------------ */

interface LiveModel {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  label: string;
  vision: boolean;
}

function resolveModel(): LiveModel | string {
  const settings = readSettings();
  if (!settings) return "Open Lantas and connect a model in Settings first.";
  const configured = settings.providers ?? ({} as Record<ProviderId, ProviderConfig>);
  const ids = Object.keys(configured) as ProviderId[];
  const order: ProviderId[] = [
    settings.defaultProvider,
    ...ids.filter((id) => id !== settings.defaultProvider),
  ];
  for (const id of order) {
    if (!id) continue;
    const config = configured[id];
    if (!config || config.enabled === false) continue;
    try {
      if (!isConfigured(id, config)) continue;
    } catch {
      continue;
    }
    const meta = getProvider(id);
    if (!meta) continue;
    const model =
      id === settings.defaultProvider && settings.defaultModel && settings.defaultModel.trim()
        ? settings.defaultModel.trim()
        : config.models?.[0] || meta.models?.[0] || settings.defaultModel || "";
    if (!model) continue;
    return {
      provider: id,
      config,
      model,
      label: `${meta.name} · ${prettyModel(model)}`,
      vision: canSeeImages(id, model),
    };
  }
  return "Connect a model in Settings to use Lantas Live.";
}

/** Name of the model Live will use, for the pane header. Empty when none. */
export function liveModelLabel(): string {
  const model = resolveModel();
  return typeof model === "string" ? "" : model.label;
}

async function complete(
  model: LiveModel,
  system: string,
  messages: ChatTurn[],
  signal: AbortSignal,
): Promise<string> {
  let out = "";
  let reasoning = "";
  await streamChat({
    provider: model.provider,
    config: model.config,
    model: model.model,
    system,
    messages,
    signal,
    onDelta: (text) => {
      out += text;
    },
    onReasoning: (text) => {
      reasoning += text;
    },
  });
  return out.trim() || reasoning.trim();
}

function shotImage(shot: ScreenShot | null): ChatImage | null {
  if (!shot?.image) return null;
  const match = /^data:([^;]+);base64,(.*)$/s.exec(shot.image);
  if (!match) return null;
  return { mime: match[1] || "image/jpeg", data: match[2] };
}

/* ------------------------------------------------------------------ *\
 * Screen reading
\* ------------------------------------------------------------------ */

interface Observed {
  tree: ScreenTree | null;
  targets: LiveTarget[];
  signature: string;
  restricted: string | null;
}

function sceneSignature(tree: ScreenTree | null, targets: LiveTarget[]): string {
  if (!tree) return "none";
  const parts = [
    tree.app ?? "",
    tree.window ?? "",
    ...targets
      .slice(0, 24)
      .map((target) => `${target.label}@${Math.round(target.x)},${Math.round(target.y)}`),
  ];
  return parts.join("|").slice(0, 600);
}

async function readScreen(): Promise<ScreenRect> {
  const info = await screenInfo().catch(() => null);
  if (!info || !(Number(info.width) > 1) || !(Number(info.height) > 1)) {
    throw new Error(
      "Lantas cannot read the display. Check Screen Recording in Settings and try again.",
    );
  }
  return { x: info.x, y: info.y, width: info.width, height: info.height };
}

/**
 * Reads the front window. When Lantas itself is in front (the notch or the
 * main window took focus), it brings back the last other app so Live acts on
 * the screen the user was looking at.
 */
async function observe(run: RunContext): Promise<Observed | null> {
  let tree: ScreenTree | null = await readScreenTree().catch(() => null);
  if (activeRun !== run) return null;
  if (tree?.app && liveNorm(tree.app) === "lantas") {
    try {
      const desktop = await readDesktop();
      if (activeRun !== run) return null;
      const other = desktop.windows.find(
        (window) => window.app && liveNorm(window.app) !== "lantas" && !isRestrictedApp(window.app),
      );
      if (other) {
        await focusScreenApp(other.app, other.title || undefined);
        await sleep(260, run.controller.signal);
        if (activeRun !== run) return null;
        tree = await readScreenTree().catch(() => null);
        if (activeRun !== run) return null;
      }
    } catch {
      /* keep the tree we already have */
    }
  }
  const targets = targetsFromTree(tree);
  let restricted: string | null = null;
  if (tree?.app && isRestrictedApp(tree.app)) restricted = tree.app;
  return { tree, targets, signature: sceneSignature(tree, targets), restricted };
}

/* ------------------------------------------------------------------ *\
 * Intents: what a step means, resolved to the screen
\* ------------------------------------------------------------------ */

function centerOf(start: IntentStart): { x: number; y: number } {
  return { x: start.x + start.w / 2, y: start.y + start.h / 2 };
}

function locate(
  targetId: number,
  x: number,
  y: number,
  targets: LiveTarget[],
  screen: ScreenRect,
  required: boolean,
): IntentStart | undefined {
  if (Number.isFinite(targetId) && targetId > 0) {
    const target = targets.find((item) => item.id === targetId);
    if (!target) {
      throw new Error(
        `Label ${targetId} is not on screen now. Use a current label id, or x and y on the 0 to 1000 grid.`,
      );
    }
    return { label: target.label, x: target.x, y: target.y, w: target.w, h: target.h };
  }
  if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0) {
    if (x > 1000 || y > 1000) throw new Error("x and y must be on the 0 to 1000 grid.");
    const point = gridPoint(x, y, screen);
    return { label: "", x: point.x - 8, y: point.y - 8, w: 16, h: 16 };
  }
  if (required) {
    throw new Error("Choose a visible label id in target, or give x and y on the 0 to 1000 grid.");
  }
  return undefined;
}

function chordFrom(text: string): { key: string; modifiers: string[]; chord: string } {
  const parts = parseCombo(text);
  if (!parts || parts.length === 0) {
    throw new Error(`“${shorten(text, 40)}” is not a key shortcut. Use command+f style combinations.`);
  }
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1);
  return { key, modifiers, chord: parts.join("+") };
}

interface ModelStep {
  action: LiveAction;
  text: string;
  target: number;
  x: number;
  y: number;
  endX: number;
  endY: number;
  reason: string;
  submit?: boolean;
}

function resolveModelStep(step: ModelStep, targets: LiveTarget[], screen: ScreenRect): LiveIntent {
  const reason = step.reason.trim();
  const action = step.action;
  const text = step.text.trim();
  const targetId = Number.isFinite(step.target) ? step.target : -1;
  const x = Number.isFinite(step.x) ? step.x : -1;
  const y = Number.isFinite(step.y) ? step.y : -1;
  const endX = Number.isFinite(step.endX) ? step.endX : -1;
  const endY = Number.isFinite(step.endY) ? step.endY : -1;

  switch (action) {
    case "done":
      return { action, text: shorten(text || reason || "Done.", 600), reason };
    case "ask":
      return { action, text: shorten(text || "I need one more detail to continue.", 400), reason };
    case "wait":
      return { action, text: "", reason };
    case "clear":
      return { action, text: "", reason };
    case "note": {
      if (!text) throw new Error("A note needs short text to show.");
      return { action, text: shorten(text, 240), reason };
    }
    case "open": {
      const problem = validateAppName(text);
      if (problem) throw new Error(problem);
      return { action, text, reason };
    }
    case "type": {
      const body = step.text;
      if (!body.trim()) throw new Error("Choose the text to type.");
      if (body.length > 4000) throw new Error("That text is too long to type in one step.");
      if (DENY_TEXT.test(body)) {
        throw new Error("I won't type a destructive shell command. Ask the user to run it themselves.");
      }
      const start = locate(targetId, x, y, targets, screen, false);
      return { action, text: body, reason, start, submit: false };
    }
    case "key": {
      const chord = chordFrom(text);
      return { action, text: chord.chord, reason };
    }
    case "hold": {
      if (!text) throw new Error("A hold needs a key or mouse button, such as cmd or mouse left.");
      parseHoldSpec(text);
      return { action, text, reason };
    }
    case "release": {
      const spec = text || "all";
      parseHoldSpec(spec);
      return { action, text: spec, reason };
    }
    case "scroll": {
      const direction = text.toLowerCase();
      if (!["up", "down", "left", "right"].includes(direction)) {
        throw new Error("A scroll needs a direction: up, down, left or right.");
      }
      const start = locate(targetId, x, y, targets, screen, false);
      return { action, text: direction, reason, start };
    }
    case "click":
    case "doubleClick":
    case "rightClick":
    case "move":
    case "point":
    case "circle":
    case "box": {
      const start = locate(targetId, x, y, targets, screen, true);
      return { action, text: text, reason, start };
    }
    case "drag":
    case "arrow": {
      const start = locate(targetId, x, y, targets, screen, true);
      if (!(endX >= 0 && endY >= 0)) {
        throw new Error("A drag or arrow needs endX and endY on the 0 to 1000 grid.");
      }
      if (endX > 1000 || endY > 1000) throw new Error("endX and endY must be on the 0 to 1000 grid.");
      const end = gridPoint(endX, endY, screen);
      return { action, text, reason, start, end };
    }
    default:
      throw new Error(`“${String(action)}” is not an action I can run.`);
  }
}

/* ------------------------------------------------------------------ *\
 * Reading the model's reply: JSON first, UI-TARS text second
\* ------------------------------------------------------------------ */

const ACTION_ALIASES: Record<string, LiveAction> = {
  click: "click",
  left_click: "click",
  leftclick: "click",
  doubleclick: "doubleClick",
  double_click: "doubleClick",
  left_double: "doubleClick",
  double: "doubleClick",
  rightclick: "rightClick",
  right_click: "rightClick",
  right_single: "rightClick",
  move: "move",
  mousemove: "move",
  hover: "move",
  drag: "drag",
  scroll: "scroll",
  type: "type",
  write: "type",
  input: "type",
  hotkey: "key",
  press: "key",
  key: "key",
  shortcut: "key",
  hold: "hold",
  key_down: "hold",
  keydown: "hold",
  hold_key: "hold",
  mouse_down: "hold",
  mousedown: "hold",
  release: "release",
  key_up: "release",
  keyup: "release",
  release_key: "release",
  mouse_up: "release",
  mouseup: "release",
  point: "point",
  circle: "circle",
  box: "box",
  highlight: "box",
  arrow: "arrow",
  note: "note",
  clear: "clear",
  wait: "wait",
  ask: "ask",
  done: "done",
  finish: "done",
  finished: "done",
  open: "open",
};

function extractJsonObject(text: string): Record<string, unknown> | null {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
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
      if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, index + 1)) as unknown;
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed as Record<string, unknown>;
            }
          } catch {
            /* try the next opening brace */
          }
          break;
        }
      }
    }
  }
  return null;
}

function numberField(record: Record<string, unknown>, name: string): number {
  const value = record[name];
  if (value === undefined || value === null || value === "" || value === "none" || value === "null") return -1;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : -1;
}

function normalizeModelStep(record: Record<string, unknown>): ModelStep | null {
  const rawAction = String(record.action ?? "").trim();
  const action = ACTION_ALIASES[rawAction] ?? ACTION_ALIASES[rawAction.toLowerCase()];
  if (!action) return null;
  let text = "";
  if (typeof record.text === "string") text = record.text;
  else if (record.text !== undefined && record.text !== null && typeof record.text !== "object") {
    text = String(record.text);
  }
  if (action === "key") {
    if (Array.isArray(record.keys)) text = record.keys.map(String).join(" ");
    else if (!text && typeof record.key === "string") text = record.key;
  }
  if (action === "hold" || action === "release") {
    if (!text && typeof record.key === "string") text = record.key;
    if (!text && typeof record.button === "string") text = `mouse ${record.button}`;
    if (!text && action === "release" && record.all === true) text = "all";
  }
  const cleaned = action === "type" ? text : text.trim();
  const reason =
    typeof record.reason === "string"
      ? record.reason.trim()
      : typeof record.thought === "string"
        ? record.thought.trim()
        : "";
  return {
    action,
    text: cleaned,
    target: numberField(record, "target"),
    x: numberField(record, "x"),
    y: numberField(record, "y"),
    endX: numberField(record, "endX"),
    endY: numberField(record, "endY"),
    reason: reason.slice(0, 300),
  };
}

/** Reads a UI-TARS style reply, such as `Action: click(start_box='<|box_start|>(500,200)<|box_end|>')`. */
function uiTarsFallback(text: string): ModelStep | null {
  const thought = /(?:Thought|Reason|Reasoning)\s*:\s*([^\n]+)/i.exec(text);
  const actionLine = /Action\s*:\s*([^\n]+)/i.exec(text);
  const source = actionLine ? actionLine[1].trim() : text;
  const parsed = parseSky(source);
  if (!parsed.actions.length) return null;
  const first = parsed.actions[0];
  const grid = (value: number | undefined): number => {
    if (value === undefined || !Number.isFinite(value)) return -1;
    if (value >= 0 && value <= 1) return Math.round(value * 1000);
    return Math.round(value);
  };
  const reason = thought ? thought[1].trim().slice(0, 300) : "";
  const base = { target: -1, x: -1, y: -1, endX: -1, endY: -1, text: "", reason };
  switch (first.kind) {
    case "click":
      return {
        ...base,
        action: first.count >= 2 ? "doubleClick" : first.button === "right" ? "rightClick" : "click",
        x: grid(first.x),
        y: grid(first.y),
      };
    case "type":
      return { ...base, action: "type", text: first.text, submit: first.submit };
    case "key":
      return { ...base, action: "key", text: [...first.modifiers, first.key].join("+") };
    case "scroll": {
      let direction = "down";
      if (Math.abs(first.dx) > Math.abs(first.dy)) direction = first.dx > 0 ? "right" : "left";
      else direction = first.dy >= 0 ? "down" : "up";
      return { ...base, action: "scroll", text: direction, x: grid(first.x), y: grid(first.y) };
    }
    case "drag":
      return {
        ...base,
        action: "drag",
        x: grid(first.from.x),
        y: grid(first.from.y),
        endX: grid(first.to.x),
        endY: grid(first.to.y),
      };
    case "wait":
      return { ...base, action: "wait" };
    case "finished":
      return { ...base, action: "done", text: reason || "Done." };
    case "call_user":
      return {
        ...base,
        action: "ask",
        text: thought ? thought[1].trim().slice(0, 400) : "I need more information to continue.",
      };
    default:
      return null;
  }
}

function parseModelStep(raw: string): ModelStep | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const json = extractJsonObject(text);
  if (json) {
    const direct = normalizeModelStep(json);
    if (direct) return direct;
    const nested = json.step;
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const inner = normalizeModelStep(nested as Record<string, unknown>);
      if (inner) return inner;
    }
  }
  return uiTarsFallback(text);
}

/* ------------------------------------------------------------------ *\
 * Step summaries and annotations
\* ------------------------------------------------------------------ */

export function intentSummary(intent: LiveIntent): string {
  const where = intent.start?.label ? `“${shorten(intent.start.label, 40)}”` : "";
  switch (intent.action) {
    case "open":
      return `Open ${shorten(intent.text, 40)}`;
    case "click":
      return where ? `Click ${where}` : "Click";
    case "doubleClick":
      return where ? `Double-click ${where}` : "Double-click";
    case "rightClick":
      return where ? `Right-click ${where}` : "Right-click";
    case "move":
      return where ? `Move to ${where}` : "Move the pointer";
    case "drag":
      return where ? `Drag ${where}` : "Drag";
    case "scroll":
      return `Scroll ${intent.text}`;
    case "type":
      return `Type “${shorten(intent.text, 48)}”`;
    case "key":
      return `Press ${intent.text}`;
    case "hold":
      return `Hold ${intent.text || "a key"}`;
    case "release":
      return `Release ${intent.text || "all"}`;
    case "point":
      return where ? `Point at ${where}` : "Point at the screen";
    case "circle":
      return where ? `Circle ${where}` : "Circle";
    case "box":
      return where ? `Box ${where}` : "Box";
    case "arrow":
      return "Arrow";
    case "note":
      return `Note: ${shorten(intent.text, 60)}`;
    case "clear":
      return "Clear marks";
    case "wait":
      return "Wait for the screen";
    case "ask":
      return shorten(intent.text || "Ask the user", 80);
    case "done":
      return "Finish";
    default:
      return String(intent.action);
  }
}

function fractionTarget(start: IntentStart, screen: ScreenRect): AnnotationTarget {
  const width = Math.max(1, screen.width);
  const height = Math.max(1, screen.height);
  const point = centerOf(start);
  return {
    x: (point.x - screen.x) / width,
    y: (point.y - screen.y) / height,
    w: start.w / width,
    h: start.h / height,
    ...(start.label ? { label: start.label.slice(0, 60) } : {}),
  };
}

function fractionPoint(point: { x: number; y: number }, screen: ScreenRect): AnnotationTarget {
  return {
    x: (point.x - screen.x) / Math.max(1, screen.width),
    y: (point.y - screen.y) / Math.max(1, screen.height),
  };
}

async function annotateIntent(intent: LiveIntent, screen: ScreenRect, review: boolean): Promise<void> {
  const start = intent.start ? fractionTarget(intent.start, screen) : undefined;
  const end = intent.end ? fractionPoint(intent.end, screen) : undefined;
  const caption = intent.text.trim();
  const mark = (kind: AnnotationMark["kind"], text?: string, useEnd = false): AnnotationMark => ({
    id: nextMarkId(),
    kind,
    ...(start ? { start } : {}),
    ...(useEnd && end ? { end } : {}),
    ...(text ? { text: shorten(text, 80) } : {}),
    ...(review ? { review: true } : {}),
  });
  let marks: AnnotationMark[] = [];
  switch (intent.action) {
    case "note":
      marks = [mark("note", caption || intent.reason || "Note")];
      break;
    case "circle":
      marks = [mark("circle", caption || intentSummary(intent))];
      break;
    case "box":
      marks = [mark("box", caption || intentSummary(intent))];
      break;
    case "point":
      marks = [mark("point", caption || intentSummary(intent))];
      break;
    case "arrow":
      marks = [mark("arrow", caption || intentSummary(intent), true)];
      break;
    default:
      if (review && intent.start) {
        marks = intent.action === "drag" ? [mark("arrow", undefined, true)] : [mark("circle")];
      } else if (
        intent.start &&
        intent.action !== "move" &&
        intent.action !== "scroll" &&
        intent.action !== "wait" &&
        intent.action !== "key"
      ) {
        marks = [mark("circle", review ? undefined : intentSummary(intent))];
      }
  }
  if (marks.length) await annotateOnScreen(marks);
}

/* ------------------------------------------------------------------ *\
 * Performing one intent
\* ------------------------------------------------------------------ */

async function pressKeyChord(chordText: string): Promise<void> {
  const chord = chordFrom(chordText);
  await pressScreenKey(chord.key, chord.modifiers);
}

async function performIntent(intent: LiveIntent, screen: ScreenRect): Promise<void> {
  const point = intent.start ? centerOf(intent.start) : null;
  const label = intent.start?.label || "";
  switch (intent.action) {
    case "clear":
      await clearAnnotations();
      return;
    case "point":
    case "circle":
    case "box":
    case "arrow":
    case "note":
      if (point) await showScreenCursor(point, { label });
      return;
    case "open":
      await openScreenTarget("", { app: intent.text });
      return;
    case "move":
      if (!point) throw new Error("Move needs a target.");
      await moveScreenPointer(point.x, point.y);
      await showScreenCursor(point, { label });
      return;
    case "click":
      if (!point) throw new Error("Click needs a target.");
      await showScreenCursor(point, { label, down: true });
      await clickScreen(point.x, point.y, "left", 1);
      return;
    case "doubleClick":
      if (!point) throw new Error("Double-click needs a target.");
      await showScreenCursor(point, { label, down: true });
      await clickScreen(point.x, point.y, "left", 2);
      return;
    case "rightClick":
      if (!point) throw new Error("Right-click needs a target.");
      await showScreenCursor(point, { label, down: true });
      await clickScreen(point.x, point.y, "right", 1);
      return;
    case "drag": {
      if (!point || !intent.end) throw new Error("A drag needs a start and an end point.");
      await showScreenCursor(point, { label, down: true });
      await dragScreen(point.x, point.y, intent.end.x, intent.end.y);
      return;
    }
    case "scroll": {
      const at = point ?? { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
      await moveScreenPointer(at.x, at.y);
      await showScreenCursor(at, { key: "↕", label: `Scroll ${intent.text}` });
      const amount = 520;
      const dx = intent.text === "left" ? -amount : intent.text === "right" ? amount : 0;
      const dy = intent.text === "up" ? -amount : intent.text === "down" ? amount : 0;
      await scrollScreen(dx, dy);
      return;
    }
    case "type": {
      if (DENY_TEXT.test(intent.text)) {
        throw new Error("I won't type a destructive shell command. Ask the user to run it themselves.");
      }
      const lines = intent.text.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        if (index > 0) await pressScreenKey("return", []);
        if (lines[index]) await typeScreenText(lines[index]);
      }
      if (intent.submit) await pressScreenKey("return", []);
      return;
    }
    case "key":
      await pressKeyChord(intent.text);
      return;
    case "hold":
      await applyHold(true, intent.text);
      return;
    case "release":
      await applyHold(false, intent.text || "all");
      return;
    case "wait":
      await sleep(750);
      return;
    default:
      throw new Error(`“${String(intent.action)}” is not an action I can run.`);
  }
}

/* ------------------------------------------------------------------ *\
 * Runs, approvals and finishing
\* ------------------------------------------------------------------ */

interface RunContext {
  id: number;
  controller: AbortController;
  spoken: boolean;
  startedAt: number;
  steps: LiveStep[];
  routine?: { name: string; askFirst: boolean };
  outcome?: LiveOutcome;
}

let runSeq = 0;
let activeRun: RunContext | null = null;
let lastScroll: { t: number; dx: number; dy: number } | null = null;
let approvalResolver: ((allowed: boolean) => void) | null = null;

function finish(
  run: RunContext,
  reply: string,
  kind: "done" | "error" | "info",
  outcome: LiveOutcome["status"] = kind === "error" ? "error" : "ok",
): void {
  if (activeRun !== run) return;
  activeRun = null;
  run.outcome = { status: outcome, reply };
  const totalMs = Date.now() - run.startedAt;
  setState({
    active: false,
    phase: "idle",
    approval: null,
    partial: "",
    held: [],
    reply,
    error: kind === "error" ? reply : null,
    totalMs,
    steps: [...run.steps],
  });
  addEntry(kind === "error" ? "error" : kind === "done" ? "done" : "info", reply);
  persistLog();
  void hideScreenCursor().catch(() => {});
  void releaseHeld();
  if (prefs.speak) void speakReply(reply);
}

function requestApproval(run: RunContext, intent: LiveIntent, reason: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (activeRun !== run) {
      resolve(false);
      return;
    }
    const id = uid("approval");
    approvalResolver = (allowed: boolean) => resolve(allowed);
    const detail =
      intent.action === "type"
        ? `Text: “${shorten(intent.text, 180)}”`
        : intent.action === "key"
          ? `Shortcut: ${intent.text}`
          : intent.action === "open"
            ? `App: ${intent.text}`
            : intent.start?.label
              ? `Target: “${intent.start.label}”`
              : "";
    setState({
      phase: "approval",
      approval: {
        id,
        summary: intentSummary(intent),
        detail,
        reason: shorten(reason || "This step changes your screen. Allow it once?", 220),
        raw: shorten(intent.text, 200),
        intent,
      },
    });
    addEntry("review", `Waiting for approval: ${intentSummary(intent)}`, {
      detail: reason || undefined,
    });
  });
}

function requestLineApproval(run: RunContext, cmd: LiveCommand, reason: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (activeRun !== run) {
      resolve(false);
      return;
    }
    const id = uid("approval");
    approvalResolver = (allowed: boolean) => resolve(allowed);
    setState({
      phase: "approval",
      approval: {
        id,
        summary: shorten(cmd.raw, 100),
        detail: `Command: ${shorten(cmd.raw, 180)}`,
        reason: shorten(reason, 220),
        raw: shorten(cmd.raw, 300),
      },
    });
    addEntry("review", `Waiting for approval: ${shorten(cmd.raw, 100)}`, { detail: reason });
  });
}

/** The user answered the approval card. */
export function resolveLiveApproval(id: string, allowed: boolean): void {
  if (!state.approval || state.approval.id !== id) return;
  const resolver = approvalResolver;
  approvalResolver = null;
  setState({ approval: null, phase: activeRun ? "working" : "idle" });
  addEntry("info", allowed ? "Allowed once." : "Cancelled by you.");
  resolver?.(allowed);
}

/** Stops the current run, dictation and spoken reply. The user stays in control. */
export function stopLive(message = "Stopped. You're in control."): void {
  const run = activeRun;
  if (!run && !state.active && state.phase === "idle") {
    void releaseHeld();
    void stopSpeaking();
    return;
  }
  activeRun = null;
  const resolver = approvalResolver;
  approvalResolver = null;
  if (run) {
    run.controller.abort();
    run.outcome = { status: "paused", reply: message };
  }
  resolver?.(false);
  void hideScreenCursor().catch(() => {});
  void releaseHeld();
  void stopSpeaking();
  const totalMs = run ? Date.now() - run.startedAt : state.totalMs;
  setState({
    active: false,
    phase: "idle",
    approval: null,
    partial: "",
    held: [],
    error: null,
    reply: message,
    totalMs,
  });
  addEntry("info", message);
  persistLog();
}

async function cancelQuietly(): Promise<void> {
  const run = activeRun;
  activeRun = null;
  const resolver = approvalResolver;
  approvalResolver = null;
  if (run) {
    run.controller.abort();
    run.outcome = { status: "paused", reply: "Stopped." };
  }
  resolver?.(false);
  await releaseHeld();
}

/* ------------------------------------------------------------------ *\
 * Direct commands: Freefall line language
\* ------------------------------------------------------------------ */

function fractionRectFromPx(
  x: number,
  y: number,
  w: number,
  h: number,
  screen: ScreenRect,
): AnnotationTarget {
  return {
    x: (x - screen.x + w / 2) / Math.max(1, screen.width),
    y: (y - screen.y + h / 2) / Math.max(1, screen.height),
    w: w / Math.max(1, screen.width),
    h: h / Math.max(1, screen.height),
  };
}

function fractionFromPx(x: number, y: number, screen: ScreenRect): AnnotationTarget {
  return {
    x: (screen.x + x - screen.x) / Math.max(1, screen.width),
    y: (screen.y + y - screen.y) / Math.max(1, screen.height),
  };
}

function isLiveCommand(line: ParsedLine): line is LiveCommand {
  return (line as LiveCommand).verb !== undefined;
}

function elementLabelOf(cmd: LiveCommand): string {
  const el = cmd.args.element as Record<string, any> | undefined;
  if (!el) return "";
  const title = String(el.title ?? el.label ?? "");
  return title ? `${String(el.role ?? "element")} “${title}”` : String(el.role ?? "element");
}

function elementGlobalRect(
  cmd: LiveCommand,
  screen: ScreenRect,
): { x: number; y: number; w: number; h: number; label: string } | null {
  const el = cmd.args.element as Record<string, any> | undefined;
  if (!el) return null;
  const target = el.target as { x?: number; y?: number; w?: number; h?: number; label?: string } | undefined;
  if (target && Number.isFinite(Number(target.x))) {
    return {
      x: Number(target.x),
      y: Number(target.y),
      w: Math.max(2, Number(target.w)),
      h: Math.max(2, Number(target.h)),
      label: String(target.label ?? el.title ?? el.label ?? ""),
    };
  }
  const w = Math.max(2, Number(el.w ?? 16));
  const h = Math.max(2, Number(el.h ?? 16));
  return {
    x: screen.x + Number(el.x ?? 0) - w / 2,
    y: screen.y + Number(el.y ?? 0) - h / 2,
    w,
    h,
    label: String(el.title ?? el.label ?? ""),
  };
}

interface LineRunState {
  notes: string[];
  tasks: LiveTask[];
  nextTaskId: number;
  lastSay: string;
  confirmed: string[];
  marks: AnnotationMark[];
  drawBudget: DrawBudget;
  ran: number;
  lastWasInput: boolean;
  finished: boolean;
}

function newLineState(prev?: Partial<LineRunState>): LineRunState {
  return {
    notes: prev?.notes ?? [],
    tasks: prev?.tasks ?? [],
    nextTaskId: prev?.nextTaskId ?? 1,
    lastSay: prev?.lastSay ?? "",
    confirmed: prev?.confirmed ?? [],
    marks: prev?.marks ?? [],
    drawBudget: prev?.drawBudget ?? new DrawBudget(),
    ran: prev?.ran ?? 0,
    lastWasInput: false,
    finished: false,
  };
}

const DRAW_MARKS = new Set<string>([
  "clear",
  "erase",
  "box",
  "highlight",
  "circle",
  "ellipse",
  "arrow",
  "line",
  "stroke",
  "step",
  "label",
  "card",
  "text",
  "pen",
  "marker",
  "answer",
  "point_at",
  "el_point",
  "el_box",
  "el_highlight",
  "el_circle",
  "el_ellipse",
  "el_arrow",
  "el_step",
  "el_label",
  "el_card",
  "el_answer",
]);

/** Annotation marks for one Freefall draw line, in overlay fractions. */
function drawCommandMarks(cmd: LiveCommand, screen: ScreenRect): AnnotationMark[] {
  const a = cmd.args;
  const drawId = typeof a.id === "string" && a.id ? `draw-${a.id}` : undefined;
  const make = (kind: AnnotationMark["kind"], extra: Partial<AnnotationMark>): AnnotationMark => ({
    id: drawId ?? nextMarkId(),
    kind,
    ...extra,
  });
  const sw = Math.max(1, screen.width);
  const sh = Math.max(1, screen.height);
  const at = (x: number, y: number): AnnotationTarget => ({ x: Number(x) / sw, y: Number(y) / sh });
  const rectAt = (x: number, y: number, w: number, h: number): AnnotationTarget => ({
    x: (Number(x) + Number(w) / 2) / sw,
    y: (Number(y) + Number(h) / 2) / sh,
    w: Math.max(0.004, Number(w) / sw),
    h: Math.max(0.004, Number(h) / sh),
  });
  const label = String(a.label ?? a.text ?? "");
  const el = a.element as Record<string, any> | undefined;
  let rect: { x: number; y: number; w: number; h: number } | null = null;
  if (cmd.verb.startsWith("el_") && el) {
    const target = el.target as { x: number; y: number; w: number; h: number } | undefined;
    if (target) rect = { x: target.x - screen.x, y: target.y - screen.y, w: target.w, h: target.h };
    else {
      const w = Number(el.w ?? 16);
      const h = Number(el.h ?? 16);
      rect = { x: Number(el.x ?? 0) - w / 2, y: Number(el.y ?? 0) - h / 2, w, h };
    }
  }
  const base = cmd.verb.startsWith("el_") ? cmd.verb.slice(3) : cmd.verb;
  switch (base) {
    case "box":
    case "highlight": {
      const r = rect ?? { x: a.x, y: a.y, w: a.w, h: a.h };
      return [make("box", { start: rectAt(r.x, r.y, r.w, r.h), text: label || undefined })];
    }
    case "circle": {
      const r = rect ?? {
        x: Number(a.x) - Number(a.r),
        y: Number(a.y) - Number(a.r),
        w: Number(a.r) * 2,
        h: Number(a.r) * 2,
      };
      return [make("circle", { start: rectAt(r.x, r.y, r.w, r.h), text: label || undefined })];
    }
    case "ellipse": {
      const r = rect ?? { x: a.x, y: a.y, w: a.w, h: a.h };
      return [make("box", { start: rectAt(r.x, r.y, r.w, r.h), text: label || undefined })];
    }
    case "arrow":
    case "line": {
      if (rect) {
        const end = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
        const from = { x: Math.max(0, end.x - 160), y: Math.max(0, end.y - 100) };
        return [make("arrow", { start: at(from.x, from.y), end: at(end.x, end.y), text: label || undefined })];
      }
      return [make("arrow", { start: at(a.x1, a.y1), end: at(a.x2, a.y2), text: label || undefined })];
    }
    case "stroke": {
      const pts = (a.pts as Array<[number, number]>) ?? [];
      if (pts.length < 2) return [];
      return [
        make("arrow", {
          start: at(pts[0][0], pts[0][1]),
          end: at(pts[pts.length - 1][0], pts[pts.length - 1][1]),
        }),
      ];
    }
    case "pen":
    case "marker": {
      let cx = Number(a.x);
      let cy = Number(a.y);
      const points: Array<[number, number]> = [[cx, cy]];
      for (const [dx, dy] of (a.moves as Array<[number, number]>) ?? []) {
        cx += dx;
        cy += dy;
        points.push([cx, cy]);
      }
      if (points.length < 2) return [];
      return [
        make("arrow", {
          start: at(points[0][0], points[0][1]),
          end: at(points[points.length - 1][0], points[points.length - 1][1]),
        }),
      ];
    }
    case "step": {
      const p = rect ? at(rect.x + rect.w / 2, rect.y + rect.h / 2) : at(Number(a.x), Number(a.y));
      return [make("note", { start: p, text: `${a.n}. ${label}`.trim() })];
    }
    case "label":
    case "card":
    case "text":
    case "answer": {
      const p = rect
        ? at(rect.x + rect.w / 2, rect.y + rect.h / 2)
        : a.x !== undefined
          ? at(Number(a.x), Number(a.y))
          : at(sw / 2, sh * 0.18);
      return [make("note", { start: p, text: String(a.text ?? a.label ?? "") })];
    }
    default:
      return [];
  }
}

function lineSummary(cmd: LiveCommand): string {
  const a = cmd.args;
  const label = String(a.label ?? a.text ?? "");
  const cut = (text: string, n = 48) => shorten(text, n);
  switch (cmd.verb) {
    case "move":
      return `Moved to ${Math.round(Number(a.x))}, ${Math.round(Number(a.y))}`;
    case "click":
      return `${(Number(a.count) || 1) >= 2 ? "Double-clicked" : a.button === "right" ? "Right-clicked" : a.button === "middle" ? "Middle-clicked" : "Clicked"} ${Math.round(Number(a.x))}, ${Math.round(Number(a.y))}`;
    case "double":
      return `Double-clicked ${Math.round(Number(a.x))}, ${Math.round(Number(a.y))}`;
    case "drag":
      return `Dragged to ${Math.round(Number(a.x2))}, ${Math.round(Number(a.y2))}`;
    case "scroll":
      return "Scrolled";
    case "type":
      return `Typed “${cut(String(a.text ?? ""))}”`;
    case "press":
      return `Pressed ${Array.isArray(a.keys) ? (a.keys as unknown[]).join("+") : String(a.keys ?? "")}`;
    case "hold":
      return `Held ${a.key === "mouse" ? `mouse ${String(a.button ?? "left")}` : String(a.key)}`;
    case "release":
      return a.key === "all"
        ? "Released all held input"
        : `Released ${a.key === "mouse" ? `mouse ${String(a.button ?? "left")}` : String(a.key)}`;
    case "inspect":
      return `Inspected ${Math.round(Number(a.w))}×${Math.round(Number(a.h))} at ${Math.round(Number(a.x))}, ${Math.round(Number(a.y))}`;
    case "open":
      return `Opened “${cut(String(a.text ?? ""))}”`;
    case "el_press":
      return `Pressed #${a.el}${elementLabelOf(cmd) ? ` (${elementLabelOf(cmd)})` : ""}`;
    case "el_focus":
      return `Focused #${a.el}${elementLabelOf(cmd) ? ` (${elementLabelOf(cmd)})` : ""}`;
    case "el_type":
      return `Typed into #${a.el}${elementLabelOf(cmd) ? ` (${elementLabelOf(cmd)})` : ""}: “${cut(String(a.text ?? ""))}”`;
    case "point_at":
      return `Pointed at ${Math.round(Number(a.x))}, ${Math.round(Number(a.y))}${label ? ` “${cut(label)}”` : ""}`;
    case "el_point":
      return `Pointed at #${a.el}${label ? ` “${cut(label)}”` : ""}`;
    case "clear":
      return "Cleared marks";
    case "erase":
      return a.id ? `Erased @${String(a.id)}` : "Erased marks";
    default: {
      if (ALL_DRAW_VERBS.has(cmd.verb)) {
        const verb = drawBaseVerb(cmd.verb);
        const what = verb === "answer" ? "Showed an answer" : verb === "card" ? "Showed a card" : `Drew ${verb}`;
        return label ? `${what} “${cut(label)}”` : what;
      }
      return cmd.raw;
    }
  }
}

async function guideLineCommand(cmd: LiveCommand, screen: ScreenRect): Promise<void> {
  const a = cmd.args;
  let marks: AnnotationMark[] = [];
  const elRect = elementGlobalRect(cmd, screen);
  const pxTarget = elRect
    ? fractionRectFromPx(elRect.x, elRect.y, elRect.w, elRect.h, screen)
    : null;
  switch (cmd.verb) {
    case "click":
    case "double":
    case "el_press":
    case "el_focus":
    case "el_type":
    case "open": {
      const start = pxTarget ?? (a.x !== undefined ? fractionFromPx(Number(a.x), Number(a.y), screen) : undefined);
      marks = [
        {
          id: nextMarkId(),
          kind: start ? "circle" : "note",
          start,
          text: `Guide: ${shorten(cmd.raw, 80)}`,
        },
      ];
      break;
    }
    case "drag":
    case "arrow": {
      marks = [
        {
          id: nextMarkId(),
          kind: "arrow",
          start: pxTarget ?? fractionFromPx(Number(a.x1), Number(a.y1), screen),
          end: elRect
            ? fractionFromPx(elRect.x + elRect.w / 2, elRect.y + elRect.h / 2, screen)
            : fractionFromPx(Number(a.x2), Number(a.y2), screen),
        },
      ];
      break;
    }
    default:
      marks = [{ id: nextMarkId(), kind: "note", text: shorten(`Guide: ${cmd.raw}`, 80) }];
  }
  await annotateOnScreen(marks);
  addEntry("mark", `Guide: ${shorten(cmd.raw, 120)}`, {
    detail: "Guide mode shows where to act. It does not click or type.",
  });
}

/** Runs the safety gate for one line command. Returns "continue", "stop" or "dry". */
async function gateLineCommand(
  run: RunContext,
  cmd: LiveCommand,
  st: LineRunState,
  options: { mutating: boolean; skipRisk?: boolean },
): Promise<"continue" | "stop" | "dry"> {
  const a = cmd.args;
  const dryRun = prefs.dryRun;
  const gate: GateCommand = { verb: cmd.verb, args: a, raw: cmd.raw };
  const elementText = String((a.element as Record<string, any> | undefined)?.title ?? "");
  const riskText = `${cmd.raw} ${elementText} ${String(a.text ?? "")}`.trim();
  let verdict = ruleCheck(gate);
  if (!verdict && !options.skipRisk && needsRiskCheck(gate) && riskLevel(riskText) >= 0.6) {
    verdict = { action: "confirm", reason: "risky words in the command", risk: 1 };
  }
  if (!verdict && !dryRun && prefs.mode === "review" && options.mutating && !options.skipRisk) {
    verdict = { action: "confirm", reason: "Review mode asks before every input step." };
  }
  if (!verdict) return "continue";
  if (verdict.action === "deny") {
    finish(run, `I won't run “${shorten(cmd.raw, 70)}”: ${verdict.reason}.`, "error");
    st.finished = true;
    return "stop";
  }
  if (verdict.action === "confirm") {
    if (dryRun) {
      addEntry("info", `Would ask first: ${shorten(cmd.raw, 100)}`, { detail: verdict.reason });
      return "dry";
    }
    if (routinePaused(run, cmd.raw)) {
      st.finished = true;
      return "stop";
    }
    if (!isRoutineHeadless(run)) {
      const allowed = await requestLineApproval(run, cmd, verdict.reason);
      if (activeRun !== run) return "stop";
      if (!allowed) {
        finish(run, "Cancelled. Nothing was changed.", "info");
        st.finished = true;
        return "stop";
      }
    }
  }
  return "continue";
}

/** Runs one parsed line command: gate, dry run, notes, tasks and the real action. */
async function execLineCommand(
  run: RunContext,
  cmd: LiveCommand,
  screen: ScreenRect,
  st: LineRunState,
): Promise<"continue" | "stop"> {
  if (activeRun !== run) return "stop";
  const a = cmd.args;
  const dryRun = prefs.dryRun;
  const drawLike = DRAW_MARKS.has(cmd.verb);
  const passive = ["say", "done", "note", "task", "wait", "inspect"].includes(cmd.verb);
  const mutating = !passive && !drawLike;

  if (prefs.mode === "guide" && mutating) {
    await guideLineCommand(cmd, screen);
    return activeRun === run ? "continue" : "stop";
  }

  const gateResult = await gateLineCommand(run, cmd, st, {
    mutating,
    skipRisk: cmd.verb === "clear" || cmd.verb === "erase" || cmd.verb === "el_point" || cmd.verb === "point_at",
  });
  if (gateResult === "stop") return "stop";
  if (gateResult === "dry") {
    // Dry run: a command that would ask first is recorded without running.
    addEntry("plan", `Would run: ${shorten(cmd.raw, 120)}`);
    st.confirmed.push(cmd.raw);
    st.ran += 1;
    return activeRun === run ? "continue" : "stop";
  }

  if (cmd.verb === "note") {
    st.notes.push(String(a.text));
    addEntry("mark", `Note: ${shorten(String(a.text), 200)}`);
    return "continue";
  }
  if (cmd.verb === "say") {
    st.lastSay = String(a.text);
    addEntry("say", st.lastSay);
    if (!dryRun && prefs.speak) void speakReply(st.lastSay);
    st.confirmed.push(cmd.raw);
    return "continue";
  }
  if (cmd.verb === "done") {
    const reply = String(a.text || st.lastSay || "Done.");
    finish(run, reply, "done");
    st.finished = true;
    return "stop";
  }
  if (cmd.verb === "task") {
    const op = String(a.op);
    if (op === "add") {
      const task = { id: st.nextTaskId, text: String(a.text), active: false, done: false };
      st.nextTaskId += 1;
      st.tasks.push(task);
      addEntry("info", `Task ${task.id} added: ${shorten(task.text, 140)}`);
    } else {
      const task = st.tasks.find((item) => item.id === Number(a.id));
      if (!task) {
        addEntry("error", `There is no task ${String(a.id)}.`);
      } else if (op === "activate") {
        for (const item of st.tasks) item.active = item.id === task.id;
        addEntry("info", `Task ${task.id} active: ${shorten(task.text, 140)}`);
      } else {
        task.done = true;
        task.active = false;
        addEntry("info", `Task ${task.id} done: ${shorten(task.text, 140)}`);
      }
    }
    setState({ tasks: st.tasks.map((item) => ({ ...item })) });
    return "continue";
  }
  if (cmd.verb === "wait") {
    const ms = Math.min(10_000, Math.max(0, Number(a.ms) || 0));
    if (dryRun) {
      addEntry("plan", `Would wait ${ms} ms`);
    } else {
      await sleep(ms, run.controller.signal);
      if (activeRun !== run) return "stop";
      addEntry("info", `Waited ${ms} ms`);
    }
    st.confirmed.push(cmd.raw);
    return "continue";
  }
  if (cmd.verb === "inspect") {
    const x = screen.x + Number(a.x);
    const y = screen.y + Number(a.y);
    const w = Math.max(1, Number(a.w));
    const h = Math.max(1, Number(a.h));
    if (!dryRun) {
      await annotateOnScreen([
        {
          id: nextMarkId(),
          kind: "box",
          start: fractionRectFromPx(x, y, w, h, screen),
          text: "Look here",
        },
      ]);
    }
    addEntry("mark", `Inspected ${Math.round(w)}×${Math.round(h)} at ${Math.round(x)}, ${Math.round(y)}`);
    st.confirmed.push(cmd.raw);
    return "continue";
  }

  if (dryRun) {
    addEntry("plan", `Would run: ${shorten(cmd.raw, 120)}`);
    st.confirmed.push(cmd.raw);
    st.ran += 1;
    if (cmd.verb === "scroll") lastScroll = { t: Date.now() / 1000, dx: Number(a.dx) || 0, dy: Number(a.dy) || 0 };
    return activeRun === run ? "continue" : "stop";
  }

  setState({ phase: "working" });
  const started = performance.now();
  try {
    switch (cmd.verb) {
      case "move": {
        const x = screen.x + Number(a.x);
        const y = screen.y + Number(a.y);
        await moveScreenPointer(x, y);
        await showScreenCursor({ x, y });
        await sleep(120, run.controller.signal);
        break;
      }
      case "click":
      case "double": {
        const x = screen.x + Number(a.x);
        const y = screen.y + Number(a.y);
        const count = cmd.verb === "double" ? 2 : Math.max(1, Number(a.count) || 1);
        const button = String(a.button ?? "left");
        await showScreenCursor({ x, y }, { down: true });
        await clickScreen(x, y, button, count);
        await sleep(200, run.controller.signal);
        break;
      }
      case "drag": {
        const fromX = screen.x + Number(a.x1);
        const fromY = screen.y + Number(a.y1);
        const toX = screen.x + Number(a.x2);
        const toY = screen.y + Number(a.y2);
        await showScreenCursor({ x: fromX, y: fromY }, { down: true });
        await dragScreen(fromX, fromY, toX, toY);
        await sleep(200, run.controller.signal);
        break;
      }
      case "scroll": {
        const x = screen.x + Number(a.x);
        const y = screen.y + Number(a.y);
        const dx = Number(a.dx) || 0;
        const dy = Number(a.dy) || 0;
        await moveScreenPointer(x, y);
        await showScreenCursor({ x, y }, { key: "↕", label: "Scroll" });
        await scrollScreen(dx, dy);
        lastScroll = { t: Date.now() / 1000, dx, dy };
        await sleep(160, run.controller.signal);
        break;
      }
      case "type": {
        const text = String(a.text ?? "");
        if (DENY_TEXT.test(text)) throw new Error("destructive shell text");
        const lines = text.split("\n");
        for (let index = 0; index < lines.length; index += 1) {
          if (index > 0) await pressScreenKey("return", []);
          if (lines[index]) await typeScreenText(lines[index]);
        }
        await sleep(160, run.controller.signal);
        break;
      }
      case "press": {
        const keys = Array.isArray(a.keys) ? (a.keys as unknown[]).map(String) : [];
        if (keys.length === 0) throw new Error("Press needs a key.");
        await pressKeyChord(keys.join("+"));
        await sleep(120, run.controller.signal);
        break;
      }
      case "hold": {
        const spec =
          String(a.key) === "mouse" ? `mouse ${String(a.button || "left")}` : String(a.key);
        await applyHold(true, spec);
        await sleep(80, run.controller.signal);
        break;
      }
      case "release": {
        const spec =
          String(a.key) === "mouse" ? `mouse ${String(a.button || "left")}` : String(a.key);
        await applyHold(false, spec);
        await sleep(60, run.controller.signal);
        break;
      }
      case "open": {
        const text = String(a.text ?? "").trim();
        if (!text) throw new Error("open needs an app, folder or link.");
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text) || text.includes("/") || text.startsWith("~")) {
          await openScreenTarget(text);
        } else {
          const problem = validateAppName(text);
          if (problem) throw new Error(problem);
          await openScreenTarget(text);
        }
        await sleep(700, run.controller.signal);
        break;
      }
      case "el_press":
      case "el_focus":
      case "el_type": {
        const rect = elementGlobalRect(cmd, screen);
        if (!rect) throw new Error(`Element #${a.el} is not in the accessibility table now.`);
        const x = rect.x + rect.w / 2;
        const y = rect.y + rect.h / 2;
        await showScreenCursor({ x, y }, { down: true, label: rect.label });
        await clickScreen(x, y, "left", 1);
        await sleep(160, run.controller.signal);
        if (cmd.verb === "el_type") {
          const text = String(a.text ?? "");
          if (DENY_TEXT.test(text)) throw new Error("destructive shell text");
          const lines = text.split("\n");
          for (let index = 0; index < lines.length; index += 1) {
            if (index > 0) await pressScreenKey("return", []);
            if (lines[index]) await typeScreenText(lines[index]);
          }
          await sleep(160, run.controller.signal);
        }
        break;
      }
      case "point": {
        const obs = await observe(run);
        if (!obs || activeRun !== run) return "stop";
        const found = findTarget(obs.targets, String(a.text));
        if (!found.target) {
          addEntry("error", found.error ?? "I could not find that on screen.");
          break;
        }
        const target: IntentStart = {
          label: found.target.label,
          x: found.target.x,
          y: found.target.y,
          w: found.target.w,
          h: found.target.h,
        };
        const point = centerOf(target);
        await annotateOnScreen([
          {
            id: nextMarkId(),
            kind: "circle",
            start: fractionTarget(target, screen),
            text: found.target.label.slice(0, 80),
          },
        ]);
        await showScreenCursor(point, { label: found.target.label });
        break;
      }
      case "point_at": {
        const x = Number(a.x);
        const y = Number(a.y);
        const label = String(a.label ?? "");
        await annotateOnScreen([
          { id: nextMarkId(), kind: "circle", start: fractionFromPx(x, y, screen), text: label || "Here" },
        ]);
        await showScreenCursor({ x: screen.x + x, y: screen.y + y }, { label });
        await sleep(120, run.controller.signal);
        break;
      }
      case "el_point": {
        const rect = elementGlobalRect(cmd, screen);
        if (!rect) throw new Error(`Element #${a.el} is not in the accessibility table now.`);
        const label = String(a.label ?? rect.label);
        await annotateOnScreen([
          {
            id: nextMarkId(),
            kind: "circle",
            start: fractionRectFromPx(rect.x, rect.y, rect.w, rect.h, screen),
            text: label.slice(0, 80),
          },
        ]);
        await showScreenCursor({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, { label });
        await sleep(120, run.controller.signal);
        break;
      }
      case "clear": {
        await clearAnnotations();
        st.marks = [];
        st.drawBudget.cleared();
        break;
      }
      case "erase": {
        if (a.id) {
          st.marks = st.marks.filter((mark) => mark.id !== `draw-${String(a.id)}`);
        } else if (a.x !== undefined) {
          const x = Number(a.x);
          const y = Number(a.y);
          const w = Number(a.w);
          const h = Number(a.h);
          st.marks = st.marks.filter((mark) => {
            if (!mark.start) return true;
            const mx = mark.start.x * screen.width;
            const my = mark.start.y * screen.height;
            return !(mx >= x && mx <= x + w && my >= y && my <= y + h);
          });
        }
        await clearAnnotations();
        if (st.marks.length) await annotateOnScreen(st.marks.map((mark) => ({ ...mark })));
        break;
      }
      default: {
        if (ALL_DRAW_VERBS.has(cmd.verb)) {
          const budgetError = st.drawBudget.check(cmd as unknown as DrawCommand, Date.now() / 1000);
          if (budgetError) {
            st.drawBudget.release(cmd as unknown as DrawCommand);
            addEntry("info", `Drawing skipped: ${budgetError}`);
            return "continue";
          }
          const marks = drawCommandMarks(cmd, screen);
          if (!marks.length) throw new Error(`“${cmd.verb}” did not make a mark.`);
          await annotateOnScreen(marks.map((mark) => ({ ...mark })));
          for (const mark of marks) {
            const existing = st.marks.findIndex((item) => item.id === mark.id);
            if (existing >= 0) st.marks.splice(existing, 1);
            st.marks.push(mark);
          }
          await sleep(120, run.controller.signal);
          break;
        }
        throw new Error(`“${cmd.verb}” is not a command I can run.`);
      }
    }
  } catch (error) {
    if (activeRun !== run) return "stop";
    const message = errorMessage(error);
    addEntry("error", message);
    finish(run, message, "error");
    st.finished = true;
    return "stop";
  }
  if (activeRun !== run) return "stop";
  st.ran += 1;
  st.confirmed.push(cmd.raw);
  st.lastWasInput = ["click", "double", "drag", "scroll", "type", "press", "hold", "release", "el_press", "el_type", "el_focus", "open"].includes(cmd.verb);
  addEntry(mutating ? "action" : "mark", lineSummary(cmd), { ms: performance.now() - started });
  return "continue";
}

async function runLineCommands(
  run: RunContext,
  commands: LiveCommand[],
  screen: ScreenRect,
  prev?: Partial<LineRunState>,
): Promise<void> {
  const st = newLineState(prev);
  const dryRun = prefs.dryRun;
  for (const cmd of commands) {
    const outcome = await execLineCommand(run, cmd, screen, st);
    if (outcome === "stop") return;
  }
  if (activeRun !== run) return;
  if (st.notes.length) addEntry("info", `Notes kept for this run: ${st.notes.length}`);
  finish(
    run,
    dryRun
      ? "Dry run finished. Nothing was sent to the screen."
      : st.lastSay || (commands.length === 1 ? "Done." : `Done. ${commands.length} commands ran.`),
    "done",
  );
}

/* ------------------------------------------------------------------ *\
 * Direct commands: OpenSkydive spoken fast path
\* ------------------------------------------------------------------ */

function targetStart(target: LiveTarget): IntentStart {
  return { label: target.label, x: target.x, y: target.y, w: target.w, h: target.h };
}

function resolveSpokenStep(step: SpokenStep, targets: LiveTarget[], screen: ScreenRect): LiveIntent {
  const reason = "You asked for this directly.";
  const name = step.name ?? "";
  const named = (): IntentStart => {
    const found = findTarget(targets, name);
    if (!found.target) throw new Error(found.error ?? "I couldn't find that label.");
    return targetStart(found.target);
  };
  switch (step.action) {
    case "open": {
      const problem = validateAppName(step.text ?? "");
      if (problem) throw new Error(problem);
      return { action: "open", text: (step.text ?? "").trim(), reason };
    }
    case "type":
      return { action: "type", text: step.text ?? "", reason };
    case "note":
      return { action: "note", text: shorten(step.text ?? "", 240), reason };
    case "wait":
      return { action: "wait", text: "", reason };
    case "clear":
      return { action: "clear", text: "", reason };
    case "key": {
      const chord = chordFrom(step.text ?? "");
      return { action: "key", text: chord.chord, reason };
    }
    case "scroll":
      return { action: "scroll", text: (step.text ?? "down").toLowerCase(), reason };
    case "click":
    case "doubleClick":
    case "rightClick":
    case "move":
    case "point":
    case "circle":
    case "box":
      return { action: step.action, text: "", reason, start: named() };
    case "drag":
    case "arrow": {
      const start = named();
      const destination = findTarget(targets, step.destination ?? "");
      if (!destination.target) throw new Error(destination.error ?? "I couldn't find where to drag.");
      const end = centerOf(targetStart(destination.target));
      void screen;
      return { action: step.action, text: "", reason, start, end };
    }
    default:
      throw new Error("I couldn't understand that command.");
  }
}

async function runSpoken(
  run: RunContext,
  steps: SpokenStep[],
  screen: ScreenRect,
): Promise<void> {
  const mode = prefs.mode;
  const dryRun = prefs.dryRun;
  for (let index = 0; index < steps.length; index += 1) {
    if (activeRun !== run) return;
    const step = steps[index];
    if (step.action === "clear") {
      await clearAnnotations();
      addEntry("mark", "Cleared marks");
      continue;
    }
    if (step.action === "wait") {
      if (!dryRun) {
        await sleep(700, run.controller.signal);
        if (activeRun !== run) return;
      }
      addEntry("info", dryRun ? "Would wait for the screen" : "Waited for the screen");
      continue;
    }
    const obs = await observe(run);
    if (!obs || activeRun !== run) return;
    if (obs.restricted) {
      finish(
        run,
        `Lantas Live pauses in ${obs.restricted}. Switch to another app and ask again.`,
        "info",
      );
      return;
    }
    let intent: LiveIntent;
    try {
      intent = resolveSpokenStep(step, obs.targets, screen);
    } catch (error) {
      finish(run, errorMessage(error), "error");
      return;
    }
    if (mode === "guide") intent = guideIntent(intent) as LiveIntent;
    const review = dryRun ? false : needsReview(intent, mode, true);
    addEntry("plan", intentSummary(intent), {
      detail: steps.length > 1 ? `Step ${index + 1} of ${steps.length}` : undefined,
    });
    await annotateIntent(intent, screen, review);
    if (activeRun !== run) return;
    if (dryRun) {
      addEntry("plan", `Would ${lowerFirst(intentSummary(intent))}`);
      continue;
    }
    if (review) {
      if (routinePaused(run, intentSummary(intent))) return;
      if (!isRoutineHeadless(run)) {
        const allowed = await requestApproval(run, intent, "This step changes your screen. Allow it once?");
        if (activeRun !== run) return;
        if (!allowed) {
          finish(run, "Cancelled. Nothing was changed.", "info");
          return;
        }
      }
    }
    setState({ phase: "working" });
    const started = performance.now();
    try {
      await performIntent(intent, screen);
    } catch (error) {
      if (activeRun !== run) return;
      const message = errorMessage(error);
      addEntry("error", message);
      finish(run, message, "error");
      return;
    }
    addEntry(isInputAction(intent.action) ? "action" : "mark", intentSummary(intent), {
      detail: intent.reason || undefined,
      ms: performance.now() - started,
    });
    if (intent.action === "open") await sleep(700, run.controller.signal);
    else if (isInputAction(intent.action)) await sleep(200, run.controller.signal);
    if (activeRun !== run) return;
  }
  if (activeRun !== run) return;
  finish(
    run,
    dryRun
      ? "Dry run finished. Nothing was sent to the screen."
      : steps.length === 1
        ? "Done."
        : `Done. ${steps.length} steps ran.`,
    "done",
  );
}

/* ------------------------------------------------------------------ *\
 * Planner loop
\* ------------------------------------------------------------------ */

function intentKey(intent: LiveIntent): string {
  const start = intent.start ? `${Math.round(intent.start.x / 4)},${Math.round(intent.start.y / 4)}` : "-";
  const end = intent.end ? `${Math.round(intent.end.x / 4)},${Math.round(intent.end.y / 4)}` : "-";
  return `${intent.action}|${intent.text.slice(0, 120)}|${start}|${end}`;
}

async function handleJsonStep(
  run: RunContext,
  step: ModelStep,
  screen: ScreenRect,
  obs: Observed,
  st: LineRunState,
  feedback: string[],
): Promise<"continue" | "stop"> {
  if (step.action === "done") {
    finish(run, shorten(step.text.trim() || "Done.", 600), "done");
    st.finished = true;
    return "stop";
  }
  if (step.action === "ask") {
    finish(run, shorten(step.text.trim() || "I need one more detail to continue.", 400), "info");
    st.finished = true;
    return "stop";
  }
  let intent: LiveIntent;
  try {
    intent = resolveModelStep(step, obs.targets, screen);
  } catch (error) {
    feedback.push(errorMessage(error));
    return "continue";
  }
  if (prefs.mode === "guide") intent = guideIntent(intent) as LiveIntent;
  const reason = step.reason.trim();
  addEntry("plan", intentSummary(intent), { detail: shorten(reason, 140) || undefined });
  const reviewNeeded = !prefs.dryRun && needsReview(intent, prefs.mode, false);
  setState({ phase: "working" });
  const startedAct = performance.now();
  await annotateIntent(intent, screen, reviewNeeded);
  if (activeRun !== run) return "stop";
  if (reviewNeeded) {
    if (routinePaused(run, intentSummary(intent))) {
      st.finished = true;
      return "stop";
    }
    if (!isRoutineHeadless(run)) {
      const allowed = await requestApproval(
        run,
        intent,
        reason || "This step changes your screen. Allow it once?",
      );
      if (activeRun !== run) return "stop";
      if (!allowed) {
        finish(run, "Cancelled. Nothing was changed.", "info");
        st.finished = true;
        return "stop";
      }
    }
  }
  if (prefs.dryRun) {
    addEntry("plan", `Would ${lowerFirst(intentSummary(intent))}`, {
      detail: shorten(reason, 140) || undefined,
    });
    st.confirmed.push(intentSummary(intent));
    st.ran += 1;
    await sleep(160, run.controller.signal);
    return activeRun === run ? "continue" : "stop";
  }
  try {
    await performIntent(intent, screen);
    if (activeRun !== run) return "stop";
    const input = isInputAction(intent.action);
    addEntry(input ? "action" : "mark", intentSummary(intent), {
      detail: shorten(reason, 140) || undefined,
      ms: performance.now() - startedAct,
    });
    st.confirmed.push(intentSummary(intent));
    st.ran += 1;
    st.lastWasInput = input;
    if (intent.action === "open") await sleep(700, run.controller.signal);
    else if (input) await sleep(220, run.controller.signal);
  } catch (error) {
    if (activeRun !== run) return "stop";
    const message = errorMessage(error);
    addEntry("error", message);
    feedback.push(`The last step failed: ${message}`);
  }
  return activeRun === run ? "continue" : "stop";
}

/**
 * The planner loop, Freefall style: the model writes one command per line and
 * each line runs as soon as its newline arrives. A reply that is a single JSON
 * object is still read as the earlier one-step schema, so older models work.
 */
async function runPlanner(run: RunContext, goal: string): Promise<void> {
  const resolved = resolveModel();
  if (typeof resolved === "string") {
    finish(run, resolved, "error");
    return;
  }
  const model = resolved;
  const guide = prefs.mode === "guide";
  const dryRun = prefs.dryRun;
  const limit = 20;
  const st = newLineState();
  const feedback: string[] = [];
  let lastSignature = "";
  let unchanged = 0;
  let jsonFailures = 0;
  let emptyTurns = 0;
  let lastCmdKey = "";
  let cmdRepeats = 0;

  for (let turn = 1; turn <= limit; turn += 1) {
    if (activeRun !== run) return;
    setState({ phase: "thinking" });

    const startedObserve = performance.now();
    let screen: ScreenRect;
    try {
      screen = await readScreen();
    } catch (error) {
      if (activeRun !== run) return;
      finish(run, errorMessage(error), "error");
      return;
    }
    const obs = await observe(run);
    if (!obs || activeRun !== run) return;
    if (obs.restricted) {
      finish(run, `Lantas Live pauses in ${obs.restricted}. Switch to another app and ask again.`, "info");
      return;
    }
    let images: ChatImage[] = [];
    let shotFailed = false;
    if (model.vision) {
      const shot = await captureShot(true).catch(() => null);
      if (activeRun !== run) return;
      const image = shotImage(shot);
      if (image) images.push(image);
      else shotFailed = true;
    }
    if (obs.tree?.error && !obs.targets.length && shotFailed) {
      finish(
        run,
        `Lantas cannot see the screen: ${shorten(obs.tree.error, 160)}. Check Screen Recording and Accessibility in Settings.`,
        "error",
      );
      return;
    }
    const observeMs = performance.now() - startedObserve;

    if (obs.signature === lastSignature && st.lastWasInput) {
      unchanged += 1;
      if (unchanged === 1) {
        feedback.push(
          "Change check: the screen looks the same after the last step. Check whether it worked; if not, use a different control instead of repeating it.",
        );
      }
    } else {
      unchanged = 0;
    }
    lastSignature = obs.signature;
    st.lastWasInput = false;
    st.drawBudget.newTurn();

    const rows = describeElements(obs.targets, 150, screen);
    const table = elementTable(obs.targets, screen, `turn-${turn}`);
    const system = buildCommandSystem({
      guide,
      dryRun,
      vision: model.vision,
      elements: rows.length > 0,
    });
    const context = buildCommandContext({
      task: goal,
      turn,
      maxTurns: limit,
      held: state.held.join(" + "),
      confirmed: st.confirmed,
      notes: st.notes,
      feedback: feedback.splice(0),
      elements: rows,
      elementsTruncated: obs.targets.length > 150,
      dryRun,
      guide,
      screen,
    });
    const turnMessage: ChatTurn = {
      role: "user",
      content: context,
      ...(images.length ? { images } : {}),
    };
    const parser = new LineParser({
      width: screen.width,
      height: screen.height,
      space: "pixels",
      elements: table,
    });
    const rejected: RejectedCommand[] = [];
    let raw = "";
    let jsonMode = false;
    let decided = false;
    let sawCommand = false;
    let processing: Promise<void> = Promise.resolve();

    const runStreamed = (cmd: LiveCommand): Promise<void> | undefined => {
      if (activeRun !== run || st.finished) return undefined;
      if (cmd.raw === lastCmdKey) {
        cmdRepeats += 1;
        const allowance = cmd.verb === "scroll" || cmd.verb === "wait" || cmd.verb === "move" ? 3 : 1;
        if (cmdRepeats >= allowance) {
          finish(run, "The planner repeated a step, so I stopped to avoid a loop.", "error");
          st.finished = true;
          return undefined;
        }
      } else {
        cmdRepeats = 0;
      }
      lastCmdKey = cmd.raw;
      return execLineCommand(run, cmd, screen, st).then((outcome) => {
        if (outcome === "stop") st.finished = true;
      });
    };
    const enqueue = (line: ParsedLine) => {
      if (isLiveCommand(line)) {
        sawCommand = true;
        processing = processing.then(() => runStreamed(line));
      } else {
        rejected.push(line);
      }
    };

    const startedPlan = performance.now();
    try {
      await streamChat({
        provider: model.provider,
        config: model.config,
        model: model.model,
        system,
        messages: [turnMessage],
        signal: run.controller.signal,
        onDelta: (chunk) => {
          if (!chunk) return;
          raw += chunk;
          if (!decided) {
            const trimmed = raw.trimStart();
            if (!trimmed) return;
            decided = true;
            jsonMode = trimmed.startsWith("{") || /^```(?:json)?\s*\{/.test(trimmed);
            if (jsonMode) return;
            for (const line of parser.feed(raw)) enqueue(line);
            return;
          }
          if (jsonMode) return;
          for (const line of parser.feed(chunk)) enqueue(line);
        },
      });
    } catch (error) {
      if (activeRun !== run) return;
      finish(run, `The model could not be reached: ${errorMessage(error)}`, "error");
      return;
    }
    if (activeRun !== run) return;
    const planMs = performance.now() - startedPlan;

    if (jsonMode) {
      const step = parseModelStep(raw);
      if (!step) {
        jsonFailures += 1;
        feedback.push(
          'Your last reply was not one valid step. Reply with command lines only, one command per line, like click 100 200 or type "hello".',
        );
        if (jsonFailures >= 3) {
          finish(run, "The model kept returning a reply I could not read. Try again or pick another model.", "error");
          return;
        }
        continue;
      }
      jsonFailures = 0;
      const outcome = await handleJsonStep(run, step, screen, obs, st, feedback);
      if (outcome === "stop" || activeRun !== run) return;
      run.steps.push({ observe: Math.round(observeMs), plan: Math.round(planMs), act: 0 });
      setState({ steps: [...run.steps] });
      continue;
    }

    for (const line of parser.flush()) enqueue(line);
    const startedAct = performance.now();
    await processing;
    const actMs = performance.now() - startedAct;
    if (activeRun !== run || st.finished) return;

    for (const bad of rejected.slice(0, 3)) {
      feedback.push(`I rejected “${shorten(bad.raw, 80)}”: ${bad.reason}.`);
    }
    if (parser.prose.length && !sawCommand) {
      emptyTurns += 1;
      feedback.push(
        'Reply with command lines only: one command per line, like click 100 200 or type "hello". Do not write prose.',
      );
      if (emptyTurns >= 3) {
        finish(run, "The model kept returning a reply I could not read. Try again or pick another model.", "error");
        return;
      }
    } else if (sawCommand) {
      emptyTurns = 0;
    }
    run.steps.push({ observe: Math.round(observeMs), plan: Math.round(planMs), act: Math.round(actMs) });
    setState({ steps: [...run.steps] });
  }

  if (activeRun !== run) return;
  finish(
    run,
    st.ran
      ? `I ran ${st.ran} step${st.ran === 1 ? "" : "s"} but did not confirm the task finished.`
      : "I couldn't find a step to take.",
    "info",
  );
}

/* ------------------------------------------------------------------ *\
 * Entry point
\* ------------------------------------------------------------------ */

/**
 * Starts one Live request. Stop and clear phrases are handled here; explicit
 * spoken commands and Freefall scripts run without a model call; everything
 * else goes to the planner model, one step at a time.
 */
/** Clears every mark and the pointer, without touching a running plan. */
export async function clearLiveMarks(): Promise<void> {
  await clearAnnotations().catch(() => {});
  await hideScreenCursor().catch(() => {});
  addEntry("mark", "Cleared the screen marks.");
  persistLog();
}

/** Empties the Activity view. The reply on the stage stays. */
export function clearLiveActivity(): void {
  setState({ entries: [] });
  persistLog();
}

/**
 * Starts one Live request. Stop and clear phrases are handled here; explicit
 * spoken commands and Freefall scripts run without a model call; “every day
 * at 9am…” adds a routine; everything else goes to the planner model, one
 * step at a time.
 */
export async function startLive(
  rawText: string,
  options: LiveStartOptions = {},
): Promise<LiveOutcome> {
  const original = String(rawText ?? "");
  if (!original.trim()) return { status: "paused", reply: "" };
  const goal = original.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, 2400);
  void stopSpeaking();

  if (isStopPhrase(goal)) {
    stopLive();
    return { status: "paused", reply: state.reply ?? "Stopped." };
  }
  const normalized = normalizeSpoken(goal.replace(/\n/g, " "));
  if (["clear", "clear marks", "clear annotations", "clear drawings", "clear the marks"].includes(normalized)) {
    await cancelQuietly();
    await clearAnnotations().catch(() => {});
    await hideScreenCursor().catch(() => {});
    void stopSpeaking();
    setState({
      active: false,
      phase: "idle",
      approval: null,
      partial: "",
      held: [],
      error: null,
      reply: "Cleared the screen marks.",
      totalMs: null,
    });
    addEntry("mark", "Cleared the screen marks.");
    persistLog();
    return { status: "ok", reply: "Cleared the screen marks." };
  }

  // Fazm style: saying “every weekday at 9am, check my calendar” saves a routine.
  if (!options.routine) {
    const proposed = parseRoutinePhrase(goal);
    if (proposed) {
      try {
        const routines = await import("./routines");
        const saved = routines.createRoutine(proposed);
        if (saved.routine) {
          await cancelQuietly();
          const message = routines.routineSavedLine(saved.routine);
          void stopSpeaking();
          setState({
            active: false,
            phase: "idle",
            approval: null,
            partial: "",
            held: [],
            error: null,
            reply: message,
            totalMs: null,
          });
          addEntry("info", message);
          persistLog();
          void speakReply(message);
          return { status: "ok", reply: message };
        }
      } catch {
        /* fall through to the planner */
      }
    }
  }

  // A new request replaces the previous run without a "Stopped" entry.
  await cancelQuietly();
  await clearAnnotations().catch(() => {});
  await hideScreenCursor().catch(() => {});

  const run: RunContext = {
    id: (runSeq += 1),
    controller: new AbortController(),
    spoken: Boolean(options.spoken),
    startedAt: Date.now(),
    steps: [],
    routine: options.routine,
  };
  activeRun = run;
  setState({
    phase: "thinking",
    mode: prefs.mode,
    dryRun: prefs.dryRun,
    speak: prefs.speak,
    wake: prefs.wake,
    active: true,
    goal,
    entries: [],
    steps: [],
    tasks: [],
    held: [],
    approval: null,
    reply: null,
    error: null,
    partial: "",
    startedAt: run.startedAt,
    totalMs: null,
  });
  addEntry("heard", goal);
  if (options.routine) {
    addEntry(
      "info",
      `Routine: ${options.routine.name}${options.routine.askFirst ? "" : " · runs without asking"}`,
    );
  }

  let screen: ScreenRect;
  try {
    screen = await readScreen();
  } catch (error) {
    const message = errorMessage(error);
    if (activeRun === run) finish(run, message, "error");
    return run.outcome ?? { status: "error", reply: message };
  }
  if (activeRun !== run) {
    return run.outcome ?? { status: "paused", reply: state.reply ?? "Stopped." };
  }

  // Freefall line-command script: one line or many, every line a command.
  const parsed = parseCommands(goal, {
    width: screen.width,
    height: screen.height,
    space: "pixels",
  });
  if (parsed.commands.length > 0 && parsed.rejected.length === 0 && parsed.prose.length === 0) {
    await runLineCommands(run, parsed.commands, screen);
    return run.outcome ?? { status: "ok", reply: state.reply ?? "" };
  }

  // Freefall instant commands: a small English grammar matched before any
  // model call, planned into the same command lines and safety gate.
  const shortRequest = goal.length <= 120 && !goal.includes("\n");
  const frontTree = shortRequest ? await readScreenTree().catch(() => null) : null;
  const instant = shortRequest
    ? matchInstant(goal, {
        lastScroll,
        now: Date.now() / 1000,
        platform: "macos",
        app: frontTree?.app ?? null,
      })
    : null;
  if (instant) {
    try {
      const pointer = await screenPointer();
      const relative = pointer ? { x: pointer.x - screen.x, y: pointer.y - screen.y } : null;
      const lines = planInstant(instant, screen.width, screen.height, relative);
      const planned = parseCommands(lines.join("\n"), {
        width: screen.width,
        height: screen.height,
        space: "pixels",
      });
      if (planned.commands.length > 0) {
        addEntry("info", "Instant command");
        await runLineCommands(run, planned.commands, screen);
        return run.outcome ?? { status: "ok", reply: state.reply ?? "" };
      }
    } catch (error) {
      if (error instanceof InstantError) {
        if (activeRun === run) finish(run, error.message, "error");
        return run.outcome ?? { status: "error", reply: error.message };
      }
      /* fall through to the planner */
    }
  }

  // OpenSkydive spoken fast path: explicit commands need no model call.
  const spoken = parseSpokenCommands(goal.replace(/\n+/g, " then "));
  if (spoken && spoken.length > 0 && spoken.length <= 20) {
    await runSpoken(run, spoken, screen);
    return run.outcome ?? { status: "ok", reply: state.reply ?? "" };
  }

  await runPlanner(run, goal);
  return run.outcome ?? { status: state.error ? "error" : "ok", reply: state.reply ?? "" };
}

/** True while a Live run holds the screen loop. */
export function liveBusy(): boolean {
  return state.active;
}
