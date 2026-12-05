// BoopFace's expression roster, ported onto the Lantas avatars. Each state owns a
// distinct eye shape, mouth shape and body motion so no two read the same, and
// spins turn the whole body (the renderer rotates it in fake 3D) instead of just
// the eyes.
import { easeInOut, easeOut, lerp, pulse, seg } from "./pixel.js";

const TAU = Math.PI * 2;
const px = (v) => Math.round(v / 2) * 2; // keep motion on a 2px pixel rhythm

const expr = (name, label, group, blurb, dur, frame, loop = false) => ({
  name,
  label,
  group,
  blurb,
  dur,
  frame,
  loop,
});

export const EXPRESSIONS = [
  /* ------------------------------------------------------- idle & states */
  expr("idle", "Idle", "Idle & states", "Breathes, blinks, watches your cursor", 0, (t) => ({
    eyeL: "open",
    eyeR: "open",
    mouth: "neutral",
    ex: px(Math.sin(t / 2100) * 1.6),
    ey: px(Math.cos(t / 2900) * 1.2),
    sy: 1 + Math.sin(t / 1700) * 0.012,
  }), true),

  expr("bored", "Bored", "Idle & states", "Droopy eyes, sagging, slow glance", 0, (t) => ({
    eyeL: "droop",
    eyeR: "droop",
    mouth: "flat",
    ex: px(Math.sin(t / 1700) * 3),
    hy: 4,
    sy: 0.965,
    sx: 1.02,
    rot: Math.sin(t / 1700) * 1.2,
  }), true),

  expr("sleep", "Sleep", "Idle & states", "Asleep: lash lines, slow breathing", 0, (t) => ({
    eyeL: "closed",
    eyeR: "closed",
    mouth: "tiny",
    hy: 6,
    sy: 0.95 + Math.sin(t / 1600) * 0.02,
  }), true),

  expr("wake", "Wake", "Idle & states", "Snaps awake with a stretch", 1400, (t) => {
    const open = seg(t, 260, 240);
    const stretch = pulse(t, 0, 700);
    return {
      eyeL: open > 0.55 ? "open" : "closed",
      eyeR: open > 0.55 ? "open" : "closed",
      mouth: open > 0.55 ? "openO" : "tiny",
      hy: lerp(6, 0, easeOut(seg(t, 300, 600))) - 5 * stretch,
      sy: 0.96 + 0.1 * stretch,
      sx: 1.04 - 0.04 * stretch,
      rot: Math.sin(t / 50) * 1.4 * (1 - seg(t, 250, 600)),
    };
  }),

  /* ------------------------------------------------------------- waiting */
  expr("waiting-spin", "Waiting · spin", "Waiting", "The whole cloud turns on its axis", 0, (t) => ({
    eyeL: "open",
    eyeR: "open",
    mouth: "tiny",
    spin: (t / 2600) * TAU,
    sy: 1 + Math.sin(t / 640) * 0.015,
  }), true),

  expr("waiting-wrap", "Waiting · wrap", "Waiting", "Eyes wrap around the edge and back", 0, (t) => {
    const p = (t % 1900) / 1900;
    const wrap = Math.sin(p * Math.PI * 2);
    return {
      eyeL: "open",
      eyeR: "open",
      mouth: "tiny",
      ex: px(wrap * 7),
      sx: 1 + wrap * 0.02,
    };
  }, true),

  expr("waiting-wave", "Waiting · wave", "Waiting", "Eyes bob in turn while the puffs wiggle", 0, (t) => ({
    eyeL: "open",
    eyeR: "open",
    mouth: "tiny",
    ey: px(Math.sin(t / 380) * 2),
    eyR: px(Math.sin(t / 380 + Math.PI) * 2),
    sy: 1 + Math.sin(t / 380) * 0.02,
  }), true),

  expr("waiting-bloom", "Waiting · bloom", "Waiting", "Crossed ovals breathe like a flower", 0, (t) => ({
    eyeL: "cross",
    eyeR: "cross",
    mouth: "tiny",
    sx: 1 + Math.sin(t / 900) * 0.06,
    sy: 0.94 + Math.sin(t / 900) * 0.08,
    rot: Math.sin(t / 1800) * 2,
  }), true),

  expr("waiting-cross", "Waiting · cross", "Waiting", "Crossed ovals swap slim and full", 0, (t) => {
    const swap = Math.floor(t / 650) % 2 === 0;
    return {
      eyeL: swap ? "cross" : "x",
      eyeR: swap ? "x" : "cross",
      mouth: "pout",
      ex: swap ? 2 : -2,
      ey: swap ? -2 : 2,
      spin: swap ? 0 : Math.PI * 0.08,
    };
  }, true),

  expr("shape-wait", "Waiting · shape", "Waiting", "Eyes merge into one shape, circle to square", 0, (t) => {
    const round = Math.floor(t / 900) % 2 === 0;
    return {
      merge: round ? "circle" : "square",
      mouth: "tiny",
      sx: round ? 1 : 1.08,
      sy: round ? 1 : 0.94,
    };
  }, true),

  /* -------------------------------------------------------- conversation */
  expr("input", "Input", "Conversation", "Eyes become blinking text cursors", 0, (t) => {
    const on = t % 1000 < 560;
    return {
      eyeL: on ? "bar" : "closed",
      eyeR: on ? "bar" : "closed",
      mouth: "tiny",
    };
  }, true),

  expr("listening", "Listening", "Conversation", "One big eye swells, leaning in", 0, (t) => {
    const swell = 1 + Math.sin(t / 520) * 0.09;
    return {
      merge: "circle",
      mouth: "openO",
      sx: swell,
      sy: swell,
      hy: 3,
    };
  }, true),

  expr("speaking", "Speaking", "Conversation", "Mouth shapes words, body bobs on each", 0, (t) => {
    const mouths = ["openA", "openO", "halfA", "openO", "openA", "tiny"];
    const step = Math.floor(t / 170);
    return {
      eyeL: "open",
      eyeR: "open",
      mouth: mouths[step % mouths.length],
      hy: step % 2 === 0 ? -2 : 0,
      sy: 1 + Math.sin(t / 170) * 0.03,
    };
  }, true),

  expr("think", "Think", "Conversation", "Eyes up and away, head tilting", 2200, (t) => ({
    eyeL: "half",
    eyeR: "half",
    mouth: "tiny",
    ex: px(lerp(3, -3, easeInOut(seg(t, 200, 1600)))),
    ey: -3,
    rot: lerp(0, -3, easeOut(seg(t, 0, 900))),
    hy: -1,
  })),

  expr("ponder", "Ponder", "Conversation", "Down, side to side, then up again", 2900, (t) => ({
    eyeL: "droop",
    eyeR: "droop",
    mouth: "waver",
    ey: t < 1300 ? 3 : -2,
    ex: px(Math.sin(seg(t, 200, 2300) * TAU) * 3),
    hy: t < 1300 ? 4 : -2,
    sy: t < 1300 ? 0.97 : 1,
  })),

  /* ------------------------------------------------------------ feedback */
  expr("affirm", "Affirm", "Feedback", "A nod: eyes blink shut on the dip", 950, (t) => {
    const nod = pulse(t, 0, 780);
    return {
      eyeL: nod > 0.55 ? "closed" : "open",
      eyeR: nod > 0.55 ? "closed" : "open",
      mouth: "neutral",
      hy: 8 * nod,
      sy: 1 - 0.04 * nod,
    };
  }),

  expr("success", "Success", "Feedback", "Happy eyes, a grin and a hop", 1800, (t) => {
    const hop = pulse(t, 0, 780);
    return {
      eyeL: "happy",
      eyeR: "happy",
      mouth: "grin",
      hy: -8 * hop,
      sy: 1 + 0.08 * hop - 0.1 * pulse(t, 780, 320),
      sx: 1 - 0.05 * hop + 0.04 * pulse(t, 780, 320),
    };
  }),

  expr("failure", "Failure", "Feedback", "Deflates and frowns", 2200, (t) => {
    const sag = easeOut(seg(t, 0, 700));
    return {
      eyeL: "closed",
      eyeR: "closed",
      mouth: "frown",
      hy: 10 * sag,
      sy: 1 - 0.09 * sag,
      sx: 1 + 0.07 * sag,
      rot: -2 * sag,
    };
  }),

  expr("wary", "Wary", "Feedback", "Leans away, eyes to the side", 1600, (t) => ({
    eyeL: "squint",
    eyeR: "squint",
    mouth: "pout",
    ex: px(lerp(-5, -3, seg(t, 0, 900))),
    ey: px(lerp(-2, 2, seg(t, 150, 900))),
    rot: -3,
    hx: -3,
    sx: 0.97,
  })),

  expr("inspect", "Inspect", "Feedback", "Narrow line eyes, leaning right in", 2000, (t) => ({
    eyeL: "narrow",
    eyeR: "narrow",
    mouth: "flat",
    ey: px(Math.sin(seg(t, 0, 1800) * Math.PI) * 2.4 - 0.5),
    hy: 3,
    sx: 1.04,
    sy: 0.99,
  })),

  expr("observe", "Observe", "Feedback", "Wide eyes, leans in and looks around", 1900, (t) => ({
    eyeL: "wide",
    eyeR: "wide",
    mouth: "openO",
    ex: px(lerp(-4, 4, easeInOut(seg(t, 150, 1500)))),
    sx: 1.07,
    sy: 1.05,
    hy: 2,
  })),

  /* ------------------------------------------------------------ emotions */
  expr("surprise", "Surprise", "Emotions", "Jumps, wide eyes, tiny mouth", 1200, (t) => {
    const jump = pulse(t, 0, 700);
    return {
      eyeL: "shocked",
      eyeR: "shocked",
      mouth: "openO",
      hy: -9 * jump,
      sy: 1 + 0.1 * jump,
      sx: 1 - 0.06 * jump,
    };
  }),

  expr("bow", "Bow", "Emotions", "Folds forward, eyes shut", 1900, (t) => {
    const p = pulse(t, 0, 1600);
    return {
      eyeL: p > 0.5 ? "closed" : "open",
      eyeR: p > 0.5 ? "closed" : "open",
      mouth: "flat",
      hy: 16 * p,
      rot: 5 * p,
      sy: 1 - 0.08 * p,
    };
  }),

  expr("angry", "Angry", "Emotions", "Glaring, gritted mouth, seething shake", 3200, (t) => ({
    eyeL: "angry",
    eyeR: "angry",
    mouth: "grit",
    hy: 3,
    sx: 1.03,
    sy: 0.97,
    ex: px(Math.sin(t / 40) * 1.2),
    rot: Math.sin(t / 40) * 0.8,
    dark: true,
  })),

  expr("refuse", "Refuse", "Emotions", "Swings the whole body side to side, no", 1300, (t) => ({
    eyeL: "droop",
    eyeR: "droop",
    mouth: "flat",
    rot: Math.sin(t / 95) * 4.5 * (1 - seg(t, 850, 450)),
    hx: Math.sin(t / 95) * 3 * (1 - seg(t, 850, 450)),
  })),

  expr("shake", "Shake", "Emotions", "Eyes look away first, body follows", 1500, (t) => ({
    eyeL: "squint",
    eyeR: "squint",
    mouth: "waver",
    ex: px(-6 * easeOut(seg(t, 0, 320)) * (1 - seg(t, 900, 500))),
    rot: -6 * easeOut(seg(t, 250, 550)) * (1 - seg(t, 950, 500)),
    spin: 0.05 * easeOut(seg(t, 250, 550)) * (1 - seg(t, 950, 500)),
  })),

  expr("love", "Love", "Emotions", "Heart eyes, purring with joy", 2200, (t) => {
    const beat = Math.max(pulse(t, 0, 300), pulse(t, 440, 300), pulse(t, 1020, 260));
    return {
      eyeL: "heart",
      eyeR: "heart",
      mouth: "smile",
      sy: 1 + 0.1 * beat,
      sx: 1 + 0.05 * beat,
      hy: -2,
    };
  }),

  expr("wink", "Wink", "Emotions", "One eye shut, big grin, tilted", 1300, (t) => ({
    eyeL: "open",
    eyeR: "closed",
    mouth: "grin",
    rot: -5,
    hx: -2,
    sy: 1.03,
  })),

  expr("smug", "Smug", "Emotions", "Half-lidded, smirking, slow proud roll", 2100, (t) => ({
    eyeL: "half",
    eyeR: "half",
    mouth: "smirk",
    ex: px(2 + Math.sin(t / 700) * 1.5),
    ey: -2,
    rot: 3 + Math.sin(t / 900) * 1.5,
    hy: -1,
  })),

  /* ---------------------------------------------------------------- play */
  expr("bounce", "Bounce", "Play", "Squashes and stretches, hoppy", 1400, (t) => {
    const hop = pulse(t, 0, 950);
    return {
      eyeL: "happy",
      eyeR: "happy",
      mouth: "grin",
      hy: -14 * hop,
      sy: 1 + 0.11 * hop - 0.16 * pulse(t, 900, 400),
      sx: 1 - 0.06 * hop + 0.06 * pulse(t, 900, 400),
    };
  }),

  expr("smug-bounce", "Smug bounce", "Play", "Two tilted hops, very pleased", 1900, (t) => ({
    eyeL: "happy",
    eyeR: "happy",
    mouth: "smirk",
    hy: -8 * Math.max(pulse(t, 0, 620), pulse(t, 820, 620)),
    rot: 5 * Math.sin(seg(t, 0, 1800) * TAU),
    sx: 1.02,
  })),

  expr("dizzy", "Dizzy", "Play", "Eyes orbit backwards, body wobbles", 0, (t) => {
    const a = (t / 780) * TAU;
    return {
      eyeL: "dot",
      eyeR: "cross",
      mouth: "waver",
      ex: px(Math.cos(a) * 3),
      ey: px(Math.sin(a) * 2),
      exR: px(Math.cos(a + Math.PI) * 3),
      eyR: px(Math.sin(a + Math.PI) * 2),
      rot: Math.sin(a / 2) * 4,
      hx: Math.cos(a / 2) * 3,
      spin: Math.sin(t / 900) * 0.35,
    };
  }, true),

  expr("random", "Random", "Play", "Slot-machine eyes, full body spin", 1900, (t) => {
    const step = Math.floor(t / 85);
    const shapes = ["open", "half", "dot", "cross", "bar", "happy", "wide"];
    return {
      eyeL: shapes[step % shapes.length],
      eyeR: shapes[(step + 3) % shapes.length],
      mouth: ["openO", "tiny", "openA"][step % 3],
      ex: px(((step * 37) % 9) - 4),
      ey: px(((step * 53) % 5) - 2),
      spin: easeInOut(seg(t, 0, 1200)) * TAU,
    };
  }),

  /* ----------------------------------------------------------- reactions */
  expr("poke", "Poke", "Reactions", "A single poke: startled hop", 900, (t) => {
    const jump = pulse(t, 0, 620);
    return {
      eyeL: "shocked",
      eyeR: "shocked",
      mouth: "openO",
      hy: -7 * jump,
      sy: 1 + 0.07 * jump,
      rot: Math.sin(t / 45) * 1.5 * jump,
    };
  }),

  expr("pet", "Pet", "Reactions", "Stroked over the head: it melts", 0, (t) => {
    const purr = Math.sin(t / 220);
    return {
      eyeL: "happy",
      eyeR: "happy",
      mouth: "smile",
      sy: 1 + purr * 0.02,
      hy: 2 + purr,
      rot: Math.sin(t / 700) * 2,
    };
  }, true),
];

export const WAITING_VARIANTS = {
  spin: "waiting-spin",
  wrap: "waiting-wrap",
  wave: "waiting-wave",
  bloom: "waiting-bloom",
  cross: "waiting-cross",
};

export const GROUPS = [
  "Idle & states",
  "Waiting",
  "Conversation",
  "Feedback",
  "Emotions",
  "Play",
  "Reactions",
];

export const byName = Object.fromEntries(EXPRESSIONS.map((e) => [e.name, e]));
