/**
 * Microphone dictation for Lantas Live.
 *
 * The event protocol (starting, ready, partial, final, level, stopping,
 * canceled, error) and the browser fallback follow OpenSkydive's Voice.swift,
 * SpeechSource.swift and SpeechSession.swift (MIT, Copyright (c) 2026 Nafis
 * Faysal). See THIRD_PARTY_NOTICES.md.
 */

import { inTauri, isMacDesktop, liveSpeechCancel, liveSpeechStart, liveSpeechStop } from "../native";

export type VoiceEventType =
  | "starting"
  | "ready"
  | "partial"
  | "final"
  | "level"
  | "stopping"
  | "canceled"
  | "error";

export interface VoiceEvent {
  type: VoiceEventType;
  text?: string;
  rms?: number;
  message?: string;
}

export type VoiceListener = (event: VoiceEvent) => void;

/** True when the native macOS dictation bridge can be used. */
export function nativeVoiceAvailable(): boolean {
  return inTauri() && isMacDesktop();
}

/** The dictation locale, e.g. "en-US". Stored per install in localStorage. */
export function liveLocale(): string {
  try {
    const saved = localStorage.getItem("lantas.live.locale");
    if (saved && saved.trim()) return saved.trim();
  } catch {
    /* private mode */
  }
  if (typeof navigator !== "undefined" && navigator.language) return navigator.language;
  return "en-US";
}

export function setLiveLocale(locale: string): void {
  try {
    localStorage.setItem("lantas.live.locale", locale.trim());
  } catch {
    /* private mode */
  }
}

/** Minimal shape of the WebKit speech recognizer used outside macOS. */
interface WebSpeechResultList {
  length: number;
  item(index: number): { transcript?: string } | null;
  [index: number]: { transcript?: string } | undefined;
}

interface WebSpeechEvent {
  resultIndex: number;
  results: WebSpeechResultList;
}

interface WebSpeechErrorEvent {
  error?: string;
  message?: string;
}

