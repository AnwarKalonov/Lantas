import { inTauri } from "./native";

/**
 * Lantas Local: find what this Mac can run, download a GGUF from Hugging Face,
 * start it with llama.cpp and use it through the local OpenAI-compatible API.
 * The catalog follows the same idea as Jan and LM Studio: show which models
 * fit this computer, how fast they should feel, and one-click download/delete.
 */
export interface HardwareInfo {
  cpu: string;
  cores: number;
  ramGb: number;
  arch: string;
  appleSilicon: boolean;
  gpu: string;
  vramGb: number;
  os: string;
}

export interface LocalModelFile {
  filename: string;
  name: string;
  size: number;
  modified: number;
  running: boolean;
}

export interface EngineStatus {
  installed: boolean;
  path: string;
  running: boolean;
  model: string;
  port: number;
  message: string;
}

export interface EngineStats {
  running: boolean;
  pid: number;
  model: string;
  port: number;
  uptimeSec: number;
  cpuPercent: number;
  memoryMb: number;
  tokensPerSecond: number;
  promptTokensPerSecond: number;
  kvCacheUsage: number;
  requestsProcessing: number;
  requestsDeferred: number;
  promptTokensTotal: number;
  generatedTokensTotal: number;
  metrics: boolean;
}

export interface DownloadProgress {
  id: string;
  filename: string;
  received: number;
  total: number;
  percent: number;
  done: boolean;
  error?: string | null;
}

export interface LocalCatalogModel {
  id: string;
  name: string;
  family: string;
  params: string;
  sizeGb: number;
  context: string;
  description: string;
  tags: string[];
  filename: string;
  url: string;
  /** Higher means stronger. Used to pick the best model that fits. */
  quality: number;
}

const hf = (repo: string, file: string) =>
  `https://huggingface.co/${repo}/resolve/main/${file}`;

