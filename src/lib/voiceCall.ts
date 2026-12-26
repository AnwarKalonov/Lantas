import { inTauri } from "./native";
import type { VoiceSettings } from "./types";
import {
  cancelListening,
  onVoiceEvent,
  speakFromSettings,
  startListening,
  stopListening,
  stopSpeaking,
} from "./voice";

/**
 * A spoken conversation with Lantas, not dictation.
 *
 * The microphone opens, the user talks, a pause sends the words by itself,
 * the reply is spoken out loud, then the microphone opens again for the next
 * turn. The state lives here, outside React, so the loop keeps running when
 * the Home composer is replaced by the thread composer after the first
 * message.
 */

export type VoiceCallPhase = "off" | "listening" | "thinking" | "speaking";

export interface VoiceCallState {
  active: boolean;
  phase: VoiceCallPhase;
  /** 0..1 microphone level while listening. */
  rms: number;
  /** The newest words heard, or the last thing the user said. */
  heard: string;
  /** Set when the call stopped because of an error. */
  error: string;
}

let state: VoiceCallState = { active: false, phase: "off", rms: 0, heard: "", error: "" };
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      /* one broken listener must not stop the call */
    }
  }
}

function patch(next: Partial<VoiceCallState>): void {
  state = { ...state, ...next };
  emit();
}

export function subscribeVoiceCall(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getVoiceCall(): VoiceCallState {
  return state;
}

type Timer = ReturnType<typeof setTimeout>;

let locale = "en-US";
let listening = false;
let attached = false;
let sender: ((text: string) => void) | null = null;
let silenceTimer: Timer | null = null;
let speakTimer: Timer | null = null;
let restartTimer: Timer | null = null;
let heardText = "";

function clearTimer(timer: Timer | null): null {
  if (timer) clearTimeout(timer);
  return null;
}

function clearTimers(): void {
  silenceTimer = clearTimer(silenceTimer);
  speakTimer = clearTimer(speakTimer);
  restartTimer = clearTimer(restartTimer);
}

function scheduleListen(delay: number): void {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    beginListening();
  }, delay);
}

function beginListening(): void {
  if (!state.active || state.phase !== "listening" || listening) return;
  listening = true;
  heardText = "";
  patch({ heard: "", rms: 0 });
  void startListening(locale)
    .then((ok) => {
      if (ok) return;
      listening = false;
      // A real error already moved the call to off; anything else retries.
      if (state.active && state.phase === "listening") scheduleListen(700);
    })
    .catch(() => {
      listening = false;
    });
}

function armSilence(ms: number): void {
  if (silenceTimer) clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => {
    silenceTimer = null;
    if (state.active && state.phase === "listening" && heardText.trim()) {
      // The user stopped talking: end the utterance so the recognizer
      // returns its final words and the turn goes out by itself.
      void stopListening();
    }
  }, ms);
}

function fail(message: string): void {
  clearTimers();
  listening = false;
  heardText = "";
  void cancelListening();
  void stopSpeaking();
  patch({ active: false, phase: "off", rms: 0, heard: "", error: message });
}

