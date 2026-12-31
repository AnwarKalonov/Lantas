/**
 * The notch's own sounds, made with WebAudio.
 *
 * Coucou ships a folder of recorded effects. Lantas ships no audio files, so
 * each event is two or three short sine or triangle notes with an exponential
 * fade: the same vocabulary (peek, open, close, approve, deny, tick, send,
 * error, pop, dizzy, gulp) without adding an asset to the bundle.
 */

export type NotchSoundName =
  | "peek"
  | "open"
  | "close"
  | "approve"
  | "deny"
  | "tick"
  | "send"
  | "error"
  | "pop"
  | "dizzy"
  | "gulp";

interface Tone {
  /** Frequency in Hz, then length in milliseconds. */
  notes: [number, number][];
  type: OscillatorType;
  gain: number;
}

const TONES: Record<NotchSoundName, Tone> = {
  peek: { notes: [[880, 55], [1180, 70]], type: "sine", gain: 0.1 },
  open: { notes: [[520, 60], [780, 60], [1040, 90]], type: "sine", gain: 0.12 },
  close: { notes: [[900, 55], [620, 70]], type: "sine", gain: 0.09 },
  approve: { notes: [[660, 70], [880, 70], [1320, 130]], type: "sine", gain: 0.13 },
  deny: { notes: [[420, 90], [260, 140]], type: "triangle", gain: 0.11 },
  tick: { notes: [[1500, 24]], type: "square", gain: 0.05 },
  send: { notes: [[740, 55], [1100, 90]], type: "sine", gain: 0.1 },
  error: { notes: [[300, 110], [220, 90], [180, 150]], type: "triangle", gain: 0.12 },
  pop: { notes: [[300, 40], [760, 60]], type: "sine", gain: 0.11 },
  dizzy: { notes: [[700, 70], [520, 70], [380, 70], [520, 90]], type: "triangle", gain: 0.08 },
  gulp: { notes: [[520, 60], [240, 120], [150, 90]], type: "triangle", gain: 0.13 },
};

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!context) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      context = new Ctor();
    } catch {
      return null;
    }
  }
  if (context.state === "suspended") void context.resume();
  return context;
}

/** Plays one of the notch's short answers. Silent when muted or at zero. */
export function playNotchSound(name: NotchSoundName, volume = 0.5, muted = false): void {
  if (muted || volume <= 0) return;
  // A browser blocks sound before the first click. Stay quiet instead of
  // leaving a suspended AudioContext and a console warning behind. WebKit in
  // the app has no userActivation, so the greeting there keeps its sound.
  const activation = (
    navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }
  ).userActivation;
  if (activation && !activation.hasBeenActive) return;
  const ctx = audio();
  if (!ctx) return;
  const tone = TONES[name];
  const level = Math.min(1, Math.max(0, volume)) * tone.gain;
  let at = ctx.currentTime + 0.01;
  for (const [frequency, length] of tone.notes) {
    const seconds = length / 1000;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = tone.type;
    osc.frequency.setValueAtTime(frequency, at);
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(level, at + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(amp).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + seconds + 0.02);
    at += seconds * 0.8;
  }
}
