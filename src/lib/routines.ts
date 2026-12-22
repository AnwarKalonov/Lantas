/**
 * Routines and automations.
 *
 * A routine is a prompt Lantas runs on a schedule: every morning, every
 * weekday, on the first of the month, or any standard five-field cron. The
 * app starts the actual chat turn (see RoutinesView's onRunNow prop); this
 * module owns the stored list, the run log and the cron clock that says when
 * a routine is due next.
 *
 * Storage is local: `lantas.routines.v1` and `lantas.routineRuns.v1`.
 * Nothing here talks to a provider or a network.
 */

export interface Routine {
  id: string;
  name: string;
  prompt: string;
  /** Standard five-field cron: minute hour day-of-month month day-of-week. */
  schedule: string;
  enabled: boolean;
  /** Show a desktop notice when a run finishes. */
  notify: boolean;
  createdAt: number;
  updatedAt: number;
  /** Next scheduled fire time in ms, or null while paused. */
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: "done" | "failed" | null;
}

export interface RoutineRun {
  id: string;
  routineId: string;
  routineName: string;
  startedAt: number;
  finishedAt: number | null;
  status: "running" | "done" | "failed";
  /** The chat thread the run opened, so the log can link to it. */
  sessionId: string | null;
  summary: string;
}

export interface RoutineInput {
  name: string;
  prompt: string;
  schedule: string;
  enabled?: boolean;
  notify?: boolean;
}

export const CRON_PRESETS: Array<{ label: string; cron: string }> = [
  { label: "Every day at 9:00", cron: "0 9 * * *" },
  { label: "Every weekday at 9:00", cron: "0 9 * * 1-5" },
  { label: "Every Monday at 9:00", cron: "0 9 * * 1" },
  { label: "Every hour", cron: "0 * * * *" },
  { label: "Every 15 minutes", cron: "*/15 * * * *" },
  { label: "Every Sunday at 18:00", cron: "0 18 * * 0" },
  { label: "First of the month at 9:00", cron: "0 9 1 * *" },
];

const ROUTINES_KEY = "lantas.routines.v1";
const RUNS_KEY = "lantas.routineRuns.v1";
const MAX_RUNS = 200;
const MAX_SUMMARY = 600;
const STALE_RUN_MS = 30 * 60 * 1000;
const CRON_WINDOW_MS = 4 * 366 * 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ store -- */

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* one broken listener must not stop the rest */
    }
  }
}

function newId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through to the timestamp id */
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cleanSchedule(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

function finiteNumber(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function cleanRoutine(raw: any): Routine | null {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
  const schedule = cleanSchedule(raw.schedule);
  if (!id || !name || !prompt.trim() || !cronValid(schedule)) return null;
  const enabled = raw.enabled !== false;
  const createdAt = finiteNumber(raw.createdAt) ?? Date.now();
  const updatedAt = finiteNumber(raw.updatedAt) ?? createdAt;
  return {
    id,
    name,
    prompt,
    schedule,
    enabled,
    notify: raw.notify !== false,
    createdAt,
    updatedAt,
    nextRunAt: enabled ? finiteNumber(raw.nextRunAt) : null,
    lastRunAt: finiteNumber(raw.lastRunAt),
    lastStatus: raw.lastStatus === "done" || raw.lastStatus === "failed" ? raw.lastStatus : null,
  };
}

function persistRoutines(list: Routine[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(ROUTINES_KEY, JSON.stringify(list));
  } catch {
    /* private mode or a full quota: the page still works without saving */
  }
}

function persistRuns(list: RoutineRun[]): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(RUNS_KEY, JSON.stringify(list.slice(0, MAX_RUNS)));
  } catch {
    /* ignore a full quota */
  }
}

export function loadRoutines(): Routine[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = JSON.parse(store.getItem(ROUTINES_KEY) ?? "[]");
    const list: any[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.routines)
        ? raw.routines
        : [];
    const routines: Routine[] = [];
    for (const item of list) {
      const routine = cleanRoutine(item);
      if (routine) routines.push(routine);
    }
    return routines;
  } catch {
    return [];
  }
}

