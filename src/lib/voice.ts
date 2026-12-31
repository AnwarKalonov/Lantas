import type { CustomVoice, VoiceEngine, VoiceSettings } from "./types";
import { speakWithCustomVoice, stopCustomVoice } from "./customVoice";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  isKokoroVoice,
  kokoroVoice,
  loadKokoro,
  speakWithKokoro,
  stopKokoroPlayback,
  subscribeKokoroStatus,
  getKokoroStatus,
  kokoroIsBusy,
  installKokoro,
  KOKORO_MODEL,
  type KokoroStatus,
  type KokoroVoice,
} from "./kokoro";
import {
  inTauri,
  listVoices,
  liveSpeechCancel,
  liveSpeechSay,
  liveSpeechStart,
  liveSpeechStop,
  liveSpeechStopSpeaking,
  type VoiceInfo,
} from "./native";

/**
 * The voice layer for chat.
 *
 * Listening uses the macOS speech recognizer (native `speech.m`), and spoken
 * replies use the Mac's own voices through AVSpeechSynthesizer. That costs
 * nothing and needs no API key. Enhanced and Premium voices installed in
 * System Settings sound natural, and every installed voice can be picked with
 * its own rate and pitch. In the browser preview the module falls back to
 * Web Speech so the buttons still do something.
 */

export type { VoiceInfo };
export type VoiceQuality = VoiceInfo["quality"];
export {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  KOKORO_MODEL,
  isKokoroVoice,
  kokoroVoice,
  loadKokoro,
  subscribeKokoroStatus,
  getKokoroStatus,
  kokoroIsBusy,
  installKokoro,
};
export type { KokoroStatus, KokoroVoice };

export interface VoiceEvent {
  type:
    | "starting"
    | "ready"
    | "partial"
    | "final"
    | "stopping"
    | "canceled"
    | "error"
    | "level"
    | string;
  text?: string;
  message?: string;
  /** 0..1 microphone level while listening. */
  rms?: number;
}

export interface SpeakOptions {
  /** A system voice id from `loadVoices()`, or a Kokoro voice id. */
  voice?: string;
  /** 1.0 is normal speed; clamped to 0.5–1.7. */
  rate?: number;
  /** 1.0 is the voice's normal pitch; clamped to 0.5–2.0. */
  pitch?: number;
  /** Kokoro (local neural speech) or the macOS system voice. */
  engine?: VoiceEngine;
  /** Kokoro voice id, e.g. "af_heart". */
  kokoroVoice?: string;
  /** A user-added voice, such as a Qwen3-TTS server. */
  customVoice?: CustomVoice;
}

const RATE_MIN = 0.5;
const RATE_MAX = 1.7;
const PITCH_MIN = 0.5;
const PITCH_MAX = 2;

const QUALITY_RANK: Record<VoiceQuality, number> = {
  premium: 2,
  enhanced: 1,
  default: 0,
};

function clampRate(value?: number): number {
  const rate = typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, rate));
}

function clampPitch(value?: number): number {
  const pitch = typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
  return Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch));
}

function preferredLanguage(): string {
  if (typeof navigator !== "undefined" && navigator.language) return navigator.language;
  return "en-US";
}

/** 0 exact match, 1 same language family, 2 English, 3 everything else. */
function languageScore(language: string, preferred: string): number {
  const lang = (language || "").toLowerCase();
  const want = preferred.toLowerCase();
  if (lang === want) return 0;
  const langPrefix = lang.split("-")[0];
  const wantPrefix = want.split("-")[0];
  if (wantPrefix && langPrefix === wantPrefix) return 1;
  if (langPrefix === "en") return 2;
  return 3;
}

function qualityOf(value: unknown): VoiceQuality {
  return value === "premium" || value === "enhanced" ? value : "default";
}

function sortVoices(voices: VoiceInfo[]): VoiceInfo[] {
  const preferred = preferredLanguage();
  const seen = new Set<string>();
  const clean: VoiceInfo[] = [];
  for (const voice of voices) {
    if (!voice || typeof voice.id !== "string" || !voice.id) continue;
    if (seen.has(voice.id)) continue;
    seen.add(voice.id);
    clean.push({
      id: voice.id,
      name: typeof voice.name === "string" && voice.name ? voice.name : voice.id,
      language: typeof voice.language === "string" ? voice.language : "",
      quality: qualityOf(voice.quality),
      ...(typeof voice.gender === "string" ? { gender: voice.gender } : {}),
    });
  }
  return clean.sort((a, b) => {
    const byLanguage = languageScore(a.language, preferred) - languageScore(b.language, preferred);
    if (byLanguage !== 0) return byLanguage;
    const byQuality = QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality];
    if (byQuality !== 0) return byQuality;
    return a.name.localeCompare(b.name);
  });
}