export const LOCAL_CATALOG: LocalCatalogModel[] = [
  {
    id: "llama-3.2-1b",
    name: "Llama 3.2 1B Instruct",
    family: "Meta Llama",
    params: "1B",
    sizeGb: 0.81,
    context: "128K",
    description: "Smallest and fastest. Good for quick answers, summaries and low-RAM Macs.",
    tags: ["fastest", "8 GB Macs"],
    filename: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Llama-3.2-1B-Instruct-GGUF", "Llama-3.2-1B-Instruct-Q4_K_M.gguf"),
    quality: 30,
  },
  {
    id: "gemma-2-2b",
    name: "Gemma 2 2B Instruct",
    family: "Google Gemma",
    params: "2B",
    sizeGb: 1.71,
    context: "8K",
    description: "Small, clear writer from Google. Fits easily in 8 GB of memory.",
    tags: ["small", "writing"],
    filename: "gemma-2-2b-it-Q4_K_M.gguf",
    url: hf("bartowski/gemma-2-2b-it-GGUF", "gemma-2-2b-it-Q4_K_M.gguf"),
    quality: 40,
  },
  {
    id: "qwen2.5-3b",
    name: "Qwen2.5 3B Instruct",
    family: "Qwen",
    params: "3B",
    sizeGb: 1.93,
    context: "32K",
    description: "Strong all-rounder for its size, with good multilingual support.",
    tags: ["balanced", "multilingual"],
    filename: "qwen2.5-3b-instruct-q4_k_m.gguf",
    url: hf("Qwen/Qwen2.5-3B-Instruct-GGUF", "qwen2.5-3b-instruct-q4_k_m.gguf"),
    quality: 52,
  },
  {
    id: "llama-3.2-3b",
    name: "Llama 3.2 3B Instruct",
    family: "Meta Llama",
    params: "3B",
    sizeGb: 2.02,
    context: "128K",
    description: "Fast assistant with long context. A good first local model.",
    tags: ["recommended", "16 GB Macs"],
    filename: "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Llama-3.2-3B-Instruct-GGUF", "Llama-3.2-3B-Instruct-Q4_K_M.gguf"),
    quality: 56,
  },
  {
    id: "gemma-3-4b",
    name: "Gemma 3 4B Instruct",
    family: "Google Gemma",
    params: "4B",
    sizeGb: 2.49,
    context: "128K",
    description: "Newer Gemma with vision support and a large context window.",
    tags: ["vision", "16 GB Macs"],
    filename: "google_gemma-3-4b-it-Q4_K_M.gguf",
    url: hf("bartowski/google_gemma-3-4b-it-GGUF", "google_gemma-3-4b-it-Q4_K_M.gguf"),
    quality: 64,
  },
  {
    id: "phi-4-mini",
    name: "Phi-4 Mini Instruct",
    family: "Microsoft Phi",
    params: "3.8B",
    sizeGb: 2.49,
    context: "128K",
    description: "Compact reasoning model with strong math and code skills.",
    tags: ["reasoning", "code"],
    filename: "microsoft_Phi-4-mini-instruct-Q4_K_M.gguf",
    url: hf("bartowski/microsoft_Phi-4-mini-instruct-GGUF", "microsoft_Phi-4-mini-instruct-Q4_K_M.gguf"),
    quality: 62,
  },
  {
    id: "qwen2.5-coder-7b",
    name: "Qwen2.5 Coder 7B",
    family: "Qwen",
    params: "7B",
    sizeGb: 4.68,
    context: "32K",
    description: "Built for code: edits, explanations and everyday development tasks.",
    tags: ["coding", "16 GB Macs"],
    filename: "Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Qwen2.5-Coder-7B-Instruct-GGUF", "Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf"),
    quality: 76,
  },
  {
    id: "qwen2.5-7b",
    name: "Qwen2.5 7B Instruct",
    family: "Qwen",
    params: "7B",
    sizeGb: 4.68,
    context: "32K",
    description: "Reliable general assistant. A good balance of speed and quality.",
    tags: ["balanced", "16 GB Macs"],
    filename: "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Qwen2.5-7B-Instruct-GGUF", "Qwen2.5-7B-Instruct-Q4_K_M.gguf"),
    quality: 74,
  },
  {
    id: "mistral-7b",
    name: "Mistral 7B Instruct v0.3",
    family: "Mistral AI",
    params: "7B",
    sizeGb: 4.37,
    context: "32K",
    description: "Direct, concise open model from Mistral AI.",
    tags: ["balanced"],
    filename: "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf",
    url: hf("bartowski/Mistral-7B-Instruct-v0.3-GGUF", "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf"),
    quality: 68,
  },
  {
    id: "deepseek-r1-7b",
    name: "DeepSeek R1 Distill 7B",
    family: "DeepSeek",
    params: "7B",
    sizeGb: 4.68,
    context: "32K",
    description: "Shows its reasoning before the answer. Strong at math and logic.",
    tags: ["reasoning"],
    filename: "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf",
    url: hf("bartowski/DeepSeek-R1-Distill-Qwen-7B-GGUF", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf"),
    quality: 78,
  },
  {
    id: "llama-3.1-8b",
    name: "Llama 3.1 8B Instruct",
    family: "Meta Llama",
    params: "8B",
    sizeGb: 4.92,
    context: "128K",
    description: "Widely supported all-round model with long context.",
    tags: ["popular", "24 GB Macs"],
    filename: "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Meta-Llama-3.1-8B-Instruct-GGUF", "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf"),
    quality: 80,
  },
  {
    id: "qwen2.5-14b",
    name: "Qwen2.5 14B Instruct",
    family: "Qwen",
    params: "14B",
    sizeGb: 8.99,
    context: "32K",
    description: "Best quality here. Needs a 24 GB or larger Mac for a good speed.",
    tags: ["best quality", "24 GB+ Macs"],
    filename: "Qwen2.5-14B-Instruct-Q4_K_M.gguf",
    url: hf("bartowski/Qwen2.5-14B-Instruct-GGUF", "Qwen2.5-14B-Instruct-Q4_K_M.gguf"),
    quality: 92,
  },
];

export type FitLevel = "great" | "fits" | "tight" | "too-large" | "unknown";

export interface FitInfo {
  level: FitLevel;
  label: string;
  tokensPerSecond: number;
  neededGb: number;
  budgetGb: number;
}

/** Rough memory bandwidth per RAM tier, used only for a speed estimate. */
function bandwidthGbS(hw: HardwareInfo): number {
  if (hw.appleSilicon) {
    if (hw.ramGb >= 64) return 540;
    if (hw.ramGb >= 32) return 200;
    if (hw.ramGb >= 24) return 120;
    if (hw.ramGb >= 16) return 110;
    return 68;
  }
  if (hw.vramGb > 0) {
    if (hw.vramGb >= 24) return 800;
    if (hw.vramGb >= 16) return 650;
    if (hw.vramGb >= 8) return 450;
    if (hw.vramGb >= 4) return 280;
    return 180;
  }
  return 50;
}

