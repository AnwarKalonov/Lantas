import type { KokoroTTS } from "kokoro-js";
import { env } from "@huggingface/transformers";

/**
 * Kokoro (https://github.com/hexgrad/kokoro) local neural speech.
 *
 * Kokoro 82M ships inside the app in `public/models/kokoro` and runs through
 * kokoro-js and Transformers.js (WASM) on this device. There is no download
 * on first use and no network request: the model, tokenizer and every voice
 * file are read from the app bundle.
 */

export const KOKORO_MODEL = "kokoro";
const KOKORO_BUNDLE = "onnx-community/Kokoro-82M-v1.0-ONNX";
const KOKORO_VOICE_CACHE = "kokoro-voices";
export const DEFAULT_KOKORO_VOICE = "af_heart";

/** True inside the Lantas desktop shell, where Kokoro runs as a local sidecar. */
const isNativeKokoro = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function assetBase(): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) || "/";
  return base.endsWith("/") ? base : `${base}/`;
}

/** URL of the bundled voice model folder, served by the app itself. */
export function kokoroAssetUrl(path = ""): string {
  return `${assetBase()}models/kokoro/${path}`;
}

let kokoroFetchPatched = false;

/**
 * kokoro-js loads every voice from a fixed Hugging Face URL and only checks
 * Cache Storage before it. Cache Storage is not always available inside the
 * desktop webview, and the library then calls the network. Redirect those
 * voice requests to the files shipped in the app bundle before the library
 * sees them, so voices load offline too.
 */
function redirectKokoroVoices(): void {
  if (kokoroFetchPatched || typeof window === "undefined" || typeof window.fetch !== "function") return;
  kokoroFetchPatched = true;
  const original = window.fetch.bind(window);
  const voiceUrl = new RegExp(
    `^https://huggingface\\.co/${KOKORO_BUNDLE}/resolve/main/(voices/[a-z0-9_]+\\.bin)(?:\\?.*)?$`,
    "i",
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const match = voiceUrl.exec(raw);
    if (match) return original(kokoroAssetUrl(match[1]), init);
    return original(input, init);
  }) as typeof window.fetch;
}

/**
 * kokoro-js looks voices up under a Hugging Face URL and checks Cache Storage
 * first. Putting the bundled voice file in that cache under the same key is a
 * second path to the same bundled file; the fetch redirect above is the first.
 */
async function primeKokoroVoice(voice: string): Promise<void> {
  redirectKokoroVoices();
  if (typeof caches === "undefined") return;
  const remoteKey = `https://huggingface.co/${KOKORO_BUNDLE}/resolve/main/voices/${voice}.bin`;
  try {
    const cache = await caches.open(KOKORO_VOICE_CACHE);
    if (await cache.match(remoteKey)) return;
    const response = await fetch(kokoroAssetUrl(`voices/${voice}.bin`));
    if (!response.ok) return;
    const bytes = await response.arrayBuffer();
    await cache.put(
      remoteKey,
      new Response(bytes, { headers: { "content-type": "application/octet-stream" } }),
    );
  } catch {
    /* Cache Storage unavailable: the fetch redirect still loads the voice. */
  }
}

/** True when Kokoro is installed on this computer (native) or bundled (web preview). */
export async function kokoroBundleReady(): Promise<boolean> {
  if (isNativeKokoro) {
    const status = await refreshNativeKokoroStatus();
    return Boolean(status.installed) || status.state === "ready";
  }
  try {
    const response = await fetch(kokoroAssetUrl("onnx/model_quantized.onnx"), { method: "HEAD" });
    return response.ok;
  } catch {
    return false;
  }
}

export interface KokoroVoice {
  id: string;
  name: string;
  /** BCP-47-ish language used for grouping, e.g. "en-US". */
  language: string;
  languageLabel: string;
  gender: "Female" | "Male";
}

/**
 * The voices supported by kokoro-js 1.2.1 (Kokoro v1.0, American and British
 * English). The list is ordered best first so the picker opens on the natural
 * voices. Other language bins ship in the package but the library has no
 * phonemizer mapping for them in this version.
 */
