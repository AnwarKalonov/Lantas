/**
 * Speech intent, endpointing and the microphone utterance boundary for Live.
 *
 * Adapted from OpenSkydive (MIT, Copyright (c) 2026 Nafis Faysal),
 * Sources/OpenSkydive/SpeechIntent.swift and SpeechBoundary.swift, and from
 * Opensky (MIT, Copyright (c) 2026 Saad Kamal and Opensky contributors),
 * app/commands.js (spoken) and app/languages.js (normalize).
 * See THIRD_PARTY_NOTICES.md.
 */

import { wordKey } from "./labels";

/** The wake word for continuous listening. */
export const WAKE_WORD = "Lantas";

/** Phrases that always stop a running task. Compared with wordKey. */
export const STOP_PHRASES: string[] = [
  "stop",
  "stop now",
  "cancel",
  "stop lantas",
  "stop open skydive",
  "please stop",
  "stop openskydive",
];

const STOP_KEYS = new Set(STOP_PHRASES.map((phrase) => wordKey(phrase)));

export function isStopPhrase(text: string): boolean {
  return STOP_KEYS.has(wordKey(text));
}

function isSeparator(character: string): boolean {
  return /\s/u.test(character) || ",.:!?，。！？、".includes(character);
}

/**
 * Strips the wake word when it opens the utterance as a whole word. Returns
 * the request that follows (which may be empty for a bare "Lantas"), or null
 * when the text is not addressed to the agent. Quoted text and capitalization
 * after the name are preserved.
 */
export function afterAddress(raw: string, wakeWord: string = WAKE_WORD): string | null {
  const text = String(raw ?? "").trim();
  const name = String(wakeWord ?? "").trim();
  if (!name) return null;
  if (text.slice(0, name.length).toLowerCase() !== name.toLowerCase()) return null;
  const suffix = text.slice(name.length);
  if (suffix.length > 0 && !isSeparator(suffix[0])) return null;
  return suffix.replace(/^[\s,.:!?，。！？、]+/u, "");
}

export interface SpeechClassifyOptions {
  /** Push-to-talk: every non-empty utterance is a request. */
  holding?: boolean;
  /** Continuous listening: only utterances that address the agent count. */
  requireWake?: boolean;
  /** The conversation has earlier turns, so follow-ups like "again" count. */
  hasHistory?: boolean;
  wakeWord?: string;
  locale?: string;
}

export type SpeechDecision =
  | { kind: "ignore" }
  | { kind: "stop" }
  | { kind: "request"; text: string };

const VERBS = new Set<string>([
  "add", "align", "apply", "archive", "arrange", "change", "check", "choose", "circle", "clear", "click",
  "close", "compare", "continue", "copy", "create", "cut", "delete", "describe", "disable", "download", "draft",
  "drag",
  "draw", "edit", "enable", "explain", "export", "fill", "filter", "find", "fix", "focus", "format", "get",
  "give", "go", "help", "highlight", "insert", "launch", "list", "look", "make", "mark", "move", "navigate",
  "note", "open", "outline", "paste", "pause", "play", "point", "press", "put", "read", "redo", "refresh",
  "remove",
  "rename",
  "replace", "resize", "review", "run", "save", "scroll", "search", "select", "send", "set", "show", "sort",
  "star", "summarize", "switch", "take", "tell", "toggle", "translate", "turn", "type", "underline", "use",
  "undo", "wait", "write", "zoom",
]);

const HISTORY_FOLLOW_UPS = new Set<string>([
  "again",
  "bigger",
  "smaller",
  "the other one",
  "the first one",
  "the second one",
  "the last one",
  "the one on the left",
  "the one on the right",
]);

const ONE_WORD_COMMANDS = new Set<string>([
  "clear",
  "wait",
  "undo",
  "redo",
  "continue",
  "refresh",
]);

/**
 * Only the start of the phrase is inspected, so "she said click Star" is not
 * treated as a command and a negation is never removed.
 */
