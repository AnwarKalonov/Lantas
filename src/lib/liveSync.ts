import { PROVIDERS } from "./data";
import { apiKeyOf, getProvider, resolveBase } from "./providers";
import { inTauri, openLiveWindow } from "./native";
import type { LiveCommand, ProviderId, Settings } from "./types";

/**
 * Lantas Live (the helper app built from the vendored Benson source) uses the
 * same model as Lantas. This file writes `~/.lantas/live/config.json` with the
 * current provider, endpoint, key, model and voice, so computer control works
 * with any model the user connected here, not a short fixed list.
 */
export interface LiveConfig {
  provider: ProviderId;
  kind: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  models: string[];
  voice: string;
  voiceRate: number;
  voicePitch: number;
  speakReplies: boolean;
  /** Lantas Live reads these fields. Older helpers ignore them. */
  wakeWord: string;
  voiceEngine: "kokoro" | "system";
  kokoroVoice: string;
  /** Instant offline commands: phrase -> local action. */
  commands: LiveCommand[];
  onboardingDone: boolean;
  updatedAt: number;
}

export function buildLiveConfig(settings: Settings, overrides?: { provider?: ProviderId; model?: string }): LiveConfig {
  const providerId = overrides?.provider ?? settings.defaultProvider;
  const meta = getProvider(providerId);
  const config = settings.providers[providerId];
  const baseUrl = resolveBase(config, meta);
  const model = (overrides?.model ?? settings.defaultModel ?? "").trim();
  const models = Array.from(
    new Set(
      [model, ...(config?.models ?? []), ...meta.models].filter((entry): entry is string => Boolean(entry)),
    ),
  );
  return {
    provider: providerId,
    kind:
      meta.kind === "anthropic"
        ? "anthropic"
        : meta.kind === "google"
          ? "google"
          : meta.kind === "ollama"
            ? "ollama"
            : meta.kind === "opencode"
              ? "opencode"
              : providerId === "custom"
                ? "custom"
                : "openai",
    baseUrl,
    apiKey: apiKeyOf(config ?? { apiKey: "", baseUrl: "", enabled: true, models: [] }),
    model,
    models,
    voice: settings.voice.voiceId,
    voiceRate: settings.voice.rate,
    voicePitch: settings.voice.pitch,
    speakReplies: settings.voice.speakReplies,
    wakeWord: settings.live.wakeWord || "lantas",
    voiceEngine: settings.live.voiceEngine,
    kokoroVoice: settings.live.kokoroVoice,
    commands: settings.live.commands as LiveCommand[],
    onboardingDone: settings.onboardingDone,
    updatedAt: Date.now(),
  };
}

/** Writes the shared config file. Silent when the app is not in its desktop shell. */
export async function syncLiveConfig(
  settings: Settings,
  overrides?: { provider?: ProviderId; model?: string },
): Promise<boolean> {
  if (!inTauri()) return false;
  const providerMeta = getProvider(overrides?.provider ?? settings.defaultProvider);
  const config = buildLiveConfig(settings, overrides);
  // A provider with no endpoint yet (for example an unconfigured custom row)
  // still syncs the model name. The helper ignores a config with no endpoint.
  if (providerMeta.kind === "opencode") config.baseUrl = "";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("live_sync_config", { config });
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes the shared config first, then opens Lantas Live so the helper starts
 * with the same model as this window the moment its command bar appears.
 */
export async function openComputer(
  settings: Settings,
  overrides?: { provider?: ProviderId; model?: string },
): Promise<boolean> {
  if (!inTauri()) return false;
  await syncLiveConfig(settings, overrides);
  try {
    return await openLiveWindow();
  } catch {
    return false;
  }
}

/** Provider rows with a usable endpoint, shown in the Live sync hint. */
export function connectedProviders(settings: Settings): ProviderId[] {
  return PROVIDERS.filter((meta) => {
    const config = settings.providers[meta.id];
    if (!config?.enabled) return false;
    if (meta.kind === "opencode") return true;
    if (meta.needsKey && !apiKeyOf(config)) return false;
    return Boolean(resolveBase(config, meta));
  }).map((meta) => meta.id);
}
