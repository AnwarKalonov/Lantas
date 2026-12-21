import type { CustomVoice } from "./types";
import { httpFetch } from "./providers";

/**
 * User-added voices over an OpenAI-compatible speech endpoint.
 *
 * Qwen3-TTS served by vLLM-Omni, SGLang or Libre WebUI, and any other server
 * that answers POST /v1/audio/speech, work here. The desktop app sends the
 * request through Tauri's HTTP bridge, so local servers do not need CORS
 * headers and the audio is played from the response body.
 */

export type CustomVoiceResult = "ok" | "interrupted" | "error";

let runToken = 0;
let lastError = "";
let inflight: AbortController | null = null;
let pendingResolve: (() => void) | null = null;

let sharedContext: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;
let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;

const REQUEST_TIMEOUT_MS = 120_000;

function setError(message: string): void {
  lastError = message.replace(/\s+/g, " ").trim().slice(0, 240);
}

/** The reason the last custom voice call failed, or an empty string. */
export function customVoiceError(): string {
  return lastError;
}

function clampSpeed(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.min(2, Math.max(0.5, value));
}

/**
 * Turns a base URL or a full endpoint into the speech URL.
 * `http://localhost:8000` becomes `/v1/audio/speech`; a full endpoint stays as
 * given.
 */
export function customVoiceEndpoint(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  const path = url.pathname.replace(/\/+$/, "");
  if (!path) url.pathname = "/v1/audio/speech";
  else if (path === "/v1") url.pathname = "/v1/audio/speech";
  else if (/\/v\d+$/.test(path)) url.pathname = `${path}/audio/speech`;
  return url.toString();
}

function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

function ensureContext(): AudioContext | null {
  if (sharedContext) return sharedContext;
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    sharedContext = new Ctor();
  } catch {
    sharedContext = null;
  }
  return sharedContext;
}

function releaseAudio(): void {
  const source = currentSource;
  currentSource = null;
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
  const audio = currentAudio;
  currentAudio = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    audio.onloadedmetadata = null;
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
  if (currentUrl) {
    try {
      URL.revokeObjectURL(currentUrl);
    } catch {
      /* ignore */
    }
    currentUrl = null;
  }
  const resolve = pendingResolve;
  pendingResolve = null;
  resolve?.();
}

/** Stops custom voice audio and cancels a request still waiting on the server. */
export function stopCustomVoice(): void {
  runToken += 1;
  if (inflight) {
    try {
      inflight.abort();
    } catch {
      /* ignore */
    }
    inflight = null;
  }
  releaseAudio();
}

async function playViaWebAudio(blob: Blob, myRun: number): Promise<boolean> {
  const ctx = ensureContext();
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
    if (myRun !== runToken) return false;
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    if (myRun !== runToken) return false;
    releaseAudio();
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      currentSource = source;
      pendingResolve = resolve;
      const done = () => {
        if (currentSource === source) {
          currentSource = null;
          try {
            source.disconnect();
          } catch {
            /* ignore */
          }
        }
        if (pendingResolve === resolve) pendingResolve = null;
        resolve();
      };
      source.onended = done;
      try {
        source.start(0);
      } catch {
        done();
      }
      // A webview that never fires onended must not hang speech.
      const limit = Math.max(5, Math.ceil(decoded.duration + 4)) * 1000;
      window.setTimeout(() => {
        if (currentSource === source && pendingResolve === resolve) done();
      }, limit);
    });
    return myRun === runToken;
  } catch {
    return false;
  }
}

function playViaAudioElement(blob: Blob, myRun: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (myRun !== runToken) {
      resolve(false);
      return;
    }
    releaseAudio();
    let settled = false;
    let played = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      releaseAudio();
      resolve(ok && myRun === runToken);
    };
    const audio = document.createElement("audio");
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.style.position = "fixed";
    audio.style.width = "0";
    audio.style.height = "0";
    audio.style.opacity = "0";
    audio.style.pointerEvents = "none";
    const url = URL.createObjectURL(blob);
    currentUrl = url;
    audio.src = url;
    document.body.appendChild(audio);
    currentAudio = audio;
    pendingResolve = () => finish(true);
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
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
    }, 3000);
  });
}

async function playBlob(blob: Blob, myRun: number): Promise<boolean> {
  if (myRun !== runToken) return false;
  if (await playViaWebAudio(blob, myRun)) return myRun === runToken;
  if (myRun !== runToken) return false;
  return await playViaAudioElement(blob, myRun);
}