export const KOKORO_VOICES: KokoroVoice[] = [
  { id: "af_heart", name: "Heart", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_bella", name: "Bella", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_nicole", name: "Nicole", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_aoede", name: "Aoede", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_kore", name: "Kore", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_sarah", name: "Sarah", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_alloy", name: "Alloy", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_nova", name: "Nova", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_sky", name: "Sky", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_jessica", name: "Jessica", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "af_river", name: "River", language: "en-US", languageLabel: "American English", gender: "Female" },
  { id: "am_fenrir", name: "Fenrir", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_michael", name: "Michael", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_puck", name: "Puck", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_onyx", name: "Onyx", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_echo", name: "Echo", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_eric", name: "Eric", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_liam", name: "Liam", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_adam", name: "Adam", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "am_santa", name: "Santa", language: "en-US", languageLabel: "American English", gender: "Male" },
  { id: "bf_emma", name: "Emma", language: "en-GB", languageLabel: "British English", gender: "Female" },
  { id: "bf_isabella", name: "Isabella", language: "en-GB", languageLabel: "British English", gender: "Female" },
  { id: "bf_alice", name: "Alice", language: "en-GB", languageLabel: "British English", gender: "Female" },
  { id: "bf_lily", name: "Lily", language: "en-GB", languageLabel: "British English", gender: "Female" },
  { id: "bm_george", name: "George", language: "en-GB", languageLabel: "British English", gender: "Male" },
  { id: "bm_fable", name: "Fable", language: "en-GB", languageLabel: "British English", gender: "Male" },
  { id: "bm_lewis", name: "Lewis", language: "en-GB", languageLabel: "British English", gender: "Male" },
  { id: "bm_daniel", name: "Daniel", language: "en-GB", languageLabel: "British English", gender: "Male" },
];

const KOKORO_IDS = new Set(KOKORO_VOICES.map((voice) => voice.id));

export function isKokoroVoice(id: string | undefined | null): boolean {
  return Boolean(id && KOKORO_IDS.has(id));
}

export function kokoroVoice(id: string | undefined | null): KokoroVoice {
  return KOKORO_VOICES.find((voice) => voice.id === id) ?? KOKORO_VOICES[0];
}

export interface KokoroStatus {
  state: "idle" | "installing" | "loading" | "ready" | "error";
  /** 0–100 while the model downloads. */
  progress: number;
  message: string;
  /** Native sidecar: files are on disk and the Python environment exists. */
  installed?: boolean;
  /** Native sidecar: the local Kokoro server is running. */
  running?: boolean;
}

interface NativeKokoroStatus {
  state?: string;
  progress?: number;
  message?: string;
  installed?: boolean;
  running?: boolean;
}

let kokoroStatus: KokoroStatus = {
  state: "idle",
  progress: 0,
  message: isNativeKokoro
    ? "Kokoro needs a one-time install on this Mac (about 150 MB)."
    : "Kokoro loads when you first speak.",
};
const kokoroStatusHandlers = new Set<(status: KokoroStatus) => void>();

function setKokoroStatus(patch: Partial<KokoroStatus>): void {
  kokoroStatus = { ...kokoroStatus, ...patch };
  for (const handler of Array.from(kokoroStatusHandlers)) {
    try {
      handler(kokoroStatus);
    } catch {
      /* a broken listener must not stop speech */
    }
  }
}

/** Live loading/download state for the Voice settings page. */
export function subscribeKokoroStatus(handler: (status: KokoroStatus) => void): () => void {
  kokoroStatusHandlers.add(handler);
  handler(kokoroStatus);
  if (isNativeKokoro) {
    ensureNativeKokoroEvents();
    void refreshNativeKokoroStatus().then((status) => handler(status));
  }
  return () => {
    kokoroStatusHandlers.delete(handler);
  };
}

export function getKokoroStatus(): KokoroStatus {
  return kokoroStatus;
}

let kokoroModel: Promise<KokoroTTS> | null = null;
let kokoroBlobUrl: string | null = null;

/**
 * The plain WASM build of ONNX Runtime, not the JSEP/WebGPU build. In WebKit
 * (WKWebView on macOS) the JSEP build pins gigabytes of memory and stalls on a
 * model as small as Kokoro, while the plain SIMD build runs in normal memory.
 */
const ORT_MJS = "ort-wasm-simd-threaded.mjs";
const ORT_WASM = "ort-wasm-simd-threaded.wasm";

async function ortModuleUrl(useBlob: boolean): Promise<string> {
  const plain = `${assetBase()}models/ort/${ORT_MJS}`;
  if (!useBlob) return plain;
  // Vite's dev server refuses to import a file that lives in /public, and a
  // WebKit webview can be picky about module imports from a custom scheme.
  // Fetching the same file and importing it as a blob module works in both.
  if (kokoroBlobUrl) return kokoroBlobUrl;
  const response = await fetch(plain);
  if (!response.ok) throw new Error(`ONNX runtime missing (${response.status})`);
  const source = await response.text();
  kokoroBlobUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  return kokoroBlobUrl;
}

async function loadKokoroOnce(useBlob: boolean): Promise<KokoroTTS> {
  const onnx = (
    env.backends as unknown as {
      onnx?: {
        wasm?: {
          wasmPaths?: string | { mjs?: string; wasm?: string };
          numThreads?: number;
          proxy?: boolean;
        };
      };
    }
  )?.onnx;
  if (onnx?.wasm) {
    onnx.wasm.wasmPaths = {
      mjs: await ortModuleUrl(useBlob),
      wasm: `${assetBase()}models/ort/${ORT_WASM}`,
    };
    // One thread needs no SharedArrayBuffer and no cross-origin isolation,
    // which a desktop webview does not have.
    onnx.wasm.numThreads = 1;
    onnx.wasm.proxy = false;
  }
  redirectKokoroVoices();
  const { KokoroTTS } = await import("kokoro-js");
  // Read the model from this app's own bundle. Remote access is off so a
  // missing file fails clearly instead of calling out to the internet.
  env.allowLocalModels = true;
  env.localModelPath = `${assetBase()}models/`;
  env.allowRemoteModels = false;
  env.useBrowserCache = false;
  let lastPercent = -1;
  return KokoroTTS.from_pretrained(KOKORO_MODEL, {
    dtype: "q8",
    device: "wasm",
    progress_callback: (event: {
      status?: string;
      file?: string;
      progress?: number;
      loaded?: number;
      total?: number;
    }) => {
      if (event?.status !== "progress") return;
      const file = String(event.file ?? "");
      const percent =
        typeof event.progress === "number" && Number.isFinite(event.progress)
          ? Math.max(0, Math.min(100, Math.round(event.progress)))
          : typeof event.loaded === "number" && typeof event.total === "number" && event.total > 0
            ? Math.round((event.loaded / event.total) * 100)
            : 0;
      if (percent === lastPercent && percent < 100) return;
      lastPercent = percent;
      const which = /model/i.test(file)
        ? "Voice model"
        : /tokenizer|vocab|config/i.test(file)
          ? "Vocabulary"
          : "Voice files";
      setKokoroStatus({
        state: "loading",
        progress: percent,
        message: `${which} · ${percent}%`,
      });
    },
  });
}

/** Loads Kokoro once, with one download for the whole app session. */
export async function loadKokoro(): Promise<KokoroTTS> {
  if (!kokoroModel) {
    setKokoroStatus({
      state: "loading",
      progress: 0,
      message: "Loading the on-device Kokoro voice…",
    });
    kokoroModel = (async () => {
      let tts: KokoroTTS;
      try {
        tts = await loadKokoroOnce(false);
      } catch (first) {
        // The direct module URL failed (Vite dev server, or a webview that
        // blocks module imports from the app scheme): retry through a blob.
        tts = await loadKokoroOnce(true).catch(() => {
          throw first;
        });
      }
      setKokoroStatus({
        state: "ready",
        progress: 100,
        message: "Kokoro is installed on this Mac and ready.",
      });
      return tts;
    })().catch((error) => {
      kokoroModel = null;
      const detail = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
      const short = detail.length > 160 ? `${detail.slice(0, 159)}…` : detail;
      setKokoroStatus({
        state: "error",
        progress: 0,
        message: short
          ? `Kokoro could not load: ${short}`
          : "The bundled Kokoro voice could not load. Lantas will use the system voice instead.",
      });
      throw error;
    });
  }
  return kokoroModel;
}

let kokoroAudio: HTMLAudioElement | null = null;
let kokoroObjectUrl: string | null = null;
let kokoroRun = 0;
let kokoroPlayResolve: (() => void) | null = null;
let kokoroContext: AudioContext | null = null;
let kokoroSource: AudioBufferSourceNode | null = null;
let kokoroUnlockInstalled = false;

function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function ensureKokoroContext(): AudioContext | null {
  if (kokoroContext) return kokoroContext;
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    kokoroContext = new Ctor();
  } catch {
    kokoroContext = null;
  }
  return kokoroContext;
}

/**
 * WebKit only lets a webview start audio after a real click or key press, and
 * that permission expires while the first Kokoro sentence is still being made
 * (12 seconds or more). Opening the audio context once on the first gesture
 * keeps playback allowed for the rest of the session, including replies that
 * Lantas Live speaks on its own.
 */
function installKokoroUnlock(): void {
  if (kokoroUnlockInstalled || typeof window === "undefined") return;
  kokoroUnlockInstalled = true;
  const unlock = () => {
    const ctx = ensureKokoroContext();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      const frame = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = frame;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      /* the next play attempt asks again */
    }
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
    window.removeEventListener("touchstart", unlock, true);
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
  window.addEventListener("touchstart", unlock, true);
}

try {
  installKokoroUnlock();
} catch {
  /* non-browser runtime */
}

function releaseKokoroAudio(): void {
  const audio = kokoroAudio;
  kokoroAudio = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      /* ignore */
    }
    try {
      audio.remove();
    } catch {
      /* ignore */
    }
  }
  const source = kokoroSource;
  kokoroSource = null;
  if (source) {
    source.onended = null;
    try {
      source.stop();
    } catch {
      /* already ended */
    }
    try {
      source.disconnect();
    } catch {
      /* ignore */
    }
  }
  if (kokoroObjectUrl) {
    try {
      URL.revokeObjectURL(kokoroObjectUrl);
    } catch {
      /* ignore */
    }
    kokoroObjectUrl = null;
  }
}

