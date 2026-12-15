/**
 * Lantas Live routines: scheduled tasks that run through the Live agent.
 *
 * The data shape, catch-up-once scheduler, one-run guard and run history
 * follow Fazm's CronJobStore.swift, RoutineScheduler.swift, RoutinesSection
 * and acp-bridge/src/schedule.mjs (MIT; Fazm). A routine that needs approval
 * pauses instead of waiting forever, like Fazm's headless runs. See
 * THIRD_PARTY_NOTICES.md.
 */

import {
  computeNextRun,
  describeSchedule,
  parseRoutinePhrase,
  validateSchedule,
} from "./schedule";
import { getLiveState, startLive, type LiveOutcome } from "./session";

export type RoutineRunStatus = "ok" | "error" | "paused" | "running";

export interface RoutineRun {
  id: string;
  routineId: string;
  routineName: string;
  startedAt: number;
  finishedAt?: number;
  status: RoutineRunStatus;
  output?: string;
  error?: string;
  durationMs?: number;
}

export interface Routine {
  id: string;
  name: string;
  prompt: string;
  /** One of: `cron:<expr>`, `every:<seconds>`, `at:<ISO 8601>`. */
  schedule: string;
  enabled: boolean;
  /** True: stop and pause at a step that needs approval. False: run it alone. */
  askFirst: boolean;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number | null;
  lastRunAt?: number;
  lastStatus?: RoutineRunStatus;
  lastError?: string;
  runCount: number;
}

export interface RoutinesSnapshot {
  routines: Routine[];
  runs: RoutineRun[];
}

export interface RoutineInput {
  name?: string;
  prompt: string;
  schedule: string;
  askFirst?: boolean;
}

const STORAGE_KEY = "lantas.live.routines.v1";
const MAX_RUNS = 60;
const POLL_MS = 30_000;

let sequence = 0;

function uid(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

function shortName(prompt: string): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  return clean.length > 44 ? `${clean.slice(0, 43).trimEnd()}…` : clean;
}

function sortRoutines(list: Routine[]): Routine[] {
  return [...list].sort((left, right) => {
    if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
    const a = left.nextRunAt ?? Number.POSITIVE_INFINITY;
    const b = right.nextRunAt ?? Number.POSITIVE_INFINITY;
    if (a !== b) return a - b;
    return left.name.localeCompare(right.name);
  });
}

function readStored(): RoutinesSnapshot {
  try {
    if (typeof localStorage === "undefined") return { routines: [], runs: [] };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { routines: [], runs: [] };
    const parsed = JSON.parse(raw) as { routines?: unknown; runs?: unknown };
    const routines: Routine[] = [];
    if (Array.isArray(parsed.routines)) {
      for (const item of parsed.routines) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        if (
          typeof record.id !== "string" ||
          typeof record.name !== "string" ||
          typeof record.prompt !== "string" ||
          typeof record.schedule !== "string"
        ) {
          continue;
        }
        const nextRunAt =
          typeof record.nextRunAt === "number" && Number.isFinite(record.nextRunAt)
            ? record.nextRunAt
            : computeNextRun(record.schedule)?.getTime() ?? null;
        routines.push({
          id: record.id,
          name: record.name,
          prompt: record.prompt,
          schedule: record.schedule,
          enabled: record.enabled !== false,
          askFirst: record.askFirst !== false,
          createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
          updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
          nextRunAt,
          lastRunAt: typeof record.lastRunAt === "number" ? record.lastRunAt : undefined,
          lastStatus:
            record.lastStatus === "ok" ||
            record.lastStatus === "error" ||
            record.lastStatus === "paused" ||
            record.lastStatus === "running"
              ? record.lastStatus
              : undefined,
          lastError: typeof record.lastError === "string" ? record.lastError : undefined,
          runCount: typeof record.runCount === "number" ? record.runCount : 0,
        });
      }
    }
    const runs: RoutineRun[] = [];
    if (Array.isArray(parsed.runs)) {
      for (const item of parsed.runs) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        if (
          typeof record.id !== "string" ||
          typeof record.routineId !== "string" ||
          typeof record.startedAt !== "number"
        ) {
          continue;
        }
        const status = record.status;
        if (status !== "ok" && status !== "error" && status !== "paused" && status !== "running") continue;
        runs.push({
          id: record.id,
          routineId: record.routineId,
          routineName: typeof record.routineName === "string" ? record.routineName : "Routine",
          startedAt: record.startedAt,
          finishedAt: typeof record.finishedAt === "number" ? record.finishedAt : undefined,
          status: status === "running" ? "paused" : status,
          output: typeof record.output === "string" ? record.output : undefined,
          error: typeof record.error === "string" ? record.error : undefined,
          durationMs: typeof record.durationMs === "number" ? record.durationMs : undefined,
        });
      }
    }
    return { routines: sortRoutines(routines), runs: runs.slice(0, MAX_RUNS) };
  } catch {
    return { routines: [], runs: [] };
  }
}