function looksLikeRequest(request: string, hasHistory: boolean): boolean {
  const firstCharacter = request.trim().charAt(0);
  if (!firstCharacter || !/\p{L}/u.test(firstCharacter)) return false;
  const key = wordKey(request);
  if (!key) return false;
  if (hasHistory && HISTORY_FOLLOW_UPS.has(key)) return true;

  let words = key.split(" ");
  const startsWith = (sequence: string[]) =>
    words.length >= sequence.length && sequence.every((word, index) => words[index] === word);

  if (words[0] === "and") words = words.slice(1);
  if (words[0] && ["ok", "okay", "yes", "yeah"].includes(words[0])) words = words.slice(1);
  if (words[0] && ["then", "now", "instead", "actually"].includes(words[0])) words = words.slice(1);
  if (words[0] && ["can", "could", "would", "will"].includes(words[0]) && words[1] === "you") {
    words = words.slice(2);
  } else if (startsWith(["i", "want", "you", "to"]) || startsWith(["i", "need", "you", "to"])) {
    words = words.slice(4);
  }
  if (words[0] === "please") words = words.slice(1);
  const first = words[0];
  if (!first) return false;
  if (words.length === 1) return ONE_WORD_COMMANDS.has(first);
  const second = words[1];
  if (["double", "right"].includes(first)) return second === "click" && words.length >= 3;
  if (["what", "where", "which", "how", "why"].includes(first)) {
    return (
      words.length >= 3 &&
      ["is", "s", "are", "do", "does", "can", "should", "would", "button", "menu", "tab"].includes(second)
    );
  }
  return VERBS.has(first);
}

/**
 * A local text heuristic for continuous listening, ported from OpenSkydive's
 * SpeechIntent.classify. It cannot identify the speaker, so any request it
 * accepts still goes through the normal review policy before input is sent.
 */
export function classifySpeech(raw: string, options: SpeechClassifyOptions = {}): SpeechDecision {
  const {
    holding = false,
    requireWake = false,
    hasHistory = false,
    wakeWord = WAKE_WORD,
    locale = "en-US",
  } = options;
  const text = String(raw ?? "").trim();
  if (!text) return { kind: "ignore" };
  if (isStopPhrase(text)) return { kind: "stop" };
  if (holding) return { kind: "request", text };

  const english = String(locale ?? "").toLowerCase().split(/[-_]/)[0] === "en";
  if (!english && !requireWake) return { kind: "request", text };

  const addressed = afterAddress(text, wakeWord);
  if (addressed === null && requireWake) return { kind: "ignore" };
  const request = addressed ?? text;
  if (!request) return { kind: "ignore" };
  if (addressed !== null && isStopPhrase(request)) return { kind: "stop" };
  if (english && !looksLikeRequest(request, hasHistory)) return { kind: "ignore" };
  return { kind: "request", text: request };
}

/**
 * Opensky's spoken(): trims filler around a dictation and removes the wake
 * phrase so local commands can be read from what is left.
 */
export function normalizeSpoken(input: string): string {
  return String(input ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey lantas,? |lantas,? )/, "")
    .replace(/^(?:can you |could you )/, "")
    .replace(/^please,? /, "")
    .replace(/,? please$/, "");
}

/**
 * How long silence must last after the last word before a dictation is sent.
 * Null means "wait, the sentence is probably incomplete". `parsed` is the
 * result of parsing the text as a quick command: count of commands and whether
 * any of them types or notes literal text.
 */