/* ------------------------------------------------------------------ *
 * Native Kokoro (desktop app)
 *
 * The Tauri sidecar (`engine/kokoro_server.py` using thewh1teagle's
 * kokoro-onnx) runs on this computer. It installs its Python environment and
 * model files into `~/.lantas/kokoro` on first use, serves WAV audio on
 * 127.0.0.1:8790, and Lantas plays it through the system audio output.
 * ------------------------------------------------------------------ */

let nativeKokoroInit = false;

function applyNativeStatus(raw: NativeKokoroStatus | null | undefined): KokoroStatus {
  if (!raw || typeof raw.state !== "string") return kokoroStatus;
  const states = ["idle", "installing", "loading", "ready", "error"];
  const state = (states.includes(raw.state) ? raw.state : "idle") as KokoroStatus["state"];
  setKokoroStatus({
    state,
    progress:
      typeof raw.progress === "number" && Number.isFinite(raw.progress)
        ? Math.max(0, Math.min(100, raw.progress))
        : 0,
    message: typeof raw.message === "string" && raw.message ? raw.message : kokoroStatus.message,
    installed: Boolean(raw.installed),
    running: Boolean(raw.running),
  });
  return kokoroStatus;
}

async function refreshNativeKokoroStatus(): Promise<KokoroStatus> {
  if (!isNativeKokoro) return kokoroStatus;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<NativeKokoroStatus>("kokoro_status");
    return applyNativeStatus(raw);
  } catch {
    return kokoroStatus;
  }
}

