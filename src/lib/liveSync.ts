import { PROVIDERS } from "./data";
import { apiKeyOf, getProvider, resolveBase } from "./providers";
import { resolveTaskModel } from "./taskModels";
import { loadHybrid } from "./safety";
import { loadKeybinds, toLiveSyncShortcuts, type LiveSyncShortcuts } from "./keybinds";
import { inTauri, openLiveWindow } from "./native";
import type { LiveCommand, ProviderId, Settings } from "./types";

/**
 * Lantas Live (the helper app built from the vendored Benson source) uses the
 * same model as Lantas. This file writes `~/.lantas/live/config.json` with the
 * current provider, endpoint, key, model and voice, so computer control works
 * with any model the user connected here, not a short fixed list.
 */
export interface LiveRoute {
  provider: ProviderId;
  providerName: string;
  kind: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LiveConfig {
  provider: ProviderId;
  kind: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  models: string[];
  /** Every usable provider/model pair, so the notch can switch models too. */
  routes: LiveRoute[];
  /** Computer control on/off, mirrored to the notch live panel. */
  control: boolean;
  voice: string;
  voiceRate: number;
  voicePitch: number;
  speakReplies: boolean;
  /** Lantas Live reads these fields. Older helpers ignore them. */
  wakeWord: string;
  voiceEngine: "kokoro" | "system" | "custom";
  kokoroVoice: string;
  /** Instant offline commands: phrase -> local action. */
  commands: LiveCommand[];
  /** Keybinds from Settings → Keybinds, in Lantas accelerator syntax. */
  shortcuts: LiveSyncShortcuts;
  /** Smart hybrid routing: simple Live commands use the small local model. */
  hybridEnabled?: boolean;
  hybridLocalModel?: string;
  onboardingDone: boolean;
  updatedAt: number;
}

function kindFor(meta: (typeof PROVIDERS)[number], providerId: ProviderId): string {
  if (meta.kind === "anthropic") return "anthropic";
  if (meta.kind === "google") return "google";
  if (meta.kind === "ollama") return "ollama";
  if (meta.kind === "opencode") return "opencode";
  if (providerId === "custom") return "custom";
  if (providerId === "lantas") return "lantas";
  return "openai";
}

/** Every provider/model pair the user can actually call right now. */
export function liveRoutes(settings: Settings): LiveRoute[] {
  const routes: LiveRoute[] = [];
  const seen = new Set<string>();
  for (const meta of PROVIDERS) {
    const config = settings.providers[meta.id];
    if (!config?.enabled) continue;
    if (meta.kind === "opencode") continue;
    if (meta.needsKey && !apiKeyOf(config)) continue;
    const baseUrl = resolveBase(config, meta);
    if (!baseUrl) continue;
    const kind = kindFor(meta, meta.id);
    const all = Array.from(new Set([...config.models, ...meta.models])).filter(Boolean);
    for (const model of all.slice(0, 80)) {
      const key = `${meta.id}/${model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({
        provider: meta.id,
        providerName: meta.name,
        kind,
        baseUrl,
        apiKey: apiKeyOf(config),
        model,
      });
    }
  }
  // The active pair always comes first, even if its provider list is empty.
  const active = resolveTaskModel(settings, "live");
  const activeProvider = active.provider;
  const activeModel = (active.model || "").trim();
  if (activeProvider && activeModel) {
    const key = `${activeProvider}/${activeModel}`;
    if (!seen.has(key)) {
      const meta = getProvider(activeProvider);
      const config = settings.providers[activeProvider];
      routes.unshift({
        provider: activeProvider,
        providerName: meta.name,
        kind: kindFor(meta, activeProvider),
        baseUrl: resolveBase(config ?? { apiKey: "", baseUrl: "", enabled: true, models: [] }, meta),
        apiKey: apiKeyOf(config ?? { apiKey: "", baseUrl: "", enabled: true, models: [] }),
        model: activeModel,
      });
    }
  }
  return routes;
}

export function buildLiveConfig(settings: Settings, overrides?: { provider?: ProviderId; model?: string }): LiveConfig {
  const picked = resolveTaskModel(settings, "live");
  const providerId = overrides?.provider ?? picked.provider;
  const meta = getProvider(providerId);
  const config = settings.providers[providerId];
  const baseUrl = resolveBase(config, meta);
  const model = (overrides?.model ?? picked.model ?? "").trim();
  const models = Array.from(
    new Set(
      [model, ...(config?.models ?? []), ...meta.models].filter((entry): entry is string => Boolean(entry)),
    ),
  );
  return {
    provider: providerId,
    kind: kindFor(meta, providerId),
    baseUrl,
    apiKey: apiKeyOf(config ?? { apiKey: "", baseUrl: "", enabled: true, models: [] }),
    model,
    models,
    routes: liveRoutes(settings),
    control: settings.computerControl,
    voice: settings.voice.voiceId,
    voiceRate: settings.voice.rate,
    voicePitch: settings.voice.pitch,
    speakReplies: settings.voice.speakReplies,
    wakeWord: settings.live.wakeWord || "lantas",
    voiceEngine: settings.live.voiceEngine,
    kokoroVoice: settings.live.kokoroVoice,
    commands: settings.live.commands as LiveCommand[],
    shortcuts: toLiveSyncShortcuts(loadKeybinds()),
    ...(() => {
      const hybrid = loadHybrid();
      return { hybridEnabled: hybrid.enabled, hybridLocalModel: hybrid.localModel };
    })(),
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
