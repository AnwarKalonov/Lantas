// The Lantas mascot: two pixel silhouettes and their expression roster, ported
// from the avatar preview in `avatar/`. Shapes are ASCII masks rasterised into
// hard-edged rectangles, so every pose keeps the 8px pixel grammar.
import { MASCOT_LIBRARY } from "./mascotLibrary";
import type { CustomAvatar, Message } from "./types";

export { MASCOT_LIBRARY } from "./mascotLibrary";
export type { MascotSeed } from "./mascotLibrary";

/** Everything the pickers offer: the two vector mascots, then the library. */
export const BUILT_IN_MASCOTS = [
  { id: "cloud", name: "Cloud", blurb: "The stepped cumulus" },
  { id: "face", name: "Face", blurb: "The dome with a face" },
  ...MASCOT_LIBRARY.map(({ id, name, blurb }) => ({ id, name, blurb })),
];

export type AvatarId = "cloud" | "face";

export interface AvatarSpec {
  id: string;
  name: string;
  viewBox: string;
  body: string;
  shadow: [number, number];
  cell: number;
  eyes: [number, number][];
  mouth: [number, number];
  center: [number, number];
  pivot: [number, number];
  clip: [number, number, number, number];
  eyeSpread: number;
  /** Fixed palette for a mascot made in the playground; built-ins follow the theme. */
  colors?: { body: string; ink: string; shadow: string };
}

/** The face: stepped dome + rectangular face (from the first idea sketch). */
const BODY_FACE =
  "M120 48h16v8h16v8h16v8h16v8h16v16h-16v104H88V96H56V80h16v-8h16v-8h16v-8h16z";

/** The cloud: the stepped cumulus from the second sketch, on its own. */
const BODY_CLOUD =
  "M230 88H281V100H294V116H332V128H345V144H358V156H371V192H358V200H141V192H128V156H141V144H153V128H166V116H179V104H217V100H230Z";

export const AVATARS: Record<string, AvatarSpec> = {
  face: {
    id: "face",
    name: "Face",
    viewBox: "40 38 180 180",
    body: BODY_FACE,
    shadow: [20, 8],
    cell: 4,
    eyes: [
      [112, 140],
      [152, 140],
    ],
    mouth: [132, 180],
    center: [132, 140],
    pivot: [132, 200],
    clip: [88, 96, 96, 104],
    eyeSpread: 20,
  },
  cloud: {
    id: "cloud",
    name: "Cloud",
    viewBox: "113 10 272 272",
    body: BODY_CLOUD,
    shadow: [13, 4],
    cell: 6,
    eyes: [
      [221, 142],
      [278, 142],
    ],
    mouth: [249.5, 176],
    center: [249.5, 144],
    pivot: [249, 196],
    clip: [128, 88, 243, 112],
    eyeSpread: 26.5,
  },
  ...Object.fromEntries(
    MASCOT_LIBRARY.map((mascot) => [
      mascot.id,
      pixelSpec({
        ...mascot,
        colors: { body: mascot.body, ink: mascot.ink, shadow: mascot.shadow },
      }),
    ]),
  ),
};

/** A mask mascot: a pixel silhouette plus the face and colours it was drawn with. */
export interface PixelMascot {
  id: string;
  name: string;
  rows: string[];
  colors: { body: string; ink: string; shadow: string };
  eyes?: [number, number][];
  mouth?: [number, number];
  featureScale?: number;
}

/**
 * Turn a mask-built mascot into something the rig can animate. The silhouette
 * keeps an 8px pixel grid, so a library or model-built mascot has the same
 * crisp edges as the two shipped vector ones.
 */