function cleanRun(raw: any): RoutineRun | null {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id : "";
  const routineId = typeof raw.routineId === "string" && raw.routineId ? raw.routineId : "";
  if (!id || !routineId) return null;
  const status: RoutineRun["status"] =
    raw.status === "done" || raw.status === "failed" || raw.status === "running"
      ? raw.status
      : "failed";
  const startedAt = finiteNumber(raw.startedAt) ?? Date.now();
  return {
    id,
    routineId,
    routineName: typeof raw.routineName === "string" && raw.routineName ? raw.routineName : "Routine",
    startedAt,
    finishedAt: finiteNumber(raw.finishedAt),
    status,
    sessionId: typeof raw.sessionId === "string" && raw.sessionId ? raw.sessionId : null,
    summary: typeof raw.summary === "string" ? raw.summary.slice(0, MAX_SUMMARY) : "",
  };
}

export function loadRuns(): RoutineRun[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = JSON.parse(store.getItem(RUNS_KEY) ?? "[]");
    const list: any[] = Array.isArray(raw) ? raw : [];
    const runs: RoutineRun[] = [];
    let corrected = false;
    for (const item of list) {
      const run = cleanRun(item);
      if (!run) continue;
      // A run left "running" by a closed app should not spin forever.
      if (run.status === "running" && Date.now() - run.startedAt > STALE_RUN_MS) {
        run.status = "failed";
        run.finishedAt = run.startedAt + STALE_RUN_MS;
        if (!run.summary) run.summary = "Interrupted before it finished.";
        corrected = true;
      }
      runs.push(run);
    }
    runs.sort((a, b) => b.startedAt - a.startedAt);
    const capped = runs.slice(0, MAX_RUNS);
    if (corrected) persistRuns(capped);
    return capped;
  } catch {
    return [];
  }
}

/**
 * Marks runs left "running" by a closed or crashed app as failed. Called once
 * when Lantas starts, so a routine's Run now button is never stuck and the
 * history does not claim a run is still going.
 */
export function recoverInterruptedRuns(): number {
  const runs = loadRuns();
  const now = Date.now();
  let changed = 0;
  const next = runs.map((run) => {
    if (run.status !== "running") return run;
    changed += 1;
    return {
      ...run,
      status: "failed" as const,
      finishedAt: run.finishedAt ?? now,
      summary: run.summary || "Interrupted when Lantas closed.",
    };
  });
  if (!changed) return 0;
  persistRuns(next);
  emit();
  return changed;
}