let snapshot: RoutinesSnapshot = readStored();
const listeners = new Set<() => void>();

function persist(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* private mode */
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      /* a detached view */
    }
  }
}

export function subscribeRoutines(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getRoutinesState(): RoutinesSnapshot {
  return snapshot;
}

/** Adds a routine after checking its task and schedule. */
export function createRoutine(input: RoutineInput): { routine?: Routine; error?: string } {
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) return { error: "A routine needs a task to do." };
  if (prompt.length > 2_000) return { error: "The task is too long. Keep it under 2,000 characters." };
  const schedule = String(input.schedule ?? "").trim();
  const problem = validateSchedule(schedule);
  if (problem) return { error: problem };
  const next = computeNextRun(schedule);
  if (!next) return { error: "The schedule has no next run." };
  const name = String(input.name ?? "").trim() || shortName(prompt);
  if (name.length > 80) return { error: "The name is too long. Keep it under 80 characters." };
  const now = Date.now();
  const routine: Routine = {
    id: uid("routine"),
    name,
    prompt,
    schedule,
    enabled: true,
    askFirst: input.askFirst !== false,
    createdAt: now,
    updatedAt: now,
    nextRunAt: next.getTime(),
    runCount: 0,
  };
  snapshot = { routines: sortRoutines([routine, ...snapshot.routines]), runs: snapshot.runs };
  persist();
  return { routine };
}

/** Changes one routine. Returns null on success, or a sentence about the problem. */
export function updateRoutine(
  id: string,
  patch: Partial<Pick<Routine, "name" | "prompt" | "schedule" | "askFirst" | "enabled">>,
): string | null {
  const existing = snapshot.routines.find((item) => item.id === id);
  if (!existing) return "That routine no longer exists.";
  const nextPrompt = patch.prompt !== undefined ? String(patch.prompt).trim() : existing.prompt;
  if (!nextPrompt) return "A routine needs a task to do.";
  if (nextPrompt.length > 2_000) return "The task is too long. Keep it under 2,000 characters.";
  const nextName =
    patch.name !== undefined ? String(patch.name).trim() || shortName(nextPrompt) : existing.name;
  if (nextName.length > 80) return "The name is too long. Keep it under 80 characters.";
  const nextSchedule = patch.schedule !== undefined ? String(patch.schedule).trim() : existing.schedule;
  const scheduleChanged = nextSchedule !== existing.schedule;
  if (scheduleChanged) {
    const problem = validateSchedule(nextSchedule);
    if (problem) return problem;
  }
  let nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
  let nextRunAt = existing.nextRunAt;
  if (scheduleChanged || (nextEnabled && !existing.enabled)) {
    const next = computeNextRun(nextSchedule);
    if (!next && nextEnabled) {
      return nextSchedule.startsWith("at:")
        ? "That date is in the past. Pick a future date."
        : "The schedule has no next run.";
    }
    nextRunAt = next ? next.getTime() : null;
  }
  if (!nextEnabled) nextRunAt = existing.nextRunAt;
  const updated: Routine = {
    ...existing,
    name: nextName,
    prompt: nextPrompt,
    schedule: nextSchedule,
    askFirst: patch.askFirst !== undefined ? patch.askFirst : existing.askFirst,
    enabled: nextEnabled,
    nextRunAt,
    updatedAt: Date.now(),
  };
  snapshot = {
    routines: sortRoutines(snapshot.routines.map((item) => (item.id === id ? updated : item))),
    runs: snapshot.runs,
  };
  persist();
  return null;
}

export function deleteRoutine(id: string): void {
  snapshot = {
    routines: snapshot.routines.filter((item) => item.id !== id),
    runs: snapshot.runs.filter((run) => run.routineId !== id),
  };
  persist();
}

export function setRoutineEnabled(id: string, enabled: boolean): string | null {
  return updateRoutine(id, { enabled });
}

export function deleteRun(id: string): void {
  snapshot = { routines: snapshot.routines, runs: snapshot.runs.filter((run) => run.id !== id) };
  persist();
}