export function pixelSpec(mascot: PixelMascot): AvatarSpec {
  const rows = mascot.rows.length ? mascot.rows : ["................"];
  const cols = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const cell = 8;
  const pad = 8;
  const body = pathFromMask(rows, cell, pad, pad);

  let left = cols;
  let right = -1;
  let top = rows.length;
  let bottom = -1;
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c += 1) {
      if (row[c] !== "#") continue;
      left = Math.min(left, c);
      right = Math.max(right, c);
      top = Math.min(top, r);
      bottom = Math.max(bottom, r);
    }
  });
  if (right < 0) return { ...AVATARS.cloud, id: mascot.id, name: mascot.name };

  const px = (col: number) => pad + (col + 0.5) * cell;
  const py = (row: number) => pad + (row + 0.5) * cell;
  const leftPx = pad + left * cell;
  const rightPx = pad + (right + 1) * cell;
  const topPx = pad + top * cell;
  const bottomPx = pad + (bottom + 1) * cell;
  const midX = Math.round((leftPx + rightPx) / 2);
  const midY = Math.round((topPx + bottomPx) / 2);
  const spread = Math.max(cell * 2, Math.round((rightPx - leftPx) * 0.18));

  const eyes: [number, number][] = mascot.eyes
    ? [mascot.eyes[0], mascot.eyes[1]].map(([col, row]) => [px(col), py(row)])
    : [
        [midX - spread, midY - cell],
        [midX + spread, midY - cell],
      ];
  const mouth: [number, number] = mascot.mouth
    ? [px(mascot.mouth[0]), py(mascot.mouth[1])]
    : [midX, midY + cell * 2];

  const featureCell = Math.max(2, Math.round(cell * (mascot.featureScale || 0.5)));
  const faceY = Math.round((eyes[0][1] + mouth[1]) / 2);

  return {
    id: mascot.id,
    name: mascot.name,
    viewBox: `0 0 ${cols * cell + pad * 2} ${rows.length * cell + pad * 2}`,
    body,
    shadow: [Math.round(cell * 1.4), Math.round(cell * 0.5)],
    cell: featureCell,
    eyes,
    mouth,
    center: [midX, faceY],
    pivot: [midX, bottomPx],
    clip: [leftPx, topPx, rightPx - leftPx, bottomPx - topPx],
    eyeSpread: spread,
    colors: mascot.colors,
  };
}

/** A mascot saved from the playground. */
export function customSpec(custom: CustomAvatar): AvatarSpec {
  return pixelSpec({
    ...custom,
    colors: { body: custom.body, ink: custom.ink, shadow: custom.shadow },
  });
}

/** Resolve the saved avatar id, falling back to the cloud if it was removed. */
export function resolveAvatar(
  id: string | undefined,
  customAvatars: CustomAvatar[] = [],
): AvatarSpec {
  if (id && id in AVATARS) return AVATARS[id];
  const custom = customAvatars.find((entry) => entry.id === id);
  return custom ? customSpec(custom) : AVATARS.cloud;
}

/* ------------------------------------------------------------------ shapes */

export interface Mask {
  rows: string[];
  bias?: [number, number];
  mirror?: boolean;
}

// Eye states. `mirror` flips the mask for the image-right eye.
export const EYE_SHAPES: Record<string, Mask> = {
  open: { rows: ["####", "####", "####", "####", "####", "####"] },
  half: { rows: ["####", "####", "####"], bias: [0, 6] },
  closed: { rows: ["####"], bias: [0, 4] },
  squint: { rows: ["####", "####"], bias: [0, 4] },
  narrow: { rows: ["######"], bias: [0, 2] },
  droop: { rows: ["####", "####", "..##"], bias: [0, 4], mirror: true },
  wide: { rows: ["####", "####", "####", "####", "####", "####", "####"], bias: [0, -2] },
  happy: { rows: [".##.", "#..#", "#..#"], bias: [0, 2] },
  glare: { rows: ["####", ".###", "..##"], bias: [0, 4], mirror: true },
  angry: { rows: ["#####", "#####", "..###", "...##"], bias: [0, 0], mirror: true },
  heart: { rows: [".##.##", "#######", "#######", ".#####.", "..###.."], bias: [0, -2] },
  sparkle: { rows: ["..#..", ".###.", "#####", ".###.", "..#.."], bias: [0, -2] },
  cross: { rows: ["..##..", ".####.", ".####.", "..##.."] },
  x: { rows: ["#....#", ".#..#.", "..##..", ".#..#.", "#....#"] },
  bar: { rows: ["#", "#", "#", "#"] },
  dot: { rows: ["##", "##"] },
  slim: { rows: ["##", "##", "##", "##", "##"] },
  circle: { rows: ["..####..", ".######.", "########", "########", ".######.", "..####.."] },
  square: { rows: ["#####", "#####", "#####", "#####", "#####"] },
  shocked: {
    rows: ["..####..", ".######.", "########", "########", "########", ".######.", "..####.."],
    bias: [0, -2],
  },
};