function attach(): void {
  if (attached) return;
  attached = true;
  onVoiceEvent((event) => {
    switch (event.type) {
      case "ready":
        listening = true;
        break;
      case "level": {
        if (!state.active) break;
        const level = typeof event.rms === "number" && Number.isFinite(event.rms) ? event.rms : 0;
        patch({ rms: Math.min(1, Math.max(0, level)) });
        if (state.phase === "listening" && heardText.trim()) {
          if (level > 0.035) {
            silenceTimer = clearTimer(silenceTimer);
          } else if (!silenceTimer) {
            armSilence(1100);
          }
        }
        break;
      }
      case "partial": {
        if (!state.active || state.phase !== "listening") break;
        heardText = (event.text ?? "").trim();
        patch({ heard: heardText });
        if (heardText) armSilence(1400);
        break;
      }
      case "final": {
        listening = false;
        silenceTimer = clearTimer(silenceTimer);
        if (!state.active || state.phase !== "listening") break;
        const words = (event.text ?? "").trim() || heardText.trim();
        if (!words) {
          patch({ heard: "", rms: 0 });
          scheduleListen(250);
          break;
        }
        heardText = words;
        patch({ phase: "thinking", heard: words, rms: 0 });
        const deliver = sender;
        if (deliver) deliver(words);
        else {
          patch({ phase: "listening" });
          scheduleListen(200);
        }
        break;
      }
      case "canceled": {
        listening = false;
        if (state.active && state.phase === "listening") scheduleListen(200);
        break;
      }
      case "speak_end": {
        speechFinished();
        break;
      }
      case "error": {
        listening = false;
        // The mic is closed while the model thinks and while the reply is
        // spoken, so a late recognition error from the previous turn must not
        // end the call.
        if (state.phase !== "listening") break;
        const message = event.message || "Voice input did not work. Try again.";
        if (/no speech/i.test(message) && state.active && state.phase === "listening") {
          scheduleListen(300);
          break;
        }
        fail(message);
        break;
      }
      default:
        break;
    }
  });
}

/** Starts a voice conversation. The mic opens right away. */
export function startVoiceCall(language?: string): void {
  attach();
  clearTimers();
  listening = false;
  heardText = "";
  locale = (language || "en-US").trim() || "en-US";
  void stopSpeaking();
  patch({ active: true, phase: "listening", rms: 0, heard: "", error: "" });
  beginListening();
}

/** Ends the voice conversation, including the mic and any spoken reply. */
export function stopVoiceCall(): void {
  clearTimers();
  listening = false;
  heardText = "";
  void cancelListening();
  void stopSpeaking();
  if (state.active || state.phase !== "off" || state.error || state.heard) {
    patch({ active: false, phase: "off", rms: 0, heard: "", error: "" });
  }
}

/** The composer registers how a finished utterance reaches the chat. */
export function registerVoiceSender(send: (text: string) => void): void {
  sender = send;
}

export function dismissVoiceCallError(): void {
  if (state.error) patch({ error: "" });
}

function clearSpeakTimer(): void {
  speakTimer = clearTimer(speakTimer);
}

/**
 * Moves the call to "speaking" and starts a fallback timer. The timer is
 * based on the reply length, so the mic always opens again even on a surface
 * whose voice sends no speak_end event.
 */
export function markSpeaking(text: string, rate = 1): void {
  if (!state.active) return;
  clearSpeakTimer();
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const speed = Math.max(0.5, Math.min(1.7, Number.isFinite(rate) && rate > 0 ? rate : 1));
  const ms = Math.min(120_000, Math.max(3200, Math.round((Math.max(1, words) / (2.14 * speed)) * 1000) + 3000));
  patch({ phase: "speaking", rms: 0 });
  speakTimer = setTimeout(() => {
    speakTimer = null;
    speechFinished();
  }, ms);
}

/** The spoken reply ended: open the mic for the next turn. */
export function speechFinished(): void {
  if (!state.active || state.phase !== "speaking") return;
  clearSpeakTimer();
  patch({ phase: "listening", heard: "", rms: 0 });
  beginListening();
}

/** The turn produced no speech (an error or an empty reply): listen again. */
export function backToListening(): void {
  if (!state.active) return;
  clearSpeakTimer();
  patch({ phase: "listening", rms: 0, heard: "" });
  beginListening();
}

/** Speaks a reply in the current call, then returns to listening. */
export async function speakVoiceReply(text: string, voice: VoiceSettings): Promise<void> {
  if (!state.active) return;
  const clean = text.trim();
  if (!clean) {
    backToListening();
    return;
  }
  markSpeaking(clean, voice.rate);
  let ok = false;
  try {
    ok = await speakFromSettings(clean, voice);
  } catch {
    ok = false;
  }
  if (!ok) {
    speechFinished();
    return;
  }
  // Kokoro and custom voices resolve when playback ends. The macOS system
  // voice resolves at once and sends speak_end; the timer is the fallback.
  const engine = voice.engine ?? "system";
  if (inTauri() && engine !== "system") speechFinished();
}