export function subscribeRoutines(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** This routine's runs, newest first. */
export function runsFor(routineId: string): RoutineRun[] {
  return loadRuns().filter((run) => run.routineId === routineId);
}

export function createRoutine(input: RoutineInput): Routine {
  const now = Date.now();
  const schedule = cleanSchedule(input.schedule);
  const enabled = input.enabled !== false;
  const routine: Routine = {
    id: newId("rt"),
    name: input.name.trim() || "Untitled routine",
    prompt: input.prompt.trim(),
    schedule,
    enabled,
    notify: input.notify !== false,
    createdAt: now,
    updatedAt: now,
    nextRunAt: enabled && cronValid(schedule) ? cronNext(schedule, now) : null,
    lastRunAt: null,
    lastStatus: null,
  };
  const list = loadRoutines();
  list.unshift(routine);
  persistRoutines(list);
  emit();
  return routine;
}

export function updateRoutine(id: string, patch: Partial<RoutineInput>): Routine | null {
  const list = loadRoutines();
  const index = list.findIndex((routine) => routine.id === id);
  if (index < 0) return null;
  const current = list[index]!;
  const now = Date.now();
  const name = patch.name !== undefined ? patch.name.trim() || current.name : current.name;
  const prompt = patch.prompt !== undefined ? patch.prompt.trim() : current.prompt;
  const schedule = patch.schedule !== undefined ? cleanSchedule(patch.schedule) : current.schedule;
  const enabled = patch.enabled !== undefined ? patch.enabled : current.enabled;
  const notify = patch.notify !== undefined ? patch.notify : current.notify;
  const scheduleChanged = schedule !== current.schedule;
  const enabledChanged = enabled !== current.enabled;
  let nextRunAt = current.nextRunAt;
  if (!enabled) {
    nextRunAt = null;
  } else if (scheduleChanged || enabledChanged || nextRunAt === null) {
    nextRunAt = cronValid(schedule) ? cronNext(schedule, now) : null;
  }
  const updated: Routine = {
    ...current,
    name,
    prompt,
    schedule,
    enabled,
    notify,
    updatedAt: now,
    nextRunAt,
  };
  list[index] = updated;
  persistRoutines(list);
  emit();
  return updated;
}

export function toggleRoutine(id: string, enabled?: boolean): Routine | null {
  const current = loadRoutines().find((routine) => routine.id === id);
  if (!current) return null;
  return updateRoutine(id, { enabled: enabled ?? !current.enabled });
}

export function deleteRoutine(id: string): void {
  const list = loadRoutines();
  const next = list.filter((routine) => routine.id !== id);
  if (next.length === list.length) return;
  persistRoutines(next);
  persistRuns(loadRuns().filter((run) => run.routineId !== id));
  emit();
}

/** Records the start of a manual or scheduled run and returns the run id. */
export function startRun(routineId: string): string {
  const routines = loadRoutines();
  const routine = routines.find((item) => item.id === routineId);
  const now = Date.now();
  const run: RoutineRun = {
    id: newId("run"),
    routineId,
    routineName: routine?.name ?? "Routine",
    startedAt: now,
    finishedAt: null,
    status: "running",
    sessionId: null,
    summary: "",
  };
  persistRuns([run, ...loadRuns()]);
  if (routine) {
    routine.lastRunAt = now;
    routine.updatedAt = now;
    persistRoutines(routines);
  }
  emit();
  return run.id;
}

export function finishRun(
  runId: string,
  patch: { status: "done" | "failed"; sessionId?: string | null; summary?: string },
): void {
  const runs = loadRuns();
  const index = runs.findIndex((run) => run.id === runId);
  if (index < 0) return;
  const current = runs[index]!;
  const summary = (patch.summary ?? current.summary).replace(/\s+/g, " ").trim().slice(0, MAX_SUMMARY);
  const finished: RoutineRun = {
    ...current,
    status: patch.status,
    finishedAt: Date.now(),
    sessionId: patch.sessionId !== undefined ? patch.sessionId : current.sessionId,
    summary,
  };
  runs[index] = finished;
  persistRuns(runs);
  const routines = loadRoutines();
  const routine = routines.find((item) => item.id === finished.routineId);
  if (routine) {
    routine.lastStatus = patch.status;
    routine.updatedAt = Date.now();
    persistRoutines(routines);
  }
  emit();
}

/**
 * Called on a timer by the app. Returns the routines that are due now. Each
 * due routine's next run is moved forward before it is returned, so it fires
 * once per slot. Enabled routines with no next run get one without firing.
 */
export function tickRoutines(now = Date.now()): Routine[] {
  const list = loadRoutines();
  const due: Routine[] = [];
  let changed = false;
  for (const routine of list) {
    if (!routine.enabled) {
      if (routine.nextRunAt !== null) {
        routine.nextRunAt = null;
        changed = true;
      }
      continue;
    }
    if (routine.nextRunAt === null) {
      routine.nextRunAt = cronValid(routine.schedule) ? cronNext(routine.schedule, now) : null;
      changed = true;
      continue;
    }
    if (routine.nextRunAt <= now) {
      const slot = routine.nextRunAt;
      // Catch up once: an app that was closed or asleep past one or more
      // slots runs the routine one time here, then moves the clock straight
      // to the next future slot. It never fires a backlog of old runs.
      routine.nextRunAt = cronValid(routine.schedule) ? cronNext(routine.schedule, now) : null;
      // A manual Run now after this slot already covered it; skip the tick so
      // the same slot never runs twice.
      const covered = routine.lastRunAt !== null && routine.lastRunAt >= slot;
      if (!covered) due.push(routine);
      changed = true;
    }
  }
  if (changed) {
    persistRoutines(list);
    emit();
  }
  return due;
}

/* ------------------------------------------------------------------- cron -- */

const MONTH_ALIASES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const DAY_ALIASES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const MONTH_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
  domStar: boolean;
  dowStar: boolean;
}

