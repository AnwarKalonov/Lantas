import { PROVIDERS } from "./data";
import { getProvider, isConfigured, prettyModel } from "./providers";
import type { ProviderId, Settings, TaskModelChoice, TaskModelId } from "./types";

/**
 * Per-task model choices.
 *
 * One provider/model pair is the default for new chats. Each product surface
 * can pick its own pair instead: the notch chat, Lantas Live, the browser
 * panel, scheduled routines and subagent runs. A task with no valid choice
 * falls back to the default pair, so an old or disconnected override never
 * leaves a surface without a model.
 */
export interface TaskModelMeta {
  id: TaskModelId;
  label: string;
  description: string;
}

export const TASK_MODEL_META: TaskModelMeta[] = [
  { id: "chat", label: "Chat", description: "Main chat threads when no session override is set." },
  { id: "notch", label: "Notch chat", description: "Questions asked from the notch chat panel." },
  { id: "live", label: "Lantas Live", description: "The voice and computer-control helper." },
  { id: "browser", label: "Browser", description: "Turns in Browser mode that drive the open tab." },
  { id: "routines", label: "Routines", description: "Scheduled and background routine turns." },
  { id: "subagent", label: "Subagent", description: "Research and helper subagents started by a turn." },
];

export interface ModelOption {
  provider: ProviderId;
  providerName: string;
  model: string;
  /** `${provider}/${model}` for select values. */
  key: string;
  label: string;
}

/** Every usable provider/model pair, for the task pickers. */
export function modelOptionsFor(settings: Settings): ModelOption[] {
  const out: ModelOption[] = [];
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
  // The active default pair always appears, even when its provider keeps an
  // empty model list (for example a custom endpoint typed by hand).
  const defaultKey = `${settings.defaultProvider}/${settings.defaultModel}`;
  if (settings.defaultModel && !seen.has(defaultKey)) {
    const meta = getProvider(settings.defaultProvider);
    out.unshift({
      provider: settings.defaultProvider,
      providerName: meta.name,
      model: settings.defaultModel,
      key: defaultKey,
      label: `${meta.name} · ${prettyModel(settings.defaultModel)}`,
    });
  }
  return out;
}

/** True when a saved task choice still points at a connected provider and model. */
export function isTaskChoiceReady(
  settings: Settings,
  choice: TaskModelChoice | undefined | null,
): boolean {
  if (!choice || !choice.provider || !choice.model?.trim()) return false;
  const config = settings.providers?.[choice.provider];
  if (!config) return false;
  return isConfigured(choice.provider, config);
}

/** The provider and model a task should use: its own choice, or the default. */
export function resolveTaskModel(
  settings: Pick<Settings, "defaultProvider" | "defaultModel" | "taskModels" | "providers">,
  task: TaskModelId,
): { provider: ProviderId; model: string } {
  const choice = settings.taskModels?.[task];
  if (choice && isTaskChoiceReady(settings as Settings, choice)) {
    return { provider: choice.provider, model: choice.model.trim() };
  }
  return { provider: settings.defaultProvider, model: settings.defaultModel };
}

/** A short label for the Settings UI and status lines. */
export function taskModelLabel(settings: Settings, task: TaskModelId): string {
  const choice = settings.taskModels?.[task];
  if (!choice || !isTaskChoiceReady(settings, choice)) return "Same as default";
  return `${getProvider(choice.provider).name} · ${prettyModel(choice.model)}`;
}
