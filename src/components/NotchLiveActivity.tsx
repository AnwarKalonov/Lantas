/**
 * Lantas Live activity view: the step trace, timings and Freefall task list.
 * The trace and timing card follow OpenSkydive's SessionHistory and
 * TimingCard (MIT, Copyright (c) 2026 Nafis Faysal); tasks follow Freefall
 * (MIT, Copyright (c) 2026 Freefall contributors). See THIRD_PARTY_NOTICES.md.
 */

import { cx } from "../lib/util";
import type { EntryKind, LiveState } from "../lib/live/session";
import { Icon } from "./Icons";

const KIND_LABEL: Record<EntryKind, string> = {
  heard: "Heard",
  plan: "Plan",
  mark: "Mark",
  action: "Action",
  review: "Review",
  done: "Done",
  error: "Error",
  info: "Info",
  say: "Say",
};

function clockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function NotchLiveActivity({ state }: { state: LiveState }) {
  const entries = [...state.entries].reverse();
  const lastStep = state.steps[state.steps.length - 1];
  const lastTotal = lastStep ? lastStep.observe + lastStep.plan + lastStep.act : null;

  return (
    <div className="nn-live-activity">
      <div className="nn-live-stats">
        <div className="nn-live-stat">
          <span>Steps</span>
          <strong>{state.steps.length}</strong>
        </div>
        <div className="nn-live-stat">
          <span>Run time</span>
          <strong>{formatMs(state.totalMs)}</strong>
        </div>
        <div className="nn-live-stat" title="Observe, plan and act time for the last step">
          <span>Last step</span>
          <strong>{formatMs(lastTotal)}</strong>
        </div>
      </div>

      {state.tasks.length > 0 && (
        <div className="nn-live-tasks is-block" aria-label="Tasks">
          <div className="nn-routines-label">
            <span>Tasks</span>
            <span className="nn-live-navcount">{state.tasks.length}</span>
          </div>
          {state.tasks.map((task) => (
            <div
              key={task.id}
              className={cx("nn-live-task", task.done && "is-done", task.active && "is-active")}
            >
              <span className="nn-live-task-dot" aria-hidden="true">
                {task.done ? <Icon name="check" size={9} /> : null}
              </span>
              <span className="nn-live-task-text">{task.text}</span>
              {task.active && !task.done ? <span className="nn-live-task-now">now</span> : null}
            </div>
          ))}
        </div>
      )}

      <div className="nn-routines-label">
        <span>Activity</span>
        <span className="nn-live-navcount">{entries.length}</span>
      </div>

      {entries.length === 0 ? (
        <p className="nn-routines-emptyline">
          No activity yet. Steps, marks and replies appear here.
        </p>
      ) : (
        <div className="nn-act-list">
          {entries.map((entry) => (
            <div key={entry.id} className={cx("nn-act", `is-${entry.kind}`)}>
              <span className="nn-act-dot" aria-hidden="true" />
              <div className="nn-act-body">
                <div className="nn-act-head">
                  <span className="nn-act-kind">{KIND_LABEL[entry.kind]}</span>
                  <span className="nn-act-time">{clockTime(entry.at)}</span>
                  {entry.ms !== undefined ? (
                    <span className="nn-act-ms">{formatMs(entry.ms)}</span>
                  ) : null}
                </div>
                <div className="nn-act-text">{entry.text}</div>
                {entry.detail ? <div className="nn-act-detail">{entry.detail}</div> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