function parseValue(
  raw: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
): number | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  if (aliases && Object.prototype.hasOwnProperty.call(aliases, key)) {
    return aliases[key]!;
  }
  if (!/^\d+$/.test(key)) return null;
  const value = Number(key);
  if (!Number.isFinite(value) || value < min || value > max) return null;
  return value;
}

function parseField(
  raw: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
): Set<number> | null {
  const text = raw.trim();
  if (!text) return null;
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const piece = part.trim();
    if (!piece) return null;
    const sections = piece.split("/");
    if (sections.length > 2) return null;
    const rangePart = sections[0]!.trim();
    let step = 1;
    if (sections.length === 2) {
      const stepText = sections[1]!.trim();
      if (!/^\d+$/.test(stepText)) return null;
      step = Number(stepText);
      if (!Number.isFinite(step) || step < 1 || step > max - min + 1) return null;
    }
    let start: number;
    let end: number;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else {
      const dash = rangePart.indexOf("-");
      if (dash > 0) {
        const left = parseValue(rangePart.slice(0, dash), min, max, aliases);
        const right = parseValue(rangePart.slice(dash + 1), min, max, aliases);
        if (left === null || right === null || left > right) return null;
        start = left;
        end = right;
      } else {
        const single = parseValue(rangePart, min, max, aliases);
        if (single === null) return null;
        start = single;
        // "5/10" means every 10 starting at 5, up to the top of the field.
        end = sections.length === 2 ? max : single;
      }
    }
    for (let value = start; value <= end; value += step) out.add(value);
  }
  return out.size ? out : null;
}

function parseCron(expr: string): CronSpec | null {
  if (typeof expr !== "string") return null;
  const clean = expr.trim().replace(/\s+/g, " ");
  if (!clean) return null;
  const fields = clean.split(" ");
  if (fields.length !== 5) return null;
  const [minRaw, hourRaw, domRaw, monRaw, dowRaw] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  const minutes = parseField(minRaw, 0, 59);
  const hours = parseField(hourRaw, 0, 23);
  const doms = parseField(domRaw, 1, 31);
  const months = parseField(monRaw, 1, 12, MONTH_ALIASES);
  const dowSet = parseField(dowRaw, 0, 7, DAY_ALIASES);
  if (!minutes || !hours || !doms || !months || !dowSet) return null;
  const dows = new Set<number>();
  for (const day of dowSet) dows.add(day === 7 ? 0 : day);
  if (!minutes.size || !hours.size || !doms.size || !months.size || !dows.size) return null;
  return {
    minutes,
    hours,
    doms,
    months,
    dows,
    domStar: domRaw.trim().startsWith("*"),
    dowStar: dowRaw.trim().startsWith("*"),
  };
}

/** True when the expression is a valid five-field cron schedule. */
export function cronValid(expr: string): boolean {
  return parseCron(expr) !== null;
}

function dayMatches(spec: CronSpec, date: Date): boolean {
  const dom = spec.doms.has(date.getDate());
  const dow = spec.dows.has(date.getDay());
  // Standard cron: when both day fields are restricted, either one may match.
  if (!spec.domStar && !spec.dowStar) return dom || dow;
  return dom && dow;
}

/**
 * The next time a schedule fires, strictly after `afterMs`, in local time.
 * Returns null when the expression is invalid or never occurs (for example
 * February 31).
 */
export function cronNext(expr: string, afterMs: number): number | null {
  const spec = parseCron(expr);
  if (!spec || !Number.isFinite(afterMs)) return null;
  const limit = afterMs + CRON_WINDOW_MS;
  const cursor = new Date(afterMs);
  cursor.setSeconds(0, 0);
  cursor.setMilliseconds(0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  for (let guard = 0; guard < 200_000; guard += 1) {
    const at = cursor.getTime();
    if (!Number.isFinite(at) || at > limit) return null;
    if (!spec.months.has(cursor.getMonth() + 1)) {
      cursor.setDate(1);
      cursor.setHours(0, 0, 0, 0);
      cursor.setMonth(cursor.getMonth() + 1);
      continue;
    }
    if (!dayMatches(spec, cursor)) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }
    if (!spec.hours.has(cursor.getHours())) {
      cursor.setMinutes(0, 0, 0);
      cursor.setHours(cursor.getHours() + 1);
      continue;
    }
    if (!spec.minutes.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
      continue;
    }
    return at;
  }
  return null;
}