/** Memory this computer can give a local model without heavy swapping. */
export function modelBudgetGb(hw: HardwareInfo): number {
  if (hw.appleSilicon || hw.vramGb <= 0) return hw.ramGb * 0.72;
  // A separate GPU must hold the model in VRAM for good speed. Allow a small
  // spill into RAM, but do not count system RAM as fast model memory.
  return Math.min(hw.ramGb * 0.6, hw.vramGb * 1.15);
}

/**
 * How well a model fits this computer. On Apple Silicon the GPU shares the
 * Mac's memory, so the budget is about 72% of RAM. With a separate GPU, the
 * budget is VRAM; otherwise system RAM is used.
 */
export function fitFor(model: LocalCatalogModel, hw: HardwareInfo | null): FitInfo {
  if (!hw || !(hw.ramGb > 0)) {
    return { level: "unknown", label: "Checking this Mac", tokensPerSecond: 0, neededGb: model.sizeGb, budgetGb: 0 };
  }
  const needed = model.sizeGb + 0.85;
  const budget = modelBudgetGb(hw);
  const ratio = needed / Math.max(0.1, budget);
  let level: FitLevel = "great";
  if (ratio > 1.15) level = "too-large";
  else if (ratio > 0.98) level = "tight";
  else if (ratio > 0.72) level = "fits";
  const label =
    level === "great"
      ? "Fits great"
      : level === "fits"
        ? "Fits"
        : level === "tight"
          ? "Tight fit"
          : "Too large";
  const tps = Math.max(1, Math.round((bandwidthGbS(hw) / model.sizeGb) * 0.48));
  return {
    level,
    label,
    tokensPerSecond: level === "too-large" ? 0 : tps,
    neededGb: Math.round(needed * 10) / 10,
    budgetGb: Math.round(budget * 10) / 10,
  };
}

/** The strongest model that fits comfortably, with a lighter fallback. */
export function recommendedModels(hw: HardwareInfo | null): LocalCatalogModel[] {
  // Do not call a model "best for this Mac" until the hardware is known.
  if (!hw || !(hw.ramGb > 0)) return [];
  const fits = LOCAL_CATALOG.filter((model) => {
    const fit = fitFor(model, hw);
    return fit.level === "great" || fit.level === "fits";
  }).sort((a, b) => b.quality - a.quality);
  if (fits.length) return fits.slice(0, 3);
  return [...LOCAL_CATALOG].sort((a, b) => a.sizeGb - b.sizeGb).slice(0, 2);
}

export function formatGb(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 MB";
  if (value >= 1) return `${value.toFixed(value >= 10 ? 0 : 2).replace(/\.00$/, "")} GB`;
  return `${Math.round(value * 1024)} MB`;
}

export function formatBytesShort(bytes: number): string {
  return formatGb(bytes / 1024 / 1024 / 1024);
}

async function invokeLocal<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!inTauri()) throw new Error("Local models run in the Lantas desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(name, args);
}

export const getHardware = () => invokeLocal<HardwareInfo>("local_hardware");
export const listLocalModels = () => invokeLocal<LocalModelFile[]>("local_models_list");
export const getEngineStatus = () => invokeLocal<EngineStatus>("local_engine_status");
export const getEngineStats = () => invokeLocal<EngineStats>("local_engine_stats");
export const installEngine = () => invokeLocal<string>("local_engine_install");
/** Context window to start a model with. Gemma 2 2B stops at 8K; every other catalog model is larger. */
export function contextForModel(idOrFile: string): number {
  return /gemma-2-2b/i.test(idOrFile) ? 8192 : 16384;
}
export const startLocalModel = (filename: string, context = contextForModel(filename)) =>
  invokeLocal<EngineStatus>("local_model_start", { filename, context });
export const stopLocalModel = () => invokeLocal<void>("local_model_stop");
export const deleteLocalModel = (filename: string) =>
  invokeLocal<void>("local_model_delete", { filename });
export const downloadLocalModel = (id: string, url: string, filename: string) =>
  invokeLocal<LocalModelFile>("local_model_download", { id, url, filename });

/** Subscribes to download and engine progress events. */
export async function onLocalModelProgress(
  handler: (progress: DownloadProgress) => void,
): Promise<() => void> {
  if (!inTauri()) return () => undefined;
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<DownloadProgress>("lantas:local-model-progress", (event) => {
    handler(event.payload);
  });
  return unlisten;
}
