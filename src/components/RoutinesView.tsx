import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import {
  CRON_PRESETS,
  cronText,
  cronValid,
  createRoutine,
  deleteRoutine,
  loadRoutines,
  loadRuns,
  nextRuns,
  subscribeRoutines,
  toggleRoutine,
  updateRoutine,
  type Routine,
  type RoutineRun,
} from "../lib/routines";
import { Icon } from "./Icons";
import "../styles-routines.css";

interface RoutinesViewProps {
  /** Routine ids with a turn in flight right now. */
  running: Record<string, boolean>;
  /** Starts a routine turn (the app opens a new chat thread and runs it). */
  onRunNow: (routine: Routine) => void;
  /** Jumps to the chat thread a finished run opened. */
  onOpenSession: (sessionId: string) => void;
}

interface Draft {
  id: string | null;
  name: string;
  prompt: string;
  schedule: string;
  customCron: boolean;
  enabled: boolean;
  notify: boolean;
}

interface Template {
  name: string;
  prompt: string;
  schedule: string;
}

const TEMPLATES: Template[] = [
  {
    name: "Morning brief",
    schedule: "0 8 * * *",
    prompt:
      "Give me a short morning brief: today's date, any unread email that needs a reply, and my top 3 priorities.",
  },
  {
    name: "Inbox check",
    schedule: "0 9 * * 1-5",
    prompt:
      "Search my inbox for unread messages from the last 24 hours and list what needs a reply.",
  },
  {
    name: "Monitor the web",
    schedule: "0 */2 * * *",
    prompt:
      "Check the top technology news right now and list only what changed since the last run.",
  },
  {
    name: "Weekly review",
    schedule: "0 16 * * 5",
    prompt:
      "Review what I worked on this week from my project files and write a short weekly review.",
  },
];

/* ------------------------------------------------------------------ time -- */

function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return `Today ${time}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  const day = date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" as const }),
  });
  return `${day} ${time}`;
}

function formatStamp(timestamp: number): string {
  const date = new Date(timestamp);
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${day} ${time}`;
}