/** The next `count` fire times for a schedule, soonest first. */
export function nextRuns(expr: string, fromMs = Date.now(), count = 3): number[] {
  const out: number[] = [];
  let cursor = fromMs;
  for (let index = 0; index < count; index += 1) {
    const next = cronNext(expr, cursor);
    if (next === null) break;
    out.push(next);
    cursor = next;
  }
  return out;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** A short plain-English description of a cron schedule. */
export function cronText(expr: string): string {
  const spec = parseCron(expr);
  const clean = cleanSchedule(expr);
  if (!spec) return `Cron: ${clean || "—"}`;
  const [minRaw, hourRaw] = clean.split(" ") as [string, string];

  const allHours = spec.hours.size === 24;
  const allDoms = spec.doms.size === 31;
  const allMonths = spec.months.size === 12;
  const allDows = spec.dows.size === 7;

  // Every N minutes: a minute step with every other field open.
  const minuteStep = /^\*\/(\d+)$/.exec(minRaw);
  if (allHours && allDoms && allMonths && allDows) {
    if (minRaw === "*") return "Every minute";
    if (minuteStep) {
      const step = Number(minuteStep[1]);
      return step === 1 ? "Every minute" : `Every ${step} minutes`;
    }
  }

  const singleHour = spec.hours.size === 1 ? [...spec.hours][0]! : null;
  const singleMinute = spec.minutes.size === 1 ? [...spec.minutes][0]! : null;
  const at = singleHour !== null && singleMinute !== null ? `${pad2(singleHour)}:${pad2(singleMinute)}` : null;

  // Every hour patterns: every day, every month, every weekday.
  if (allHours && allDoms && allMonths && allDows) {
    if (singleMinute !== null) {
      return singleMinute === 0 ? "Every hour" : `Every hour at :${pad2(singleMinute)}`;
    }
    if (spec.minutes.size <= 5) {
      const times = [...spec.minutes]
        .sort((a, b) => a - b)
        .map((minute) => `:${pad2(minute)}`)
        .join(", ");
      return `Every hour at ${times}`;
    }
  }

  // Every N hours at one minute.
  const hourStep = /^\*\/(\d+)$/.exec(hourRaw);
  if (hourStep && allDoms && allMonths && allDows && singleMinute !== null) {
    const every = `Every ${Number(hourStep[1])} hours`;
    return singleMinute === 0 ? every : `${every} at :${pad2(singleMinute)}`;
  }

  if (!at) return `Cron: ${clean}`;

  // Weekly: day-of-week restricted, day-of-month open.
  if (allDoms && allMonths && !allDows) {
    const days = [...spec.dows].sort((a, b) => a - b);
    if (days.length === 5 && days.every((day, index) => day === index + 1)) {
      return `Every weekday at ${at}`;
    }
    if (days.length === 1) return `Every ${DAY_FULL[days[0]!]} at ${at}`;
    if (days.length <= 3) return `Every ${days.map((day) => DAY_FULL[day]).join(", ")} at ${at}`;
    return `Every ${days.map((day) => DAY_SHORT[day]).join(", ")} at ${at}`;
  }

  // Every day.
  if (allDoms && allMonths && allDows) return `Every day at ${at}`;

  // Monthly on chosen days.
  if (allMonths && !allDoms && allDows) {
    const days = [...spec.doms].sort((a, b) => a - b);
    if (days.length === 1) return `On day ${days[0]} of every month at ${at}`;
    return `On days ${days.join(", ")} of every month at ${at}`;
  }

  // Chosen months only.
  if (!allMonths && allDows) {
    const months = [...spec.months].sort((a, b) => a - b);
    const monthText = months.map((month) => MONTH_FULL[month - 1]).join(", ");
    if (allDoms) return `Every day in ${monthText} at ${at}`;
    const days = [...spec.doms].sort((a, b) => a - b);
    if (months.length === 1 && days.length === 1) {
      return `Every year on ${monthText} ${days[0]} at ${at}`;
    }
    const dayText = days.length === 1 ? `day ${days[0]}` : `days ${days.join(", ")}`;
    return `On ${dayText} of ${monthText} at ${at}`;
  }

  return `Cron: ${clean}`;
}