export const MOUTH_SHAPES: Record<string, Mask> = {
  neutral: { rows: ["##########", "##########"] },
  smile: { rows: ["##......##", "###....###", ".########."], bias: [0, 2] },
  grin: { rows: ["##########", "#........#", "##########", ".########."], bias: [0, 2] },
  frown: { rows: [".########.", "###....###", "##......##"], bias: [0, 2] },
  smirk: { rows: ["########..", "......####"], bias: [0, 2] },
  pout: { rows: ["..######..", "..######.."], bias: [0, 2] },
  grit: { rows: ["##########", "##.##.##.#", "##########"], bias: [0, 2] },
  flat: { rows: ["############"], bias: [0, 2] },
  tiny: { rows: ["##", "##"] },
  openA: { rows: [".######.", "########", "########", ".######."], bias: [0, 2] },
  openO: { rows: [".##.", "####", "####", ".##."], bias: [0, 2] },
  halfA: { rows: [".####.", "######"], bias: [0, 2] },
  waver: { rows: [".##..##.", "##....##"], bias: [0, 2] },
};

export const MERGED_SHAPES: Record<string, Mask> = {
  circle: {
    rows: ["..#####..", ".#######.", "#########", "#########", "#########", ".#######.", "..#####.."],
  },
  square: { rows: ["#######", "#######", "#######", "#######", "#######", "#######"] },
};

/* ------------------------------------------------------------ expression API */

export interface Pose {
  eyeL?: string;
  eyeR?: string;
  mouth?: string;
  merge?: string;
  ex?: number;
  ey?: number;
  exR?: number;
  eyR?: number;
  hx?: number;
  hy?: number;
  rot?: number;
  sx?: number;
  sy?: number;
  spin?: number;
  dark?: boolean;
}

export interface Expression {
  name: MascotExpression;
  label: string;
  group: string;
  blurb: string;
  /** 0 for a looping state; milliseconds for a one-shot. */
  dur: number;
  frame: (t: number) => Pose;
  loop: boolean;
}

const TAU = Math.PI * 2;
const px = (v: number) => Math.round(v / 2) * 2; // keep motion on a 2px rhythm

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const seg = (t: number, start: number, dur: number) => clamp((t - start) / dur, 0, 1);
/** 0 → 1 → 0 over a window. */
export const pulse = (t: number, start: number, dur: number) => Math.sin(seg(t, start, dur) * Math.PI);