function formatDuration(run: RoutineRun): string {
  if (!run.finishedAt) return run.status === "running" ? "In progress" : "";
  const seconds = Math.max(0, Math.round((run.finishedAt - run.startedAt) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function relativeTime(timestamp: number): string {
  const diff = timestamp - Date.now();
  const abs = Math.abs(diff);
  if (abs < 60_000) return diff >= 0 ? "in under a minute" : "just now";
  const mins = Math.round(abs / 60_000);
  if (mins < 60) return diff >= 0 ? `in ${mins} min` : `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return diff >= 0 ? `in ${hours} h` : `${hours} h ago`;
  const days = Math.round(hours / 24);
  return diff >= 0 ? `in ${days} d` : `${days} d ago`;
}

function statusLabel(status: "running" | "done" | "failed" | null): string {
  if (status === "running") return "Running";
  if (status === "done") return "Done";
  if (status === "failed") return "Failed";
  return "Never run";
}

function statusClass(status: "running" | "done" | "failed" | null): string {
  if (status === "running") return "is-running";
  if (status === "done") return "is-done";
  if (status === "failed") return "is-failed";
  return "is-idle";
}

/* ------------------------------------------------------------------ view -- */

export function RoutinesView({ running, onRunNow, onOpenSession }: RoutinesViewProps) {
  const { notify } = useStore();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [, setTick] = useState(0);

  const refresh = useCallback(() => {
    setRoutines(loadRoutines());
    setRuns(loadRuns());
  }, []);

  useEffect(() => {
    refresh();
    return subscribeRoutines(refresh);
  }, [refresh]);

  // Keeps "Next run … in 2 h" labels honest without a reload.
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const closeEditor = useCallback(() => setDraft(null), []);

  const openEditor = (routine?: Routine, template?: Template) => {
    if (routine) {
      setDraft({
        id: routine.id,
        name: routine.name,
        prompt: routine.prompt,
        schedule: routine.schedule,
        customCron: !CRON_PRESETS.some((preset) => preset.cron === routine.schedule),
        enabled: routine.enabled,
        notify: routine.notify,
      });
      return;
    }
    if (template) {
      setDraft({
        id: null,
        name: template.name,
        prompt: template.prompt,
        schedule: template.schedule,
        customCron: !CRON_PRESETS.some((preset) => preset.cron === template.schedule),
        enabled: true,
        notify: true,
      });
      return;
    }
    setDraft({
      id: null,
      name: "",
      prompt: "",
      schedule: "0 9 * * *",
      customCron: false,
      enabled: true,
      notify: true,
    });
  };

  const saveDraft = useCallback(
    (next: Draft) => {
      const name = next.name.trim();
      const prompt = next.prompt.trim();
      const schedule = next.schedule.trim().replace(/\s+/g, " ");
      if (!name || !prompt || !cronValid(schedule)) return;
      if (next.id) {
        const updated = updateRoutine(next.id, {
          name,
          prompt,
          schedule,
          enabled: next.enabled,
          notify: next.notify,
        });
        if (updated) notify(`Routine “${updated.name}” updated`);
      } else {
        const created = createRoutine({
          name,
          prompt,
          schedule,
          enabled: next.enabled,
          notify: next.notify,
        });
        notify(`Routine “${created.name}” created`);
      }
      setDraft(null);
    },
    [notify],
  );

  const removeRoutine = (routine: Routine) => {
    if (!window.confirm(`Delete “${routine.name}”? Its run history is removed too.`)) return;
    deleteRoutine(routine.id);
    notify(`Routine “${routine.name}” deleted`);
  };

  const runsByRoutine = useMemo(() => {
    const map = new Map<string, RoutineRun[]>();
    for (const run of runs) {
      const list = map.get(run.routineId);
      if (list) list.push(run);
      else map.set(run.routineId, [run]);
    }
    return map;
  }, [runs]);

  return (
    <div className="page rt-page">
      <header className="rt-head">
        <div className="rt-head-copy">
          <h1>Routines</h1>
          <p className="rt-lede">
            Automations that run Lantas on a schedule. Each run starts a new chat thread with your
            prompt.
          </p>
        </div>
        <div className="rt-head-actions">
          <button type="button" className="button-primary" onClick={() => openEditor()}>
            <Icon name="plus" size={14} />
            New routine
          </button>
        </div>
      </header>

      <div className="rt-body">
        {routines.length === 0 ? (
          <section className="rt-empty">
            <div className="rt-empty-copy">
              <h2>No routines yet</h2>
              <p>
                Start from a template, or write your own. Each run opens a new chat thread, so you
                can read the result or keep the conversation going.
              </p>
            </div>
            <div className="rt-templates">
              {TEMPLATES.map((template) => (
                <button
                  type="button"
                  key={template.name}
                  className="rt-template"
                  onClick={() => openEditor(undefined, template)}
                >
                  <span className="rt-template-head">
                    <span className="rt-template-name">{template.name}</span>
                    <Icon name="plus" size={13} />
                  </span>
                  <span className="rt-template-when">
                    <Icon name="clock" size={11} />
                    {cronText(template.schedule)}
                  </span>
                  <span className="rt-template-prompt">{template.prompt}</span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <div className="rt-list">
            {routines.map((routine) => {
              const history = runsByRoutine.get(routine.id) ?? [];
              const lastRun = history[0];
              const activeRun = history.some((run) => run.status === "running");
              const busy = Boolean(running[routine.id]) || activeRun;
              const status: "running" | "done" | "failed" | null = busy
                ? "running"
                : (routine.lastStatus ??
                  (lastRun && lastRun.status !== "running" ? lastRun.status : null));
              const open = Boolean(expanded[routine.id]);

              return (
                <article className="rt-card" key={routine.id}>
                  <div className="rt-card-main">
                    <div className="rt-card-head">
                      <div className="rt-card-title-wrap">
                        <h2 className="rt-card-title">{routine.name}</h2>
                        <p className="rt-card-schedule">
                          <Icon name="calendar" size={12} />
                          <span>{cronText(routine.schedule)}</span>
                          <code className="rt-cron">{routine.schedule}</code>
                        </p>
                      </div>
                      <div className="rt-card-controls">
                        <span className={cx("rt-chip", statusClass(status))}>
                          {status === "running" && (
                            <Icon name="loader" size={11} className="rt-spin" />
                          )}
                          {statusLabel(status)}
                        </span>
                        <span
                          role="switch"
                          aria-checked={routine.enabled}
                          aria-label={`${routine.enabled ? "Pause" : "Enable"} ${routine.name}`}
                          tabIndex={0}
                          className={cx("switch", routine.enabled && "is-on")}
                          onClick={() => toggleRoutine(routine.id)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ") return;
                            event.preventDefault();
                            toggleRoutine(routine.id);
                          }}
                        >
                          <span className="switch-knob" />
                        </span>
                      </div>
                    </div>

                    <p className="rt-prompt">{routine.prompt}</p>

                    <p className="rt-meta">
                      {routine.enabled && routine.nextRunAt !== null ? (
                        <>
                          Next run {formatClock(routine.nextRunAt)} ·{" "}
                          {relativeTime(routine.nextRunAt)}
                        </>
                      ) : routine.enabled ? (
                        "Next run is being scheduled"
                      ) : (
                        "Paused — it will not run on its own"
                      )}
                      {lastRun ? ` · Last run ${formatStamp(lastRun.startedAt)}` : ""}
                    </p>
                  </div>

                  <div className="rt-card-foot">
                    <div className="rt-actions">
                      <button
                        type="button"
                        className="button-primary small"
                        disabled={busy}
                        onClick={() => onRunNow(routine)}
                      >
                        <Icon
                          name={busy ? "loader" : "play"}
                          size={12}
                          className={busy ? "rt-spin" : undefined}
                        />
                        {busy ? "Running…" : "Run now"}
                      </button>
                      <button
                        type="button"
                        className="button-quiet small"
                        onClick={() => openEditor(routine)}
                      >
                        <Icon name="pencil" size={12} />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="button-quiet small"
                        aria-expanded={open}
                        onClick={() =>
                          setExpanded((prev) => ({ ...prev, [routine.id]: !prev[routine.id] }))
                        }
                      >
                        <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
                        History{history.length ? ` (${history.length})` : ""}
                      </button>
                    </div>
                    <button
                      type="button"
                      className="text-button rt-delete"
                      onClick={() => removeRoutine(routine)}
                    >
                      <Icon name="trash" size={12} />
                      Delete
                    </button>
                  </div>

                  {open && (
                    <div className="rt-history">
                      {history.length === 0 ? (
                        <p className="rt-history-empty">
                          No runs yet. Press Run now to start one.
                        </p>
                      ) : (
                        <ul className="rt-runs">
                          {history.map((run) => {
                            const sessionId = run.sessionId;
                            return (
                              <li className="rt-run" key={run.id}>
                                <div className="rt-run-head">
                                  <span className={cx("rt-chip rt-chip-sm", statusClass(run.status))}>
                                    {statusLabel(run.status)}
                                  </span>
                                  <span className="rt-run-time">
                                    {formatStamp(run.startedAt)}
                                  </span>
                                  <span className="rt-run-duration">{formatDuration(run)}</span>
                                  {sessionId && (
                                    <button
                                      type="button"
                                      className="text-button rt-open-chat"
                                      onClick={() => onOpenSession(sessionId)}
                                    >
                                      Open chat
                                      <Icon name="chevronRight" size={11} />
                                    </button>
                                  )}
                                </div>
                                {run.summary ? (
                                  <p className="rt-run-summary">{run.summary}</p>
                                ) : run.status === "running" ? (
                                  <p className="rt-run-summary is-muted">
                                    Lantas is working on this run…
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <p className="rt-note">
          Routines run while Lantas is open. Each run uses your current default model and the
          permissions you granted.
        </p>
      </div>

      {draft && (
        <RoutineEditor
          key={draft.id ?? "new"}
          initial={draft}
          onSave={saveDraft}
          onClose={closeEditor}
        />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- editor -- */

function RoutineEditor({
  initial,
  onSave,
  onClose,
}: {
  initial: Draft;
  onSave: (draft: Draft) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<Draft>(initial);
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const schedule = form.schedule.trim().replace(/\s+/g, " ");
  const scheduleOk = cronValid(schedule);
  const nextTimes = scheduleOk ? nextRuns(schedule, Date.now(), 3) : [];
  const nameError = touched && !form.name.trim() ? "Give this routine a name." : "";
  const promptError = touched && !form.prompt.trim() ? "Write the prompt Lantas should run." : "";
  const scheduleError = scheduleOk
    ? ""
    : "Enter five fields: minute hour day month weekday. Example: 0 9 * * 1-5.";
  const presetMatch = CRON_PRESETS.find((preset) => preset.cron === schedule);
  const showCustom = form.customCron || !presetMatch;
  const presetValue = showCustom ? "custom" : presetMatch.cron;

  const patch = (value: Partial<Draft>) => setForm((prev) => ({ ...prev, ...value }));

  const submit = () => {
    setTouched(true);
    if (!form.name.trim() || !form.prompt.trim() || !cronValid(form.schedule)) return;
    onSave({ ...form, schedule });
  };

  return (
    <div
      className="overlay rt-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div className="rt-editor" role="dialog" aria-modal="true" aria-labelledby="rt-editor-title">
        <div className="rt-editor-head">
          <div>
            <h2 id="rt-editor-title">{form.id ? "Edit routine" : "New routine"}</h2>
            <p className="rt-editor-sub">
              Lantas starts a fresh chat thread and runs this prompt on the schedule.
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close editor"
            onClick={() => closeRef.current()}
          >
            <Icon name="close" size={14} />
          </button>
        </div>

        <form
          className="rt-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        >
          <label className="field">
            <span>Name</span>
            <input
              ref={nameRef}
              value={form.name}
              onChange={(event) => patch({ name: event.target.value })}
              placeholder="Morning brief"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "rt-name-error" : undefined}
            />
            {nameError && (
              <em className="rt-error" id="rt-name-error">
                {nameError}
              </em>
            )}
          </label>

          <label className="field">
            <span>Prompt</span>
            <textarea
              rows={5}
              value={form.prompt}
              onChange={(event) => patch({ prompt: event.target.value })}
              placeholder="Check my open pull requests and summarize what needs review."
              aria-invalid={Boolean(promptError)}
              aria-describedby={promptError ? "rt-prompt-error" : undefined}
            />
            {promptError && (
              <em className="rt-error" id="rt-prompt-error">
                {promptError}
              </em>
            )}
          </label>

          <div className="rt-schedule-grid">
            <label className="field">
              <span>Schedule</span>
              <select
                value={presetValue}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "custom") patch({ customCron: true });
                  else patch({ customCron: false, schedule: value });
                }}
              >
                {CRON_PRESETS.map((preset) => (
                  <option key={preset.cron} value={preset.cron}>
                    {preset.label}
                  </option>
                ))}
                <option value="custom">Custom cron…</option>
              </select>
            </label>

            {showCustom && (
              <label className="field">
                <span>Custom cron</span>
                <input
                  className="rt-mono"
                  value={form.schedule}
                  onChange={(event) => patch({ schedule: event.target.value })}
                  placeholder="0 9 * * 1-5"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={Boolean(scheduleError)}
                  aria-describedby="rt-schedule-preview"
                />
              </label>
            )}
          </div>

          <div className="rt-schedule-preview" id="rt-schedule-preview" aria-live="polite">
            {scheduleOk ? (
              <>
                <p className="rt-schedule-text">
                  <Icon name="clock" size={12} />
                  {cronText(schedule)}
                </p>
                {nextTimes.length > 0 ? (
                  <p className="rt-next-times">
                    Next: {nextTimes.map((time) => formatClock(time)).join(" · ")}
                  </p>
                ) : (
                  <p className="rt-next-times is-warn">
                    This schedule never occurs. Check the day and month.
                  </p>
                )}
              </>
            ) : (
              <p className="rt-error">{scheduleError}</p>
            )}
          </div>

          <div className="rt-editor-toggles">
            <button
              type="button"
              role="switch"
              aria-checked={form.enabled}
              className="rt-toggle"
              onClick={() => patch({ enabled: !form.enabled })}
            >
              <span className="rt-toggle-copy">
                <span className="rt-toggle-title">Enabled</span>
                <span className="rt-toggle-sub">
                  Run on this schedule. Paused routines only run when you press Run now.
                </span>
              </span>
              <span className={cx("switch", form.enabled && "is-on")} aria-hidden="true">
                <span className="switch-knob" />
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={form.notify}
              className="rt-toggle"
              onClick={() => patch({ notify: !form.notify })}
            >
              <span className="rt-toggle-copy">
                <span className="rt-toggle-title">Notify when a run finishes</span>
                <span className="rt-toggle-sub">Show a desktop notice with the result.</span>
              </span>
              <span className={cx("switch", form.notify && "is-on")} aria-hidden="true">
                <span className="switch-knob" />
              </span>
            </button>
          </div>

          <div className="rt-form-actions">
            <button type="submit" className="button-primary">
              {form.id ? "Save changes" : "Create routine"}
            </button>
            <button type="button" className="button-quiet" onClick={() => closeRef.current()}>
              Cancel
            </button>
            <span className="rt-form-hint">Ctrl/⌘ + Enter saves</span>
          </div>
        </form>
      </div>
    </div>
  );
}
