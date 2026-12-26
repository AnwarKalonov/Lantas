import { useEffect, useRef, useState } from "react";
import {
  loadTeams,
  modelOptionsForSettings,
  newAgentTeam,
  newTeamStep,
  removeTeam,
  runAgentTeam,
  TEAM_ROLES,
  upsertTeam,
  type AgentTeam,
  type TeamStep,
} from "../lib/agentTeams";
import { getProvider, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import type { ProviderId } from "../lib/types";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

interface TeamRunView {
  teamId: string;
  name: string;
  steps: TeamStep[];
  stepStates: Array<"idle" | "run" | "done" | "error">;
  outputs: string[];
  active: number;
  error: string;
  finished: boolean;
}

/**
 * Settings → Agents → Teams.
 * Build a team of models, save it, and run it on a goal. Each model works
 * on what the model before it produced; the last one finishes the job.
 */
export function AgentTeams() {
  const { state, notify } = useStore();
  const [teams, setTeams] = useState<AgentTeam[]>(() => loadTeams());
  const [editing, setEditing] = useState<AgentTeam | null>(null);
  const [running, setRunning] = useState<TeamRunView | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const options = modelOptionsForSettings(state.settings);
  const optionLabel = (provider: ProviderId, model: string) => {
    const meta = getProvider(provider);
    return `${meta.name} · ${prettyModel(model)}`;
  };

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const startNew = () => {
    setEditing(newAgentTeam(state.settings));
  };

  const startEdit = (team: AgentTeam) => {
    setEditing({
      ...team,
      steps: team.steps.map((step) => ({ ...step })),
    });
  };

  const patchEditing = (patch: Partial<AgentTeam>) => {
    setEditing((current) => (current ? { ...current, ...patch } : current));
  };

  const patchStep = (index: number, patch: Partial<TeamStep>) => {
    setEditing((current) => {
      if (!current) return current;
      const steps = current.steps.map((step, i) => (i === index ? { ...step, ...patch } : step));
      return { ...current, steps };
    });
  };

  const addStep = () => {
    setEditing((current) => {
      if (!current) return current;
      const last = current.steps[current.steps.length - 1];
      const preset = TEAM_ROLES[current.steps.length % TEAM_ROLES.length];
      const option = options[current.steps.length % Math.max(1, options.length)];
      const step = newTeamStep({
        role: preset.role,
        instruction: preset.instruction,
        provider: (option?.provider ?? last?.provider ?? "openai") as ProviderId,
        model: option?.model ?? last?.model ?? "",
      });
      return { ...current, steps: [...current.steps, step] };
    });
  };

  const removeStep = (index: number) => {
    setEditing((current) => {
      if (!current || current.steps.length <= 1) return current;
      return { ...current, steps: current.steps.filter((_, i) => i !== index) };
    });
  };

  const saveEditing = () => {
    if (!editing) return;
    const name = editing.name.trim();
    const goal = editing.goal.trim();
    if (!name) {
      notify("Give the team a name", "error");
      return;
    }
    if (!goal) {
      notify("Give the team a shared goal", "error");
      return;
    }
    if (!editing.steps.length) {
      notify("Add at least one model to the team", "error");
      return;
    }
    const missing = editing.steps.findIndex((step) => !step.model.trim());
    if (missing >= 0) {
      notify(`Pick a model for step ${missing + 1}`, "error");
      return;
    }
    const saved: AgentTeam = {
      ...editing,
      name,
      goal,
      steps: editing.steps.map((step) => ({
        ...step,
        role: step.role.trim() || "Model",
        instruction: step.instruction.trim(),
      })),
    };
    setTeams(upsertTeam(saved));
    setEditing(null);
    notify(`Team saved: ${name}`);
  };

  const runTeam = async (team: AgentTeam) => {
    if (running && !running.finished) return;
    if (!team.goal.trim()) {
      notify("Edit the team and add a shared goal first", "error");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const steps = team.steps.map((step) => ({ ...step }));
    const view: TeamRunView = {
      teamId: team.id,
      name: team.name,
      steps,
      stepStates: steps.map(() => "idle"),
      outputs: steps.map(() => ""),
      active: -1,
      error: "",
      finished: false,
    };
    setRunning(view);
    const update = (patch: (current: TeamRunView) => TeamRunView) => {
      setRunning((current) => (current && current.teamId === team.id ? patch(current) : current));
    };
    const result = await runAgentTeam({ ...team, steps }, state.settings, controller.signal, {
      onStepStart: (index) =>
        update((current) => {
          const stepStates = [...current.stepStates];
          stepStates[index] = "run";
          return { ...current, stepStates, active: index };
        }),
      onStepDelta: (index, delta) =>
        update((current) => {
          const outputs = [...current.outputs];
          outputs[index] = (outputs[index] ?? "") + delta;
          return { ...current, outputs };
        }),
      onStepDone: (index, output) =>
        update((current) => {
          const stepStates = [...current.stepStates];
          const outputs = [...current.outputs];
          stepStates[index] = "done";
          outputs[index] = output;
          return { ...current, stepStates, outputs, active: -1 };
        }),
      onStepError: (index, message) =>
        update((current) => {
          const stepStates = [...current.stepStates];
          stepStates[index] = "error";
          return { ...current, stepStates, active: -1, error: message };
        }),
    });
    const output = result.output || result.outputs.at(-1) || "";
    update((current) => ({
      ...current,
      active: -1,
      error: result.ok ? "" : result.error || current.error,
      finished: true,
    }));
    if (output || result.ok) {
      const next = upsertTeam({
        ...team,
        steps: team.steps,
        lastResult: output.slice(0, 24_000),
        lastRunAt: Date.now(),
      });
      setTeams(next);
    }
    if (result.ok) notify(`Team finished: ${team.name}`);
    else if (result.error && result.error !== "Stopped.") {
      notify(`Team stopped: ${result.error}`, "error");
    }
  };

  const stopRun = () => {
    abortRef.current?.abort();
  };

  return (
    <section className="agent-teams">
      <div className="agent-teams-head">
        <div>
          <h3>Teams</h3>
          <p className="settings-lede">
            Put several of your AI models on one job. Each model sees the goal and what the
            models before it wrote, then improves it. The last model gives the final answer.
          </p>
        </div>
        {!editing && (
          <button type="button" className="button-primary small" onClick={startNew}>
            <Icon name="plus" size={12} /> New team
          </button>
        )}
      </div>

      {editing && (
        <div className="team-form">
          <label className="team-field">
            <span>Team name</span>
            <input
              value={editing.name}
              maxLength={80}
              placeholder="Research a launch plan"
              onChange={(event) => patchEditing({ name: event.target.value })}
            />
          </label>
          <label className="team-field">
            <span>Shared goal</span>
            <textarea
              rows={3}
              value={editing.goal}
              placeholder="What should the team produce? Be specific."
              onChange={(event) => patchEditing({ goal: event.target.value })}
            />
          </label>

          <div className="team-steps-head">
            <span>Models, in order</span>
            <span>{editing.steps.length} steps</span>
          </div>
          <div className="team-steps">
            {editing.steps.map((step, index) => (
              <div className="team-step" key={step.id}>
                <span className="team-step-no">{index + 1}</span>
                <div className="team-step-body">
                  <div className="team-step-row">
                    <input
                      className="team-role"
                      list="team-role-presets"
                      value={step.role}
                      maxLength={40}
                      placeholder="Role (Planner, Critic…)"
                      onChange={(event) => patchStep(index, { role: event.target.value })}
                    />
                    <select
                      className="team-model"
                      value={step.model ? `${step.provider}/${step.model}` : ""}
                      onChange={(event) => {
                        const [provider, ...rest] = event.target.value.split("/");
                        patchStep(index, {
                          provider: provider as ProviderId,
                          model: rest.join("/"),
                        });
                      }}
                    >
                      {!step.model && <option value="">Pick a model</option>}
                      {step.model &&
                        !options.some(
                          (option) => option.key === `${step.provider}/${step.model}`,
                        ) && (
                          <option value={`${step.provider}/${step.model}`}>
                            {optionLabel(step.provider, step.model)}
                          </option>
                        )}
                      {options.map((option) => (
                        <option key={option.key} value={option.key}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="team-remove"
                      onClick={() => removeStep(index)}
                      disabled={editing.steps.length <= 1}
                      aria-label={`Remove step ${index + 1}`}
                      title="Remove this model"
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                  <input
                    className="team-instruction"
                    value={step.instruction}
                    maxLength={2000}
                    placeholder="What this model should do (optional)"
                    onChange={(event) => patchStep(index, { instruction: event.target.value })}
                  />
                </div>
              </div>
            ))}
            <datalist id="team-role-presets">
              {TEAM_ROLES.map((preset) => (
                <option key={preset.role} value={preset.role} />
              ))}
            </datalist>
            <button type="button" className="button-quiet small" onClick={addStep}>
              <Icon name="plus" size={11} /> Add model
            </button>
          </div>

          {!options.length && (
            <p className="team-warning">
              No model is connected yet. Connect one in Providers to run a team.
            </p>
          )}

          <div className="team-form-actions">
            <button type="button" className="button-primary small" onClick={saveEditing}>
              Save team
            </button>
            <button type="button" className="button-quiet small" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {running && (
        <div className="team-run">
          <div className="team-run-head">
            <span className="team-run-title">
              {running.name}
              <span className="team-run-sub">
                {running.finished
                  ? running.error
                    ? "Stopped"
                    : "Finished"
                  : running.active >= 0
                    ? `${running.steps[running.active]?.role || `Step ${running.active + 1}`} is working…`
                    : "Starting…"}
              </span>
            </span>
            {!running.finished ? (
              <button type="button" className="button-quiet small" onClick={stopRun}>
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="button-quiet small"
                onClick={() => setRunning(null)}
              >
                Hide
              </button>
            )}
          </div>
          {running.steps.map((step, index) => {
            const state = running.stepStates[index] ?? "idle";
            return (
              <div className={cx("team-run-step", `is-${state}`)} key={step.id}>
                <div className="team-run-row">
                  <span className="team-run-dot" />
                  <span className="team-run-role">{step.role || `Step ${index + 1}`}</span>
                  <span className="team-run-model">{optionLabel(step.provider, step.model)}</span>
                  <span className="team-run-state">
                    {state === "run" ? "Working" : state === "done" ? "Done" : state === "error" ? "Failed" : "Waiting"}
                  </span>
                </div>
                {running.outputs[index] && (
                  <pre className="team-output">{running.outputs[index]}</pre>
                )}
              </div>
            );
          })}
          {running.error && <p className="team-error">{running.error}</p>}
        </div>
      )}

      {teams.length === 0 && !editing ? (
        <div className="agent-teams-empty">
          <strong>No teams yet</strong>
          <p>
            Make a team, give it a goal, and pick a model for each step. Then press Run. Two
            connected models are enough to start; three make a planner, a builder and a critic.
          </p>
        </div>
      ) : (
        <div className="team-list">
          {teams.map((team) => (
            <div className="team-card" key={team.id}>
              <div className="team-card-head">
                <div className="team-card-text">
                  <div className="team-name">{team.name}</div>
                  <div className="team-goal">{team.goal || "No shared goal yet"}</div>
                </div>
                <div className="team-actions">
                  <button
                    type="button"
                    className="button-primary small"
                    onClick={() => void runTeam(team)}
                    disabled={Boolean(running && !running.finished)}
                  >
                    <Icon name="play" size={11} /> Run
                  </button>
                  <button
                    type="button"
                    className="button-quiet small"
                    onClick={() => startEdit(team)}
                    disabled={Boolean(running && !running.finished)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="button-quiet small team-delete"
                    onClick={() => {
                      setTeams(removeTeam(team.id));
                      notify(`Team removed: ${team.name}`);
                    }}
                    disabled={Boolean(running && !running.finished)}
                    aria-label={`Delete ${team.name}`}
                    title="Delete this team"
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </div>
              </div>
              <div className="team-chain">
                {team.steps.map((step, index) => (
                  <span className="team-chip" key={step.id}>
                    {index > 0 && <span className="team-chip-link">→</span>}
                    <span className="team-chip-role">{step.role || "Model"}</span>
                    <span className="team-chip-model">{prettyModel(step.model)}</span>
                  </span>
                ))}
              </div>
              {team.lastResult && running?.teamId !== team.id && (
                <details className="team-last">
                  <summary>
                    Last result
                    {team.lastRunAt ? ` · ${new Date(team.lastRunAt).toLocaleString()}` : ""}
                  </summary>
                  <pre className="team-output">{team.lastResult}</pre>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