const expr = <N extends string>(
  name: N,
  label: string,
  group: string,
  blurb: string,
  dur: number,
  frame: (t: number) => Pose,
  loop = false,
) => ({ name, label, group, blurb, dur, frame, loop });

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
    const mouths = ["openA", "openO", "halfA", "openO", "tiny", "openA", "halfA", "openO"];
    // About three syllables a second. The old 170 ms flip read as a flicker
    // and made the face look sped up, so the mouth and the small bob now move
    // on a calm, continuous rhythm.
    const step = Math.floor(t / 300);
    const bob = Math.sin((t / 620) * Math.PI);
    return {
      eyeL: "open",
      eyeR: "open",
      mouth: mouths[step % mouths.length],
      hy: -1.2 + bob * 1.2,
      sy: 1 + bob * 0.015,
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

  expr("wink", "Wink", "Emotions", "One eye shut, big grin, tilted", 1300, () => ({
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

export type MascotExpression = (typeof EXPRESSIONS)[number]["name"];

export const byName: Record<string, Expression> = Object.fromEntries(
  EXPRESSIONS.map((expression) => [expression.name, expression]),
);

export const GROUPS = [
  "Idle & states",
  "Waiting",
  "Conversation",
  "Feedback",
  "Emotions",
  "Play",
  "Reactions",
];

/* --------------------------------------------------------------- geometry */

export function pathFromMask(rows: string[], cell: number, ox: number, oy: number): string {
  let d = "";
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    let c = 0;
    while (c < row.length) {
      if (row[c] === "#") {
        const start = c;
        while (c < row.length && row[c] === "#") c++;
        const x = ox + start * cell;
        const y = oy + r * cell;
        const w = (c - start) * cell;
        d += `M${x} ${y}h${w}v${cell}h${-w}z`;
      } else {
        c++;
      }
    }
  }
  return d;
}

export function maskSize(rows: string[], cell: number) {
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  return { w: cols * cell, h: rows.length * cell };
}

/** Place a mask so its centre sits on (cx, cy), plus an optional pixel bias. */
export function centeredPath(
  rows: string[],
  cell: number,
  cx: number,
  cy: number,
  bias: [number, number] = [0, 0],
): string {
  const { w, h } = maskSize(rows, cell);
  const ox = Math.round(cx - w / 2 + bias[0]);
  const oy = Math.round(cy - h / 2 + bias[1]);
  return pathFromMask(rows, cell, ox, oy);
}

const need = (set: Record<string, Mask>, name: string) => {
  const shape = set[name];
  if (!shape) throw new Error(`Unknown face shape: ${name}`);
  return shape;
};

export function eyePath(av: AvatarSpec, shapeName: string, side: "L" | "R", offset: [number, number] = [0, 0]) {
  const shape = need(EYE_SHAPES, shapeName);
  const rows =
    shape.mirror && side === "R" ? shape.rows.map((r) => r.split("").reverse().join("")) : shape.rows;
  const center = side === "L" ? av.eyes[0] : av.eyes[1];
  return centeredPath(rows, av.cell, center[0] + offset[0], center[1] + offset[1], shape.bias);
}

export function mouthPath(av: AvatarSpec, shapeName: string) {
  const shape = need(MOUTH_SHAPES, shapeName);
  return centeredPath(shape.rows, av.cell, av.mouth[0], av.mouth[1], shape.bias);
}

export function mergedPath(av: AvatarSpec, shapeName: string) {
  const shape = need(MERGED_SHAPES, shapeName);
  return centeredPath(shape.rows, av.cell, av.center[0], av.center[1], shape.bias);
}

/* ------------------------------------------------------------ turn moods */

/** Words that mean the reply carries a problem or an apology. */
const TROUBLE_TEXT =
  /\b(sorry|i can(?:'|no)t|cannot|failed|failure|error|unable|won(?:'|)t|blocked|denied|not allowed|went wrong)\b/i;

/** Maps one running tool to the face that shows what it is doing. */
function toolMood(tool: string, label = ""): { expression: MascotExpression; label: string } {
  const byTool: Record<string, { expression: MascotExpression; label: string }> = {
    read: { expression: "inspect", label: "Reading" },
    glob: { expression: "inspect", label: "Looking" },
    grep: { expression: "inspect", label: "Searching" },
    semantic_search: { expression: "inspect", label: "Searching" },
    list: { expression: "inspect", label: "Looking" },
    write: { expression: "waiting-spin", label: "Writing" },
    edit: { expression: "waiting-spin", label: "Editing" },
    apply_patch: { expression: "waiting-spin", label: "Editing" },
    deliver: { expression: "waiting-spin", label: "Building" },
    pdf: { expression: "waiting-spin", label: "Working on the PDF" },
    model3d: { expression: "waiting-spin", label: "Building a model" },
    browser: { expression: "observe", label: "Browsing" },
    screen: { expression: "observe", label: "Using your screen" },
    desktop: { expression: "observe", label: "Using your Mac" },
    app_bridge: { expression: "inspect", label: "Using an app" },
    mcp: { expression: "waiting-bloom", label: "Asking the server" },
    integrations: { expression: "waiting-bloom", label: "Asking the app" },
    composio: { expression: "waiting-bloom", label: "Asking the app" },
    git: { expression: "ponder", label: "Checking git" },
    github: { expression: "ponder", label: "Working on GitHub" },
    terminal: { expression: "waiting-wave", label: "Running" },
    cli: { expression: "waiting-wave", label: "Running" },
    skill: { expression: "think", label: "Reading a skill" },
    ask_user: { expression: "ponder", label: "Waiting for you" },
    subagent: { expression: "think", label: "Thinking with a helper" },
    preview: { expression: "observe", label: "Opening the preview" },
    routine: { expression: "waiting-spin", label: "Running a routine" },
  };
  // The step label often says more than the tool name ("Opening Notes",
  // "Typing into TextEdit"); use it when the tool is alone or generic.
  if (/search|find|look/i.test(label)) return { expression: "inspect", label };
  if (/type|press|key/i.test(label)) return { expression: "waiting-wave", label };
  if (/open|launch/i.test(label)) return { expression: "waiting-spin", label };
  if (/click|scroll|move/i.test(label)) return { expression: "waiting-spin", label };
  return byTool[tool] ?? { expression: "waiting-spin", label: "Working" };
}

/** The face for streamed answer text: calm by default, worried for a problem. */
function textMood(text: string): { expression: MascotExpression; label: string } {
  const tail = text.slice(-220);
  if (TROUBLE_TEXT.test(tail)) return { expression: "wary", label: "Needs care" };
  if (/\?\s*$/.test(tail)) return { expression: "ponder", label: "Asking you" };
  return { expression: "speaking", label: "Writing" };
}

/**
 * What the mascot should be doing while a turn is running.
 *
 * The newest part is the honest signal, but the newest part is not always a
 * tool: text can keep streaming after a step starts, and older steps can still
 * be running. The face follows the latest running step until newer text
 * arrives, then it speaks; the tone of that text picks worry or a question.
 */
export function liveMood(message: Message | null | undefined): {
  expression: MascotExpression;
  label: string;
} {
  const parts = message?.parts ?? [];
  let running: { index: number; mood: { expression: MascotExpression; label: string } } | null = null;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part.kind === "reasoning" && part.state === "run") {
      running = { index, mood: { expression: "think", label: "Thinking" } };
      break;
    }
    if (part.kind === "tool" && part.state === "run") {
      running = { index, mood: toolMood(part.tool, part.label) };
      break;
    }
    if (part.kind === "shell" && part.state === "run") {
      running = { index, mood: { expression: "waiting-wave", label: "Running" } };
      break;
    }
  }
  let lastText = "";
  let lastTextIndex = -1;
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part.kind === "text" && part.text.trim()) {
      lastText = part.text;
      lastTextIndex = index;
      break;
    }
  }
  if (lastText && lastTextIndex > (running?.index ?? -1)) {
    return textMood(lastText);
  }
  if (running) return running.mood;
  if (lastText) return textMood(lastText);
  if (parts.some((part) => part.kind === "tool" || part.kind === "shell")) {
    return { expression: "observe", label: "Checking" };
  }
  return { expression: "think", label: "Thinking" };
}