function webVoiceList(): VoiceInfo[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  try {
    const voices = window.speechSynthesis.getVoices();
    return voices.map((voice) => ({
      id: voice.voiceURI || voice.name,
      name: voice.name || voice.voiceURI || "Voice",
      language: voice.lang || "en-US",
      quality: qualityOf(
        /enhanced|premium|neural|natural|siri/i.test(`${voice.name} ${voice.voiceURI}`)
          ? "enhanced"
          : "default",
      ),
    }));
  } catch {
    return [];
  }
}

/**
 * Every voice installed on this Mac. In the desktop app the list comes from
 * AVSpeechSynthesisVoice; in a browser it comes from Web Speech. The user's
 * language is first, then the better quality voices.
 */
export async function loadVoices(): Promise<VoiceInfo[]> {
  if (inTauri()) {
    try {
      return sortVoices(await listVoices());
    } catch {
      return [];
    }
  }
  const immediate = webVoiceList();
  if (immediate.length > 0) return sortVoices(immediate);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  return new Promise<VoiceInfo[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        window.speechSynthesis.removeEventListener("voiceschanged", finish);
      } catch {
        /* an engine without events simply keeps its list */
      }
      resolve(sortVoices(webVoiceList()));
    };
    const timer = window.setTimeout(finish, 1200);
    try {
      window.speechSynthesis.addEventListener("voiceschanged", finish);
    } catch {
      /* ignore */
    }
    // Some engines only fill the list after a second read.
    window.setTimeout(() => {
      if (!settled && webVoiceList().length > 0) finish();
    }, 120);
  });
}

/* ------------------------------------------------------------------ *
 * Browser fallback (Web Speech)
 * ------------------------------------------------------------------ */

interface WebRecognitionAlternative {
  transcript?: string;
}

interface WebRecognitionResult {
  0?: WebRecognitionAlternative;
  isFinal?: boolean;
  length?: number;
}

interface WebRecognitionEvent {
  resultIndex?: number;
  results?: ArrayLike<WebRecognitionResult>;
}

interface WebRecognitionErrorEvent {
  error?: string;
  message?: string;
}

interface WebRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((event: WebRecognitionEvent) => void) | null;
  onerror: ((event: WebRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

type WebRecognitionCtor = new () => WebRecognitionLike;

function webRecognitionCtor(): WebRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: WebRecognitionCtor;
    webkitSpeechRecognition?: WebRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const webHandlers = new Set<(event: VoiceEvent) => void>();
let webRecognition: WebRecognitionLike | null = null;

function emitWeb(event: VoiceEvent): void {
  for (const handler of Array.from(webHandlers)) {
    try {
      handler(event);
    } catch {
      /* a broken listener must not stop the voice state machine */
    }
  }
}

function webErrorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is off. Allow Lantas in System Settings → Privacy & Security → Microphone.";
    case "no-speech":
      return "No speech was detected. Try again.";
    case "audio-capture":
      return "No microphone was found.";
    case "network":
      return "Speech recognition needs a connection in the browser preview.";
    default:
      return "Speech recognition stopped. Try again.";
  }
}

/**
 * Subscribes to dictation events. In the desktop app these are the JSON
 * events from `speech.m` on `lantas:live-speech`; in the browser they come
 * from the Web Speech fallback. Returns an unsubscribe function.
 */
export function onVoiceEvent(handler: (event: VoiceEvent) => void): () => void {
  if (inTauri()) {
    let stopped = false;
    let release: (() => void) | null = null;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("lantas:live-speech", (event) => {
          if (stopped) return;
          let parsed: unknown = event.payload;
          if (typeof parsed === "string") {
            try {
              parsed = JSON.parse(parsed);
            } catch {
              return;
            }
          }
          if (!parsed || typeof parsed !== "object") return;
          const record = parsed as Record<string, unknown>;
          if (typeof record.type !== "string") return;
          handler({
            type: record.type,
            ...(typeof record.text === "string" ? { text: record.text } : {}),
            ...(typeof record.message === "string" ? { message: record.message } : {}),
            ...(typeof record.rms === "number" ? { rms: record.rms } : {}),
          });
        }),
      )
      .then((unlisten) => {
        if (stopped) unlisten();
        else release = unlisten;
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
      release?.();
      release = null;
    };
  }
  webHandlers.add(handler);
  return () => {
    webHandlers.delete(handler);
  };
}