function ensureNativeKokoroEvents(): void {
  if (!isNativeKokoro || nativeKokoroInit) return;
  nativeKokoroInit = true;
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<{ state?: string; progress?: number; message?: string }>(
        "lantas:kokoro-progress",
        (event) => {
          const payload = event.payload ?? {};
          if (typeof payload.state !== "string") return;
          const states = ["idle", "installing", "loading", "ready", "error"];
          const state = (states.includes(payload.state) ? payload.state : "idle") as KokoroStatus["state"];
          setKokoroStatus({
            state,
            progress:
              typeof payload.progress === "number" && Number.isFinite(payload.progress)
                ? Math.max(0, Math.min(100, payload.progress))
                : kokoroStatus.progress,
            message: payload.message || kokoroStatus.message,
          });
        },
      ),
    )
    .catch(() => undefined);
  void refreshNativeKokoroStatus();
}

/**
 * One-time install on this computer: Python environment, kokoro-onnx and the
 * model files. Resolves true when Kokoro is ready to speak.
 */
export async function installKokoro(): Promise<boolean> {
  if (!isNativeKokoro) {
    setKokoroStatus({
      state: "error",
      progress: 0,
      message: "Kokoro installs inside the Lantas desktop app.",
    });
    return false;
  }
  ensureNativeKokoroEvents();
  setKokoroStatus({
    state: "installing",
    progress: 0,
    message: "Installing Kokoro on this Mac… this can take a minute.",
  });
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const status = await invoke<NativeKokoroStatus>("kokoro_install");
    applyNativeStatus(status);
    return status.state === "ready";
  } catch (error) {
    const detail = (error instanceof Error ? error.message : String(error))
      .replace(/\s+/g, " ")
      .trim();
    setKokoroStatus({
      state: "error",
      progress: 0,
      message: detail.slice(0, 240) || "Kokoro could not install on this Mac.",
    });
    return false;
  }
}