interface WebSpeechRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: WebSpeechEvent) => void) | null;
  onerror: ((event: WebSpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type WebSpeechConstructor = new () => WebSpeechRecognizer;

function webSpeechConstructor(): WebSpeechConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: WebSpeechConstructor;
    webkitSpeechRecognition?: WebSpeechConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/** True when this browser offers its own recognizer. */
export function browserVoiceAvailable(): boolean {
  return webSpeechConstructor() !== null;
}

/**
 * One dictation turn. `start()` begins listening; `stop()` asks the recognizer
 * for its final words; `cancel()` drops the turn without a result. Every event
 * goes to the listener once; the turn ends itself after final, error or cancel.
 */
export class LiveVoice {
  private active = false;
  private native = false;
  private unlisten: (() => void) | null = null;
  private recognizer: WebSpeechRecognizer | null = null;
  private latest = "";
  private finalSent = false;

  constructor(private readonly listener: VoiceListener) {}

  get listening(): boolean {
    return this.active;
  }

  async start(): Promise<void> {
    if (this.active) this.cancel();
    this.active = true;
    this.latest = "";
    this.finalSent = false;

    if (nativeVoiceAvailable()) {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        this.unlisten = await listen<string>("lantas:live-speech", (event) => {
          let parsed: VoiceEvent | null = null;
          try {
            const raw = JSON.parse(String(event.payload ?? "")) as Record<string, unknown>;
            const type = String(raw.type ?? "") as VoiceEventType;
            if (!type) return;
            parsed = { type };
            if (typeof raw.text === "string") parsed.text = raw.text;
            if (typeof raw.message === "string") parsed.message = raw.message;
            if (typeof raw.rms === "number") parsed.rms = raw.rms;
          } catch {
            return;
          }
          this.handle(parsed);
        });
        const started = await liveSpeechStart(liveLocale());
        if (!started) {
          this.fail("Voice input needs the Lantas desktop app on macOS.");
          return;
        }
        this.native = true;
        this.listener({ type: "starting" });
      } catch (error) {
        this.fail(error instanceof Error ? error.message : "Voice input could not start.");
      }
      return;
    }

    const Constructor = webSpeechConstructor();
    if (!Constructor) {
      this.fail("Voice input is not available here. Type your request instead.");
      return;
    }
    try {
      const recognizer = new Constructor();
      recognizer.lang = liveLocale();
      recognizer.continuous = true;
      recognizer.interimResults = true;
      recognizer.onresult = (event) => {
        if (!this.active) return;
        let text = "";
        for (let index = 0; index < event.results.length; index += 1) {
          const result = event.results[index];
          const alternative = result && (result as unknown as { 0?: { transcript?: string } })[0];
          text += alternative?.transcript ?? "";
        }
        this.latest = text.trim();
        this.listener({ type: "partial", text: this.latest });
      };
      recognizer.onerror = (event) => {
        if (!this.active) return;
        const code = event.error ?? "";
        if (code === "no-speech") {
          this.finishWithFinal();
          return;
        }
        if (code === "aborted") {
          this.finishWithFinal();
          return;
        }
        const messages: Record<string, string> = {
          "not-allowed": "Microphone access is off. Allow it in System Settings to use voice.",
          "service-not-allowed": "Speech recognition is not allowed here.",
          network: "Speech recognition needs a network connection here.",
          "audio-capture": "No microphone was found.",
        };
        this.fail(messages[code] ?? event.message ?? "Speech recognition failed.");
      };
      recognizer.onend = () => {
        if (!this.active) return;
        // The browser recognizer ends on its own after a pause; send what it
        // heard so a short utterance is never lost.
        this.finishWithFinal();
      };
      this.recognizer = recognizer;
      recognizer.start();
      this.listener({ type: "starting" });
      this.listener({ type: "ready" });
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "Voice input could not start.");
    }
  }

  /** Ends the utterance and waits for the recognizer's final words. */
  stop(): void {
    if (!this.active) return;
    this.listener({ type: "stopping" });
    if (this.native) {
      void liveSpeechStop().catch(() => {});
    } else if (this.recognizer) {
      try {
        this.recognizer.stop();
      } catch {
        this.finishWithFinal();
      }
    } else {
      this.finishWithFinal();
    }
  }

  /** Drops the turn without waiting for a result. */
  cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.teardown();
    if (this.native) void liveSpeechCancel().catch(() => {});
    else if (this.recognizer) {
      try {
        this.recognizer.abort();
      } catch {
        /* already ended */
      }
    }
    this.recognizer = null;
  }

  private handle(event: VoiceEvent): void {
    if (!this.active) return;
    if (event.type === "partial" && typeof event.text === "string") {
      this.latest = event.text;
    }
    this.listener(event);
    if (event.type === "final") {
      const text = (event.text && event.text.trim()) || this.latest.trim();
      this.finish(text);
    } else if (event.type === "error" || event.type === "canceled") {
      this.finish(undefined);
    }
  }

  private finishWithFinal(): void {
    if (!this.active || this.finalSent) return;
    this.finalSent = true;
    this.finish(this.latest.trim());
  }

  private fail(message: string): void {
    if (!this.active) return;
    this.listener({ type: "error", message });
    this.finish(undefined);
  }

  private finish(text: string | undefined): void {
    if (!this.active) return;
    this.active = false;
    this.teardown();
    if (text !== undefined) this.listener({ type: "final", text });
  }

  private teardown(): void {
    const unlisten = this.unlisten;
    this.unlisten = null;
    if (unlisten) {
      try {
        unlisten();
      } catch {
        /* already gone */
      }
    }
    if (this.recognizer) {
      this.recognizer.onresult = null;
      this.recognizer.onerror = null;
      this.recognizer.onend = null;
    }
  }
}