export function speechDelay(
  raw: string,
  parsed?: { count: number; hasText: boolean } | null,
): number | null {
  const source = String(raw ?? "").trim();
  const addressed = afterAddress(source);
  const text = addressed ?? source;
  if (!text && source) return 0.65;
  const words = wordKey(text).split(" ").filter(Boolean);
  const last = words[words.length - 1];
  if (!last) return null;
  const quoted = (text.match(/["“”]/g) ?? []).length;
  if (quoted % 2 !== 0) return null;
  if (["then", "and", "to", "from", "the", "with", "into", "or"].includes(last)) return null;
  if (words.length === 1 && ["click", "type", "open", "circle", "drag", "press", "scroll"].includes(last)) {
    return null;
  }
  if (!parsed) return 0.65;
  if (parsed.hasText) return 0.95;
  return parsed.count === 1 ? 0.32 : 0.48;
}

export type SpeechEdge = "began" | "ended";

/**
 * Port of OpenSkydive's SpeechBoundary. It reads the microphone level in
 * short windows and reports when speech starts and ends, using hysteresis
 * above an adapting room-noise floor. A single loud click cannot open a turn,
 * and quiet syllables keep an open utterance alive.
 */
export class SpeechBoundary {
  private noise = 0.001;
  private above = 0;
  private active = false;
  private startedAt: number | null = null;
  private lastActivity: number | null = null;
  private silent = 0;

  get voiced(): boolean {
    return this.active;
  }

  get onset(): number | null {
    return this.startedAt;
  }

  get lastVoice(): number | null {
    return this.lastActivity;
  }

  get quiet(): number {
    return this.silent;
  }

  observe(rms: number, seconds: number, end: number): SpeechEdge | null {
    if (
      !Number.isFinite(rms) ||
      !Number.isFinite(seconds) ||
      !Number.isFinite(end) ||
      seconds <= 0
    ) {
      return null;
    }
    // Require roughly 12 dB above the room floor to start; hysteresis helps
    // quiet syllables keep an active utterance open.
    const threshold = this.active
      ? Math.max(0.0025, this.noise * 2)
      : Math.max(0.006, this.noise * 4);
    if (rms >= threshold) {
      this.above += seconds;
      this.silent = 0;
      this.lastActivity = end;
      if (!this.active && this.above >= 0.039) {
        this.active = true;
        this.startedAt = end - this.above;
        return "began";
      }
    } else {
      if (!this.active) this.noise += (Math.min(rms, 0.008) - this.noise) * 0.04;
      this.above = 0;
      this.silent += seconds;
      if (this.active && this.silent >= 0.119) {
        this.active = false;
        return "ended";
      }
    }
    return null;
  }

  /**
   * Reads a whole block of mono float samples in 10 ms windows, so a large
   * audio tap buffer is inspected at the same scale as small ones. Timestamps
   * are the end time of the block minus the audio still after each window.
   */
  inspect(
    samples: Float32Array,
    sampleRate: number,
    end: number,
  ): { edges: SpeechEdge[]; peak: number } {
    const edges: SpeechEdge[] = [];
    let peak = 0;
    if (
      !samples ||
      samples.length === 0 ||
      !Number.isFinite(sampleRate) ||
      sampleRate <= 0 ||
      !Number.isFinite(end)
    ) {
      return { edges, peak };
    }
    const count = samples.length;
    const step = Math.max(1, Math.floor(sampleRate / 100));
    for (let start = 0; start < count; start += step) {
      const size = Math.min(count - start, step);
      let sum = 0;
      for (let index = 0; index < size; index += 1) {
        const value = samples[start + index];
        sum += value * value;
      }
      const rms = Math.sqrt(sum / Math.max(1, size));
      if (Number.isFinite(rms)) peak = Math.max(peak, rms);
      const timestamp = end - (count - start - size) / sampleRate;
      const edge = this.observe(rms, size / sampleRate, timestamp);
      if (edge) edges.push(edge);
    }
    return { edges, peak };
  }

  /** True once speech has begun, gone quiet for `delay`, and the text is stable. */
  ready(delay: number | null, stableFor: number, holding: boolean): boolean {
    if (delay === null || holding || this.active || this.lastActivity === null) return false;
    return this.silent >= delay && stableFor >= 0.1;
  }

  /** Fresh boundary for a new listening turn. */
  reset(): void {
    this.noise = 0.001;
    this.above = 0;
    this.active = false;
    this.startedAt = null;
    this.lastActivity = null;
    this.silent = 0;
  }
}