/** How the mascot reacts once a turn stops. */
export function settledMood(message: Message | null | undefined): {
  expression: MascotExpression;
  label: string;
} {
  if (!message) return { expression: "idle", label: "Ready" };
  if (message.interrupted) return { expression: "wary", label: "Paused" };
  const failed = message.parts.some(
    (part) =>
      ((part.kind === "tool" || part.kind === "shell") && part.state === "error") ||
      (part.kind === "note" && /^(Request failed|Stopped before|Could not|Failed)/i.test(part.text.trim())),
  );
  const text = message.parts
    .filter((part): part is Extract<typeof part, { kind: "text" }> => part.kind === "text")
    .map((part) => part.text)
    .join(" ")
    .trim();
  if (failed || TROUBLE_TEXT.test(text.slice(0, 220))) {
    return { expression: "failure", label: "Needs a look" };
  }
  const usedTool = message.parts.some((part) => part.kind === "tool" || part.kind === "shell");
  if (!usedTool && /\?\s*$/.test(text)) {
    return { expression: "ponder", label: "Your call" };
  }
  return { expression: "success", label: "Done" };
}

export const EXPRESSION_LABELS: Record<string, string> = Object.fromEntries(
  EXPRESSIONS.map((expression) => [expression.name, expression.label]),
);