async function speakWithNativeKokoro(
  clean: string,
  options: { voice: string; speed: number },
): Promise<"ok" | "interrupted" | "failed"> {
  stopKokoroPlayback();
  const run = kokoroRun;
  ensureNativeKokoroEvents();
  const voice = isKokoroVoice(options.voice) ? options.voice : DEFAULT_KOKORO_VOICE;
  const speed = Math.min(2, Math.max(0.5, Number.isFinite(options.speed) ? options.speed : 1));
  const chunks = splitForSpeech(clean);
  if (chunks.length === 0) return "ok";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    // Make sure an older sentence is quiet before this one starts.
    await invoke("kokoro_stop_speaking").catch(() => undefined);
    if (run !== kokoroRun) return "interrupted";
    for (const chunk of chunks) {
      if (run !== kokoroRun) return "interrupted";
      await invoke<string>("kokoro_speak", { text: chunk, voice, speed });
      if (run !== kokoroRun) return "interrupted";
    }
    if (kokoroStatus.state === "error" || kokoroStatus.state === "installing") {
      setKokoroStatus({
        state: "ready",
        progress: 100,
        message: "Kokoro is ready on this Mac.",
        installed: true,
      });
    }
    return "ok";
  } catch (error) {
    if (run !== kokoroRun) return "interrupted";
    const detail = (error instanceof Error ? error.message : String(error))
      .replace(/\s+/g, " ")
      .trim();
    setKokoroStatus({
      state: "error",
      progress: 0,
      message: detail.slice(0, 240) || "Kokoro could not speak.",
    });
    return "failed";
  }
}

/** Stops Kokoro audio and anything still generating. */
export function stopKokoroPlayback(): void {
  kokoroRun += 1;
  releaseKokoroAudio();
  const resolve = kokoroPlayResolve;
  kokoroPlayResolve = null;
  resolve?.();
  if (isNativeKokoro) {
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("kokoro_stop_speaking"))
      .catch(() => undefined);
  }
}

/** Splits a long reply into sentences so playback starts before all audio is made. */
function splitForSpeech(text: string): string[] {
  const pieces = text
    .split(/(?<=[.!?…])["')\]\u201d\u2019]*\s+|\n+/)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (piece.length > 260) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      for (let index = 0; index < piece.length; index += 240) {
        chunks.push(piece.slice(index, index + 240).trim());
      }
      continue;
    }
    if (current && `${current} ${piece}`.length > 240) {
      chunks.push(current);
      current = piece;
    } else {
      current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

/** Plays PCM WAV through Web Audio. Works in WKWebView where blob <audio> is flaky. */
async function playViaWebAudio(blob: Blob, run: number): Promise<boolean> {
  const ctx = ensureKokoroContext();
  if (!ctx) return false;
  try {
    if (ctx.state === "suspended") {
      await Promise.race([
        ctx.resume().catch(() => undefined),
        new Promise((resolve) => window.setTimeout(resolve, 600)),
      ]);
    }
    if (ctx.state !== "running") return false;
    const bytes = await blob.arrayBuffer();
    if (run !== kokoroRun) return true;
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    if (run !== kokoroRun) return true;
    releaseKokoroAudio();
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      kokoroSource = source;
      kokoroPlayResolve = resolve;
      const done = () => {
        if (kokoroSource === source) {
          kokoroSource = null;
          try {
            source.disconnect();
          } catch {
            /* ignore */
          }
        }
        if (kokoroPlayResolve === resolve) kokoroPlayResolve = null;
        resolve();
      };
      source.onended = done;
      try {
        source.start(0);
      } catch {
        done();
      }
      // Safety net: a webview that never fires onended must not hang speech.
      const limit = Math.max(5, Math.ceil(decoded.duration + 4)) * 1000;
      window.setTimeout(() => {
        if (kokoroSource === source && kokoroPlayResolve === resolve) done();
      }, limit);
    });
    return true;
  } catch {
    return false;
  }
}