/**
 * Starts listening. Resolves true when the request was accepted; the words
 * arrive later as `partial` and `final` events.
 */
export async function startListening(locale = "en-US"): Promise<boolean> {
  if (inTauri()) {
    try {
      return await liveSpeechStart(locale || "en-US");
    } catch (error) {
      emitWeb({
        type: "error",
        message: error instanceof Error ? error.message : "Voice input could not start.",
      });
      return false;
    }
  }

  const Ctor = webRecognitionCtor();
  if (!Ctor) {
    emitWeb({ type: "error", message: "Voice input works in the Lantas desktop app on a Mac." });
    return false;
  }
  const previous = webRecognition;
  webRecognition = null;
  try {
    previous?.abort();
  } catch {
    /* ignore */
  }

  const recognition = new Ctor();
  webRecognition = recognition;
  recognition.lang = locale || "en-US";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onstart = () => emitWeb({ type: "ready" });
  recognition.onresult = (event) => {
    let interim = "";
    let final = "";
    const results = event.results;
    if (results) {
      for (let index = event.resultIndex ?? 0; index < results.length; index += 1) {
        const result = results[index];
        const text = result?.[0]?.transcript ?? "";
        if (!text) continue;
        if (result?.isFinal) final += text;
        else interim += text;
      }
    }
    if (interim.trim()) emitWeb({ type: "partial", text: interim.trim() });
    if (final.trim()) {
      emitWeb({ type: "stopping" });
      emitWeb({ type: "final", text: final.trim() });
    }
  };
  recognition.onerror = (event) => {
    if (webRecognition === recognition) webRecognition = null;
    const code = String(event?.error ?? "");
    if (code === "aborted") {
      emitWeb({ type: "canceled" });
      return;
    }
    emitWeb({ type: "error", message: webErrorMessage(code) });
  };
  recognition.onend = () => {
    if (webRecognition === recognition) webRecognition = null;
  };
  try {
    emitWeb({ type: "starting" });
    recognition.start();
    return true;
  } catch (error) {
    if (webRecognition === recognition) webRecognition = null;
    emitWeb({
      type: "error",
      message: error instanceof Error ? error.message : "Voice input could not start.",
    });
    return false;
  }
}

/** Ends the utterance and waits for the recognizer's final words. */
export async function stopListening(): Promise<void> {
  if (inTauri()) {
    try {
      await liveSpeechStop();
    } catch {
      /* nothing is listening */
    }
    return;
  }
  try {
    webRecognition?.stop();
  } catch {
    /* nothing is listening */
  }
}

/** Drops the utterance and its audio without waiting for a result. */
export async function cancelListening(): Promise<void> {
  if (inTauri()) {
    try {
      await liveSpeechCancel();
    } catch {
      /* nothing is listening */
    }
    return;
  }
  const recognition = webRecognition;
  webRecognition = null;
  if (recognition) {
    try {
      recognition.abort();
    } catch {
      emitWeb({ type: "canceled" });
    }
  } else {
    emitWeb({ type: "canceled" });
  }
}

/**
 * Speaks a reply. The Markdown is cleaned first so the voice reads words, not
 * asterisks and code. Returns false when nothing could be spoken.
 */
