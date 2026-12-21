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

/** True when the bundled model files are present in this build. */
export async function kokoroBundleReady(): Promise<boolean> {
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
  state: "idle" | "loading" | "ready" | "error";
  /** 0–100 while the model downloads. */
  progress: number;
  message: string;
}

let kokoroStatus: KokoroStatus = {
  state: "idle",
  progress: 0,
  message: "Kokoro loads when you first speak.",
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
  return () => {
    kokoroStatusHandlers.delete(handler);
  };
}

export function getKokoroStatus(): KokoroStatus {
  return kokoroStatus;
}

let kokoroModel: Promise<KokoroTTS> | null = null;

/** Loads Kokoro once, with one download for the whole app session. */
export async function loadKokoro(): Promise<KokoroTTS> {
  if (!kokoroModel) {
    setKokoroStatus({
      state: "loading",
      progress: 0,
      message: "Loading the on-device Kokoro voice…",
    });
    kokoroModel = (async () => {
      // Keep the ONNX WebAssembly runtime in the app bundle too. Without
      // this, Transformers.js downloads its .mjs and .wasm from a CDN, so a
      // fresh offline install cannot speak with Kokoro.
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
        // Load the ONNX runtime from the app bundle. Plain URLs are imported
        // directly (no blob URL wrapper, which WebKit can refuse), and one
        // thread runs in every webview without cross-origin isolation.
        onnx.wasm.wasmPaths = {
          mjs: `${assetBase()}models/ort/ort-wasm-simd-threaded.jsep.mjs`,
          wasm: `${assetBase()}models/ort/ort-wasm-simd-threaded.jsep.wasm`,
        };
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
      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, {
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

function releaseKokoroAudio(): void {
  const audio = kokoroAudio;
  kokoroAudio = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    try {
      audio.pause();
      audio.src = "";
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

/** Stops Kokoro audio and anything still generating. */
export function stopKokoroPlayback(): void {
  kokoroRun += 1;
  releaseKokoroAudio();
  const resolve = kokoroPlayResolve;
  kokoroPlayResolve = null;
  resolve?.();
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

function playAudioBlob(blob: Blob, run: number): Promise<void> {
  return new Promise((resolve) => {
    if (run !== kokoroRun) {
      resolve();
      return;
    }
    releaseKokoroAudio();
    const url = URL.createObjectURL(blob);
    kokoroObjectUrl = url;
    const audio = new Audio(url);
    kokoroAudio = audio;
    kokoroPlayResolve = () => resolve();
    const finish = () => {
      if (run !== kokoroRun) {
        resolve();
        return;
      }
      kokoroPlayResolve = null;
      releaseKokoroAudio();
      resolve();
    };
    audio.onended = finish;
    audio.onerror = finish;
    audio.play().catch(() => finish());
  });
}

/**
 * Speaks with Kokoro. Returns "ok", "interrupted" when the user stopped it,
 * or "failed" so the caller can fall back to the system voice.
 */
export async function speakWithKokoro(
  clean: string,
  options: { voice: string; speed: number },
): Promise<"ok" | "interrupted" | "failed"> {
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
      await playAudioBlob(audio.toBlob(), run);
      if (run !== kokoroRun) return "interrupted";
    }
    return "ok";
  } catch {
    return run === kokoroRun ? "failed" : "interrupted";
  }
}

/** True when a stopped build of Kokoro can still be generating audio. */
export function kokoroIsBusy(): boolean {
  return kokoroStatus.state === "loading";
}