/** Plays WAV through an <audio> element attached to the page. */
function playViaAudioElement(blob: Blob, run: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (run !== kokoroRun) {
      resolve(true);
      return;
    }
    releaseKokoroAudio();
    let settled = false;
    let played = false;
    let resolvePlayback: (() => void) | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (resolvePlayback && kokoroPlayResolve === resolvePlayback) kokoroPlayResolve = null;
      releaseKokoroAudio();
      resolve(ok);
    };
    resolvePlayback = () => finish(true);
    const audio = document.createElement("audio");
    audio.preload = "auto";
    audio.style.position = "fixed";
    audio.style.width = "0";
    audio.style.height = "0";
    audio.style.opacity = "0";
    audio.style.pointerEvents = "none";
    audio.setAttribute("playsinline", "");
    const url = URL.createObjectURL(blob);
    kokoroObjectUrl = url;
    audio.src = url;
    document.body.appendChild(audio);
    kokoroAudio = audio;
    kokoroPlayResolve = resolvePlayback;
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
    // Some webviews resolve play() but never fire ended. Release speech after
    // the clip length plus a margin so Kokoro is never left "busy" forever.
    audio.onloadedmetadata = () => {
      const seconds = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 30;
      window.setTimeout(() => {
        if (!settled) finish(true);
      }, Math.max(5, Math.ceil(seconds + 4)) * 1000);
    };
    const attempt = audio.play();
    if (attempt && typeof attempt.then === "function") {
      attempt
        .then(() => {
          played = true;
        })
        .catch(() => finish(false));
    }
    window.setTimeout(() => {
      if (!settled && !played) finish(false);
    }, 2500);
  });
}

async function playAudioBlob(blob: Blob, run: number): Promise<boolean> {
  if (run !== kokoroRun) return true;
  if (await playViaWebAudio(blob, run)) return run === kokoroRun;
  if (run !== kokoroRun) return true;
  return playViaAudioElement(blob, run);
}

/**
 * Speaks with Kokoro. Returns "ok", "interrupted" when the user stopped it,
 * or "failed" so the caller can fall back to the system voice.
 */
export async function speakWithKokoro(
  clean: string,
  options: { voice: string; speed: number },
): Promise<"ok" | "interrupted" | "failed"> {
  if (isNativeKokoro) return speakWithNativeKokoro(clean, options);
  stopKokoroPlayback();
  const run = kokoroRun;
  try {
    const tts = await loadKokoro();
    if (run !== kokoroRun) return "interrupted";
    const chunks = splitForSpeech(clean);
    if (chunks.length === 0) return "ok";
    const voice = isKokoroVoice(options.voice) ? options.voice : DEFAULT_KOKORO_VOICE;
    const speed = Math.min(2, Math.max(0.5, options.speed));
    await primeKokoroVoice(voice);
    let pending: Promise<{ toBlob: () => Blob }> = tts.generate(chunks[0], {
      voice: voice as never,
      speed,
    });
    for (let index = 0; index < chunks.length; index += 1) {
      let audio: { toBlob: () => Blob };
      try {
        audio = await pending;
      } catch (error) {
        if (run !== kokoroRun) return "interrupted";
        const detail = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
        setKokoroStatus({
          state: "error",
          progress: 0,
          message: detail ? `Kokoro could not speak: ${detail.slice(0, 160)}` : "Kokoro could not speak.",
        });
        return "failed";
      }
      if (run !== kokoroRun) return "interrupted";
      if (index + 1 < chunks.length) {
        pending = tts.generate(chunks[index + 1], { voice: voice as never, speed });
      }
      const played = await playAudioBlob(audio.toBlob(), run);
      if (run !== kokoroRun) return "interrupted";
      if (!played) {
        setKokoroStatus({
          state: "error",
          progress: 0,
          message: "Kokoro made the audio, but this webview blocked playback.",
        });
        return "failed";
      }
      if (kokoroStatus.state === "error") {
        setKokoroStatus({
          state: "ready",
          progress: 100,
          message: "Kokoro is installed on this Mac and ready.",
        });
      }
    }
    return "ok";
  } catch {
    return run === kokoroRun ? "failed" : "interrupted";
  }
}

/** True when Kokoro is installing or a stopped build can still be generating audio. */
export function kokoroIsBusy(): boolean {
  return kokoroStatus.state === "loading" || kokoroStatus.state === "installing";
}
