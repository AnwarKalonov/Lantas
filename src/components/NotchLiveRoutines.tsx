/**
 * Lantas Live routines pane.
 *
 * The routine list, enable switches, recent runs timeline and wording follow
 * Fazm's RoutinesSection.swift and CronJobStore.swift (MIT; Fazm). Lantas adds
 * a compact create/edit form and spoken creation through the Live input. See
 * THIRD_PARTY_NOTICES.md.
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { cx } from "../lib/util";
import {
  createRoutine,
  deleteRoutine,
  formatRelative,
  getRoutinesState,
  routineWhen,
  runRoutineNow,
  setRoutineEnabled,
  subscribeRoutines,
  updateRoutine,
  type Routine,
  type RoutineRunStatus,
} from "../lib/live/routines";
import { computeNextRun, describeSchedule, validateSchedule } from "../lib/live/schedule";
import { Icon } from "./Icons";

const PRESETS: { label: string; value: string }[] = [
  { label: "Every day · 9:00", value: "cron:0 9 * * *" },
  { label: "Weekdays · 9:00", value: "cron:0 9 * * 1-5" },
  { label: "Every hour", value: "every:3600" },
  { label: "Every 30 min", value: "every:1800" },
];

const STATUS_LABEL: Record<RoutineRunStatus, string> = {
  ok: "Done",
  error: "Failed",
  paused: "Paused",
  running: "Running",
};

function duration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function NotchLiveRoutines() {
  const store = useSyncExternalStore(subscribeRoutines, getRoutinesState);
  const [now, setNow] = useState(() => Date.now());
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [schedule, setSchedule] = useState("cron:0 9 * * 1-5");
  const [askFirst, setAskFirst] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expandedRun, setExpandedRun] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const scheduleCheck = useMemo(() => {
    const value = schedule.trim();
    if (!value) return { text: "Choose a schedule or type one below.", bad: true };
    const problem = validateSchedule(value);
    if (problem) return { text: problem, bad: true };
    const next = computeNextRun(value);
    return {
      text: `${describeSchedule(value)}${next ? ` · next ${formatRelative(next.getTime(), now)}` : ""}`,
      bad: false,
    };
  }, [schedule, now]);

  function openNew(): void {
    setEditingId(null);
    setName("");
    setPrompt("");
    setSchedule("cron:0 9 * * 1-5");
    setAskFirst(true);
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function openEdit(routine: Routine): void {
    setEditingId(routine.id);
    setName(routine.name);
    setPrompt(routine.prompt);
    setSchedule(routine.schedule);
    setAskFirst(routine.askFirst);
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function closeForm(): void {
    setFormOpen(false);
    setEditingId(null);
    setError("");
  }

  function save(event: FormEvent): void {
    event.preventDefault();
    setError("");
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setError("A routine needs a task to do.");
      return;
    }
    if (editingId) {
      const problem = updateRoutine(editingId, {
        name: name.trim(),
        prompt: cleanPrompt,
        schedule: schedule.trim(),
        askFirst,
      });
      if (problem) {
        setError(problem);
        return;
      }
    } else {
      const saved = createRoutine({
        name: name.trim() || undefined,
        prompt: cleanPrompt,
        schedule: schedule.trim(),
        askFirst,
      });
      if (saved.error || !saved.routine) {
        setError(saved.error ?? "The routine could not be saved.");
        return;
      }
    }
    setFormOpen(false);
    setEditingId(null);
    setNotice(editingId ? "Routine updated." : "Routine saved.");
  }

  function toggle(routine: Routine): void {
    setNotice("");
    const problem = setRoutineEnabled(routine.id, !routine.enabled);
    if (problem) setNotice(problem);
  }

  function runNow(routine: Routine): void {
    setNotice("");
    const problem = runRoutineNow(routine.id);
    setNotice(problem ?? `Started “${routine.name}”.`);
  }

  function remove(routine: Routine): void {
    if (typeof window !== "undefined" && !window.confirm(`Delete the routine “${routine.name}”?`)) {
      return;
    }
    deleteRoutine(routine.id);
    if (editingId === routine.id) closeForm();
    setNotice("Routine deleted.");
  }

  return (
    <div className="nn-live-routines">
      <div className="nn-routines-head">
        <div className="nn-routines-copy">
          <p className="nn-routines-sub">Recurring tasks that run on a schedule.</p>
          <p className="nn-routines-hint">
            Ask Live: “every weekday at 9am, check my calendar”.
          </p>
        </div>
        {!formOpen && (
          <button type="button" className="nn-btn is-primary" onClick={openNew}>
            <Icon name="plus" size={11} />
            New routine
          </button>
        )}
      </div>

      {formOpen && (
        <form className="nn-routine-form" onSubmit={save}>
          <div className="nn-routine-form-title">
            {editingId ? "Edit routine" : "New routine"}
          </div>
          <label className="nn-routine-field">
            <span>Name</span>
            <input
              className="nn-routine-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Morning check"
              maxLength={80}
            />
          </label>
          <label className="nn-routine-field">
            <span>Task</span>
            <textarea
              className="nn-routine-input nn-routine-textarea"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Check my calendar and tell me the next meeting"
              rows={2}
              maxLength={2000}
            />
          </label>
          <label className="nn-routine-field">
            <span>When</span>
            <input
              className="nn-routine-input"
              value={schedule}
              onChange={(event) => setSchedule(event.target.value)}
              placeholder="cron:0 9 * * 1-5"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <div className="nn-routine-presets" role="group" aria-label="Schedule presets">
            {PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                className={cx("nn-routine-preset", schedule.trim() === preset.value && "is-active")}
                onClick={() => setSchedule(preset.value)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className={cx("nn-routine-preview", scheduleCheck.bad && "is-bad")}>
            {scheduleCheck.text}
          </p>
          <p className="nn-routines-hint">
            Schedules use <code>cron:min hour day month weekday</code>,{" "}
            <code>every:seconds</code> or <code>at:ISO date</code>.
          </p>
          <div className="nn-routine-ask">
            <button
              type="button"
              role="switch"
              aria-checked={askFirst}
              aria-label="Ask before changes"
              className={cx("nn-live-switch", askFirst && "is-on")}
              onClick={() => setAskFirst((value) => !value)}
            />
            <div>
              <strong>Ask before changes</strong>
              <span>
                {askFirst
                  ? "The routine pauses when a step needs your approval."
                  : "The routine can click and type on its own."}
              </span>
            </div>
          </div>
          {error && (
            <div className="nn-routine-error" role="alert">
              {error}
            </div>
          )}
          <div className="nn-routine-form-actions">
            <button type="button" className="nn-btn" onClick={closeForm}>
              Cancel
            </button>
            <button type="submit" className="nn-btn is-primary" disabled={!prompt.trim()}>
              {editingId ? "Save" : "Add routine"}
            </button>
          </div>
        </form>
      )}

      {notice && (
        <div className="nn-live-notice" role="status">
          {notice}
        </div>
      )}

      {store.routines.length === 0 && !formOpen ? (
        <div className="nn-live-empty">
          <span className="nn-live-empty-icon">
            <Icon name="clock" size={26} />
          </span>
          <strong>No routines yet</strong>
          <p>
            Ask Live to set one up: “every weekday at 9am, summarize my unread
            emails”. The routine runs while Lantas is open.
          </p>
          <button type="button" className="nn-btn is-primary" onClick={openNew}>
            <Icon name="plus" size={11} />
            New routine
          </button>
        </div>
      ) : (
        <div className="nn-routines-list">
          {store.routines.map((routine) => (
            <div className={cx("nn-routine", !routine.enabled && "is-off")} key={routine.id}>
              <button
                type="button"
                role="switch"
                aria-checked={routine.enabled}
                aria-label={routine.enabled ? `Pause ${routine.name}` : `Turn on ${routine.name}`}
                title={routine.enabled ? "Pause this routine" : "Turn this routine on"}
                className={cx("nn-live-switch", routine.enabled && "is-on")}
                onClick={() => toggle(routine)}
              />
              <div className="nn-routine-main" title={routine.prompt}>
                <strong>{routine.name}</strong>
                <span className="nn-routine-when">{routineWhen(routine, now)}</span>
                <span className="nn-routine-prompt">{routine.prompt}</span>
              </div>
              <div className="nn-routine-actions">
                <button
                  type="button"
                  className="nn-icon-btn"
                  aria-label={`Run ${routine.name} now`}
                  title="Run now"
                  onClick={() => runNow(routine)}
                >
                  <Icon name="play" size={11} />
                </button>
                <button
                  type="button"
                  className="nn-icon-btn"
                  aria-label={`Edit ${routine.name}`}
                  title="Edit"
                  onClick={() => openEdit(routine)}
                >
                  <Icon name="pencil" size={11} />
                </button>
                <button
                  type="button"
                  className="nn-icon-btn"
                  aria-label={`Delete ${routine.name}`}
                  title="Delete"
                  onClick={() => remove(routine)}
                >
                  <Icon name="trash" size={11} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="nn-routine-runs">
        <div className="nn-routines-label">
          <span>Recent runs</span>
          <span className="nn-live-navcount">{store.runs.length}</span>
        </div>
        {store.runs.length === 0 ? (
          <p className="nn-routines-emptyline">
            No runs yet. They appear here when a routine fires.
          </p>
        ) : (
          store.runs.slice(0, 14).map((run) => {
            const open = expandedRun === run.id;
            const text = run.status === "error" ? run.error || run.output : run.output || run.error;
            return (
              <div className={cx("nn-run", open && "is-open")} key={run.id}>
                <button
                  type="button"
                  className="nn-run-row"
                  aria-expanded={open}
                  onClick={() => setExpandedRun(open ? null : run.id)}
                >
                  <span className={cx("nn-run-badge", `is-${run.status}`)}>
                    {STATUS_LABEL[run.status]}
                  </span>
                  <span className="nn-run-name">{run.routineName}</span>
                  <span className="nn-run-time">
                    {formatRelative(run.startedAt, now)}
                    {run.durationMs !== undefined ? ` · ${duration(run.durationMs)}` : ""}
                  </span>
                </button>
                {open && (
                  <pre className={cx("nn-run-out", run.status === "error" && "is-error")}>
                    {text?.trim() || "This run had no output."}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