/** "in 2 hours" / "4 min ago" / "due now". */
export function formatRelative(timestamp: number, now = Date.now()): string {
  const diff = timestamp - now;
  if (Math.abs(diff) < 45_000) return diff >= 0 ? "in under a minute" : "due now";
  const minutes = Math.round(Math.abs(diff) / 60_000);
  if (minutes < 60) return diff > 0 ? `in ${minutes} min` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return diff > 0 ? `in ${hours} hour${hours === 1 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  const days = Math.round(hours / 24);
  return diff > 0 ? `in ${days} day${days === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"} ago`;
}

/** One line for a routine: schedule plus the next (or last) run. */
export function routineWhen(routine: Routine, now = Date.now()): string {
  const base = describeSchedule(routine.schedule);
  if (!routine.enabled) return `${base} · paused`;
  if (routine.nextRunAt === null) return base;
  if (routine.nextRunAt <= now) return `${base} · due now`;
  return `${base} · next ${formatRelative(routine.nextRunAt, now)}`;
}

/** Describes a newly added routine for a spoken or typed reply. */
export function routineSavedLine(routine: Routine, now = Date.now()): string {
  return `Routine saved: ${routine.name}. ${routineWhen(routine, now)}.`;
}

let runningId: string | null = null;

function liveBusyNow(): boolean {
  if (runningId) return true;
  const live = getLiveState();
  // Listening does not block a routine: the Live pane cancels its mic as
  // soon as an outside run starts, so a routine can fire while Always is on.
  return live.active || live.phase === "approval";
}

async function executeRoutine(routine: Routine): Promise<void> {
  if (runningId) return;
  runningId = routine.id;
  const startedAt = Date.now();
  const run: RoutineRun = {
    id: uid("run"),
    routineId: routine.id,
    routineName: routine.name,
    startedAt,
    status: "running",
  };
  snapshot = {
    routines: snapshot.routines.map((item) =>
      item.id === routine.id
        ? { ...item, lastRunAt: startedAt, lastStatus: "running", lastError: undefined }
        : item,
    ),
    runs: [run, ...snapshot.runs].slice(0, MAX_RUNS),
  };
  persist();

  let outcome: LiveOutcome;
  try {
    outcome = await startLive(routine.prompt, {
      spoken: false,
      routine: { name: routine.name, askFirst: routine.askFirst },
    });
  } catch (error) {
    outcome = {
      status: "error",
      reply: error instanceof Error && error.message ? error.message : String(error ?? "The routine failed."),
    };
  }

  const finishedAt = Date.now();
  const status: RoutineRunStatus =
    outcome.status === "error" ? "error" : outcome.status === "paused" ? "paused" : "ok";
  const output = String(outcome.reply ?? "").slice(0, 4_000);
  const finished: RoutineRun = {
    ...run,
    finishedAt,
    status,
    output,
    error: status === "error" ? output.slice(0, 1_000) : undefined,
    durationMs: finishedAt - startedAt,
  };
  snapshot = {
    routines: sortRoutines(
      snapshot.routines.map((item) =>
        item.id === routine.id
          ? {
              ...item,
              lastStatus: status,
              lastError: status === "error" ? finished.error : status === "paused" ? output : undefined,
              runCount: item.runCount + 1,
            }
          : item,
      ),
    ),
    runs: snapshot.runs.map((item) => (item.id === run.id ? finished : item)),
  };
  runningId = null;
  persist();
}

/** Runs one routine now. Returns null when it started, or a sentence why not. */
export function runRoutineNow(id: string): string | null {
  const routine = snapshot.routines.find((item) => item.id === id);
  if (!routine) return "That routine no longer exists.";
  if (runningId) return "A routine is already running.";
  if (liveBusyNow()) return "Lantas Live is busy. Try again when it is idle.";
  void executeRoutine(routine);
  return null;
}

/**
 * Fires enabled routines whose time has come. A time that passed while the
 * app was closed fires once on the first tick, matching Fazm. Only one
 * routine runs at a time; another due routine waits for the next tick.
 */
export function tickRoutines(now = Date.now()): void {
  if (liveBusyNow()) return;
  const due = snapshot.routines
    .filter((item) => item.enabled && item.nextRunAt !== null && item.nextRunAt <= now)
    .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0));
  if (!due.length) return;
  const routine = due[0];
  let enabled = routine.enabled;
  let nextRunAt: number | null = null;
  if (routine.schedule.startsWith("at:")) {
    enabled = false;
  } else {
    const next = computeNextRun(routine.schedule, new Date(now));
    nextRunAt = next ? next.getTime() : null;
    if (!next) enabled = false;
  }
  const prepared: Routine = { ...routine, enabled, nextRunAt };
  snapshot = {
    routines: sortRoutines(snapshot.routines.map((item) => (item.id === routine.id ? prepared : item))),
    runs: snapshot.runs,
  };
  persist();
  void executeRoutine(prepared);
}

let timer: number | null = null;
let kickoff: number | null = null;

/** Starts the in-app scheduler. Safe to call more than once. */
export function startRoutineScheduler(): void {
  if (typeof window === "undefined" || timer !== null) return;
  timer = window.setInterval(() => tickRoutines(), POLL_MS);
  kickoff = window.setTimeout(() => {
    kickoff = null;
    tickRoutines();
  }, 1_500);
}

export function stopRoutineScheduler(): void {
  if (typeof window === "undefined") return;
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  if (kickoff !== null) {
    window.clearTimeout(kickoff);
    kickoff = null;
  }
}

/** True when a scheduled or manual routine run is in progress. */
export function routineRunning(): boolean {
  return runningId !== null;
}

export { parseRoutinePhrase };
