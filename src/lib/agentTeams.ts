import { PROVIDERS } from "./data";
import { getProvider, isConfigured, prettyModel, streamChat } from "./providers";
import type { ProviderId, Settings } from "./types";

/**
 * Agent teams: several AI models working together on one job.
 *
 * A team is a goal plus an ordered set of steps. Each step has a role, its
 * own provider and model, and an instruction. Models run one after another:
 * every model sees the goal and what the models before it produced, and
 * improves or finishes that work. The last step is the answer.
 *
 * Teams are stored on this machine in `lantas.agentTeams.v1`.
 */

export interface TeamStep {
  id: string;
  /** What this model does in the team, e.g. "Planner" or "Critic". */
  role: string;
  provider: ProviderId;
  model: string;
  instruction: string;
}

export interface AgentTeam {
  id: string;
  name: string;
  /** The shared job every model works on. */
  goal: string;
  steps: TeamStep[];
  createdAt: number;
  updatedAt: number;
  lastResult?: string;
  lastRunAt?: number;
}

const TEAMS_KEY = "lantas.agentTeams.v1";
const MAX_TEAMS = 60;
const MAX_RESULT = 24_000;

export const TEAM_ROLES: Array<{ role: string; instruction: string }> = [
  {
    role: "Planner",
    instruction:
      "Break the job into clear steps, list what a great result must include, and note the main risks.",
  },
  {
    role: "Builder",
    instruction:
      "Do the work and produce the first complete version of the result. Be concrete and complete.",
  },
  {
    role: "Critic",
    instruction:
      "Find what is wrong, missing, weak or risky in the work so far. Give specific fixes, not general praise.",
  },
  {
    role: "Finisher",
    instruction:
      "Apply the fixes and produce the final, polished result. It must stand on its own.",
  },
];

function teamId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `team_${crypto.randomUUID()}`;
    }
  } catch {
    /* fall through */
  }
  return `team_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function newTeamStep(partial: Partial<TeamStep> = {}): TeamStep {
  return {
    id: `step_${Math.random().toString(36).slice(2, 10)}`,
    role: partial.role ?? "Builder",
    provider: partial.provider ?? "openai",
    model: partial.model ?? "",
    instruction: partial.instruction ?? "",
  };
}

export function newAgentTeam(settings: Settings): AgentTeam {
  const options = modelOptionsForSettings(settings);
  const pick = options[0];
  const now = Date.now();
  const steps = TEAM_ROLES.map((preset, index) =>
    newTeamStep({
      role: preset.role,
      instruction: preset.instruction,
      provider: (options[Math.min(index, Math.max(0, options.length - 1))]?.provider ?? pick?.provider ?? "openai") as ProviderId,
      model: options[Math.min(index, Math.max(0, options.length - 1))]?.model ?? pick?.model ?? "",
    }),
  );
  return {
    id: teamId(),
    name: "",
    goal: "",
    steps,
    createdAt: now,
    updatedAt: now,
  };
}

/** Connected provider/model pairs from the user's settings. */
export function modelOptionsForSettings(settings: Settings): Array<{
  provider: ProviderId;
  providerName: string;
  model: string;
  key: string;
  label: string;
}> {
  const out: Array<{ provider: ProviderId; providerName: string; model: string; key: string; label: string }> = [];
  const seen = new Set<string>();
  for (const meta of PROVIDERS) {
    const config = settings.providers?.[meta.id];
    if (!config || !isConfigured(meta.id, config)) continue;
    const models = Array.from(new Set([...config.models, ...meta.models])).filter(Boolean);
    for (const model of models) {
      const key = `${meta.id}/${model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        provider: meta.id,
        providerName: meta.name,
        model,
        key,
        label: `${meta.name} · ${prettyModel(model)}`,
      });
    }
  }
  return out;
}

function cleanTeam(raw: unknown): AgentTeam | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Partial<AgentTeam>;
  const id = typeof source.id === "string" && source.id ? source.id : "";
  const name = typeof source.name === "string" ? source.name.trim().slice(0, 80) : "";
  const goal = typeof source.goal === "string" ? source.goal.trim().slice(0, 6000) : "";
  if (!id || !name) return null;
  const rawSteps = Array.isArray(source.steps) ? source.steps : [];
  const steps: TeamStep[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<TeamStep>;
    if (typeof entry.provider !== "string" || typeof entry.model !== "string" || !entry.model.trim()) continue;
    steps.push({
      id: typeof entry.id === "string" && entry.id ? entry.id : newTeamStep().id,
      role: typeof entry.role === "string" ? entry.role.trim().slice(0, 40) : "Model",
      provider: entry.provider as ProviderId,
      model: entry.model.trim(),
      instruction: typeof entry.instruction === "string" ? entry.instruction.slice(0, 2000) : "",
    });
  }
  const now = Date.now();
  return {
    id,
    name,
    goal,
    steps,
    createdAt: typeof source.createdAt === "number" ? source.createdAt : now,
    updatedAt: typeof source.updatedAt === "number" ? source.updatedAt : now,
    ...(typeof source.lastResult === "string" ? { lastResult: source.lastResult.slice(0, MAX_RESULT) } : {}),
    ...(typeof source.lastRunAt === "number" ? { lastRunAt: source.lastRunAt } : {}),
  };
}