function cancelSystemSpeech(): void {
  if (inTauri()) {
    try {
      void liveSpeechStopSpeaking().catch(() => undefined);
    } catch {
      /* nothing is speaking */
    }
    return;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}

async function speakWithSystem(clean: string, options: SpeakOptions): Promise<boolean> {
  const voice = options.voice?.trim() || undefined;
  const rate = clampRate(options.rate);
  const pitch = clampPitch(options.pitch);

  if (inTauri()) {
    try {
      return await liveSpeechSay(clean, {
        ...(voice ? { voice } : {}),
        rate,
        pitch,
      });
    } catch {
      return false;
    }
  }

  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    if (voice) {
      const match = window.speechSynthesis
        .getVoices()
        .find((entry) => entry.voiceURI === voice || entry.name === voice);
      if (match) {
        utterance.voice = match;
        utterance.lang = match.lang;
      }
    }
    utterance.rate = rate;
    utterance.pitch = pitch;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

/**
 * Speaks a reply. The Markdown is cleaned first so the voice reads words, not
 * asterisks and code. Kokoro is used when selected; if the model cannot load
 * or the audio cannot play, the system voice takes over. Returns false only
 * when nothing could be spoken.
 */
export async function speak(text: string, options: SpeakOptions = {}): Promise<boolean> {
  const clean = speechTextFromMarkdown(text);
  if (!clean) return false;
  const engine: VoiceEngine =
    options.engine ?? (options.voice && !isKokoroVoice(options.voice) ? "system" : "kokoro");

  if (engine === "kokoro") {
    const chosen = options.kokoroVoice?.trim();
    const voice =
      chosen && isKokoroVoice(chosen)
        ? chosen
        : isKokoroVoice(options.voice)
          ? (options.voice as string)
          : DEFAULT_KOKORO_VOICE;
    cancelSystemSpeech();
    const result = await speakWithKokoro(clean, {
      voice,
      speed: clampRate(options.rate),
    });
    if (result === "ok" || result === "interrupted") return true;
    // Fall through to the system voice when Kokoro failed.
  }

  if (engine === "custom") {
    if (options.customVoice) {
      cancelSystemSpeech();
      const result = await speakWithCustomVoice(clean, {
        voice: options.customVoice,
        rate: clampRate(options.rate),
      });
      if (result === "ok" || result === "interrupted") return true;
    }
    // Fall through to the system voice when the custom server failed.
  }
  return speakWithSystem(clean, options);
}

/** Speaks using the engine chosen in Settings → Voice. */
export async function speakFromSettings(
  text: string,
  voice: Pick<
    VoiceSettings,
    "engine" | "voiceId" | "kokoroVoice" | "rate" | "pitch" | "customVoiceId" | "customVoices"
  >,
): Promise<boolean> {
  const customVoice =
    voice.customVoices.find((item) => item.id === voice.customVoiceId) ?? voice.customVoices[0];
  return speak(text, {
    engine: voice.engine,
    voice: voice.voiceId,
    kokoroVoice: voice.kokoroVoice,
    rate: voice.rate,
    pitch: voice.pitch,
    ...(customVoice ? { customVoice } : {}),
  });
}

/** Stops a spoken reply in progress. */
export async function stopSpeaking(): Promise<void> {
  stopCustomVoice();
  stopKokoroPlayback();
  if (inTauri()) {
    try {
      await liveSpeechStopSpeaking();
    } catch {
      /* nothing is speaking */
    }
    return;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}

/** True when dictation or speech is available in this runtime. */
export function isVoiceSupported(): boolean {
  if (inTauri()) return true;
  if (typeof window === "undefined") return false;
  return "speechSynthesis" in window || webRecognitionCtor() !== null;
}

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]/gu;

/**
 * Turns a Markdown reply into plain words for the voice: no code, no links,
 * no markup and no symbols that would be read aloud. Returns an empty string
 * when nothing speakable is left (for example, a reply that is only code).
 */
export function speechTextFromMarkdown(markdown: string): string {
  if (typeof markdown !== "string" || !markdown.trim()) return "";
  let text = markdown.replace(/\r\n?/g, "\n");

  // Fenced code is not readable aloud.
  text = text.replace(/```[\s\S]*?```/g, " ").replace(/```[\s\S]*$/g, " ");

  // Tables: drop the separator row and read each row as a short clause.
  text = text
    .split("\n")
    .filter((line) => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line))
    .map((line) => {
      if (!line.includes("|")) return line;
      const cells = line
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean);
      return cells.length >= 2 ? `${cells.join(", ")}.` : line.replace(/\|/g, " ");
    })
    .join("\n");

  // Links keep their words; images and bare URLs are not worth reading.
  text = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/https?:\/\/[^\s)]+/g, " ")
    .replace(/www\.[^\s)]+/g, " ");

  // Inline markup and HTML.
  text = text
    .replace(/<[^>]+>/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|[\s([{])[*_]([^*_\n]+)[*_](?=[\s.,!?;:)\]}—–-]|$)/g, "$1$2")
    .replace(/[*_~`#]+/g, " ");

  const parts: string[] = [];
  for (const rawLine of text.split("\n")) {
    let line = rawLine
      .replace(/^\s{0,3}#{1,6}\s*/, "")
      .replace(/^\s{0,3}>\s?/, "")
      .replace(/^\s*[-*+•]\s+/, "")
      .replace(/^\s*\[[ xX]\]\s+/, "")
      .replace(/^\s*\d{1,3}[.)]\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    if (/^([-*_=]\s*){3,}$/.test(line)) continue;
    line = line.replace(EMOJI, " ").replace(/\s+/g, " ").trim();
    if (!line) continue;
    parts.push(line);
  }

  let out = "";
  for (const part of parts) {
    if (!out) out = part;
    else if (/[.!?:;,…]$/.test(out)) out += ` ${part}`;
    else out += `. ${part}`;
  }
  out = out
    .replace(/\.{2,}/g, ".")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\(\s*\)/g, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (out && !/[.!?:;,…]$/.test(out)) out += ".";
  return out;
}