function serverError(raw: string, status: number): string {
  const text = (raw || "").trim();
  let detail = "";
  if (text) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const nested = parsed.error as { message?: unknown } | undefined;
      const pick = nested?.message ?? parsed.error ?? parsed.message ?? parsed.detail ?? "";
      detail = typeof pick === "string" ? pick : JSON.stringify(pick);
    } catch {
      detail = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    }
  }
  const head =
    status && status !== 200
      ? `The voice server returned error ${status}`
      : "The voice server returned an error";
  return detail ? `${head}: ${detail.slice(0, 180)}` : `${head}.`;
}

/**
 * Speaks with a user-added voice. Returns "ok" when the audio played,
 * "interrupted" when the user stopped it or started another reply, and
 * "error" so the caller can fall back to the system voice.
 */
export async function speakWithCustomVoice(
  text: string,
  options: { voice: CustomVoice; rate: number },
): Promise<CustomVoiceResult> {
  const clean = text.replace(/\s+/g, " ").trim();
  lastError = "";
  if (!clean) return "ok";
  stopCustomVoice();
  const myRun = runToken;
  const voice = options.voice;
  const endpoint = customVoiceEndpoint(voice.endpoint);
  if (!endpoint) {
    setError("Add a voice server URL first, for example http://localhost:8000/v1/audio/speech.");
    return "error";
  }

  const body: Record<string, unknown> = { input: clean, response_format: "wav" };
  if (voice.model.trim()) body.model = voice.model.trim();
  if (voice.voice.trim()) body.voice = voice.voice.trim();
  if (voice.language.trim()) body.language = voice.language.trim();
  if (voice.instructions.trim()) body.instructions = voice.instructions.trim();
  if (voice.refAudio.trim()) body.ref_audio = voice.refAudio.trim();
  if (voice.refText.trim()) body.ref_text = voice.refText.trim();
  // Qwen3-TTS checkpoints served by vLLM-Omni and SGLang pick the task from
  // `task_type`. Send it only for those model ids so other OpenAI-compatible
  // servers never receive a field they do not know.
  if (/qwen3-tts/i.test(voice.model)) {
    if (/base/i.test(voice.model)) body.task_type = "Base";
    else if (/voicedesign/i.test(voice.model)) body.task_type = "VoiceDesign";
    else if (/customvoice/i.test(voice.model)) body.task_type = "CustomVoice";
  }
  const rate = Number.isFinite(options.rate) && options.rate > 0 ? options.rate : 1;
  const speed = clampSpeed(rate * (Number.isFinite(voice.speed) && voice.speed > 0 ? voice.speed : 1));
  if (Math.abs(speed - 1) > 0.001) body.speed = Number(speed.toFixed(2));

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "audio/*, application/json",
  };
  if (voice.apiKey.trim()) headers.authorization = `Bearer ${voice.apiKey.trim()}`;

  const controller = new AbortController();
  inflight = controller;
  let timer = 0;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
      reject(new DOMException("The voice server took too long to answer.", "AbortError"));
    }, REQUEST_TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([
      httpFetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (myRun !== runToken) return "interrupted";
    const type = (response.headers.get("content-type") || "").toLowerCase();
    if (!response.ok) {
      const raw = await response.text().catch(() => "");
      setError(serverError(raw, response.status));
      return "error";
    }
    if (type.includes("json") || type.startsWith("text/")) {
      const raw = await response.text().catch(() => "");
      setError(serverError(raw, response.status || 200));
      return "error";
    }
    const buffer = await response.arrayBuffer();
    if (myRun !== runToken) return "interrupted";
    if (!buffer || buffer.byteLength === 0) {
      setError("The voice server answered with no audio.");
      return "error";
    }
    const blob = new Blob([buffer], { type: type || "audio/wav" });
    const played = await playBlob(blob, myRun);
    if (myRun !== runToken) return "interrupted";
    if (!played) {
      setError("The voice server sent audio, but the app could not play it.");
      return "error";
    }
    return "ok";
  } catch (error) {
    if (myRun !== runToken) return "interrupted";
    const aborted =
      typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError";
    if (aborted) {
      setError("The voice server took too long to answer. Check that it is running.");
    } else {
      const detail = error instanceof Error ? error.message : String(error);
      setError(
        `Could not reach the voice server. Check the URL and that it is running. ${detail.slice(0, 120)}`,
      );
    }
    return "error";
  } finally {
    window.clearTimeout(timer);
    if (inflight === controller) inflight = null;
  }
}