export function loadTeams(): AgentTeam[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = JSON.parse(localStorage.getItem(TEAMS_KEY) ?? "[]");
    const list: unknown[] = Array.isArray(raw) ? raw : [];
    return list.map(cleanTeam).filter((team): team is AgentTeam => Boolean(team));
  } catch {
    return [];
  }
}

export function saveTeams(teams: AgentTeam[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TEAMS_KEY, JSON.stringify(teams.slice(0, MAX_TEAMS)));
  } catch {
    /* a full store must not break the page */
  }
}

export function upsertTeam(team: AgentTeam): AgentTeam[] {
  const teams = loadTeams();
  const next = { ...team, updatedAt: Date.now() };
  const index = teams.findIndex((entry) => entry.id === team.id);
  if (index >= 0) teams[index] = next;
  else teams.unshift(next);
  saveTeams(teams);
  return teams.slice(0, MAX_TEAMS);
}

export function removeTeam(id: string): AgentTeam[] {
  const teams = loadTeams().filter((team) => team.id !== id);
  saveTeams(teams);
  return teams;
}

export interface TeamRunHooks {
  onStepStart?: (index: number) => void;
  onStepDelta?: (index: number, delta: string) => void;
  onStepDone?: (index: number, output: string) => void;
  onStepError?: (index: number, message: string) => void;
}

export interface TeamRunResult {
  ok: boolean;
  /** The last step's output, or the last output produced before an error. */
  output: string;
  outputs: string[];
  error?: string;
}

/** Runs the team's models one after another, each building on the last. */
export async function runAgentTeam(
  team: AgentTeam,
  settings: Settings,
  signal: AbortSignal,
  hooks: TeamRunHooks = {},
): Promise<TeamRunResult> {
  const steps = team.steps.filter((step) => step.model.trim());
  if (!team.goal.trim()) {
    const error = "Give the team a goal first.";
    return { ok: false, output: "", outputs: [], error };
  }
  if (!steps.length) {
    const error = "Add at least one model to the team.";
    return { ok: false, output: "", outputs: [], error };
  }
  const outputs: string[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const meta = getProvider(step.provider);
    const config = settings.providers?.[step.provider];
    if (!config || !isConfigured(step.provider, config)) {
      const error = `${meta.name} is not connected. Add a key in Settings → Providers, or pick another model.`;
      hooks.onStepError?.(index, error);
      return { ok: false, output: outputs.at(-1) ?? "", outputs, error };
    }
    hooks.onStepStart?.(index);
    const role = step.role.trim() || `Step ${index + 1}`;
    const prior = outputs
      .map((text, i) => `--- ${steps[i].role || `Step ${i + 1}`} (${prettyModel(steps[i].model)}) ---\n${text}`)
      .join("\n\n");
    const system = [
      "You are one model in a team of AI models working on one shared job.",
      `Your role in the team: ${role}.`,
      step.instruction.trim() || "Do your part for the team and hand back a clear result the next model can build on.",
      "Work from the shared goal and everything earlier models produced. Improve it, add what is missing, and do not repeat work that is already done.",
      "Answer with the work product only, in clean Markdown. Do not mention that you are an AI model or describe the team.",
    ].join(" ");
    const user = [
      `Shared goal:\n${team.goal.trim()}`,
      prior ? `Work so far:\n${prior}` : "",
      `Your part (${role}):\n${
        step.instruction.trim() || "Carry the job forward and return the best complete result you can."
      }`,
    ]
      .filter(Boolean)
      .join("\n\n");
    let output = "";
    try {
      await streamChat({
        provider: step.provider,
        config,
        model: step.model,
        system,
        messages: [{ role: "user", content: user }],
        signal,
        onDelta: (delta) => {
          output += delta;
          hooks.onStepDelta?.(index, delta);
        },
      });
    } catch (error) {
      if ((error as Error)?.name === "AbortError") {
        hooks.onStepError?.(index, "Stopped.");
        return { ok: false, output: outputs.at(-1) ?? "", outputs, error: "Stopped." };
      }
      const message = error instanceof Error ? error.message : String(error);
      hooks.onStepError?.(index, message);
      return { ok: false, output: outputs.at(-1) ?? "", outputs, error: message };
    }
    const clean = output.trim();
    if (!clean) {
      const error = `${role} returned an empty answer.`;
      hooks.onStepError?.(index, error);
      return { ok: false, output: outputs.at(-1) ?? "", outputs, error };
    }
    outputs.push(clean);
    hooks.onStepDone?.(index, clean);
  }
  return { ok: true, output: outputs.at(-1) ?? "", outputs };
}
