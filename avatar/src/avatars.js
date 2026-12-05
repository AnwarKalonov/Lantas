// Two avatars built from the same pixel language, plus the shape library they
// share. Every shape is authored as an ASCII mask and rasterised to hard-edged
// rectangles, so the drawing keeps its 8px pixel grammar in every state.
import { centeredPath } from "./pixel.js";

export const CREAM = "#e9e9e5";
export const INK = "#666666";

/* ------------------------------------------------------------- silhouettes */

// Face: stepped dome + rectangular face (from the first idea sketch).
const BODY_FACE =
  "M120 48h16v8h16v8h16v8h16v8h16v16h-16v104H88V96H56V80h16v-8h16v-8h16v-8h16z";

// Cloud: the stepped cumulus from the second sketch, on its own. Bands were
// read row by row from the artwork (each step is one pixel block wide).
const BODY_CLOUD =
  "M230 88H281V100H294V116H332V128H345V144H358V156H371V192H358V200H141V192H128V156H141V144H153V128H166V116H179V104H217V100H230Z";

export const AVATARS = {
  face: {
    id: "face",
    name: "Face",
    viewBox: "40 38 180 180",
    body: BODY_FACE,
    shadow: [20, 8],
    cell: 4,
    eyes: [[112, 140], [152, 140]],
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
    eyes: [[221, 142], [278, 142]],
    mouth: [249.5, 176],
    center: [249.5, 144],
    pivot: [249, 196],
    clip: [128, 88, 243, 112],
    eyeSpread: 26.5,
  },
};

/* ------------------------------------------------------------------ shapes */

// Eye states. `mirror` flips the mask for the image-right eye.
export const EYE_SHAPES = {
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

export const MOUTH_SHAPES = {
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

export const MERGED_SHAPES = {
  circle: {
    rows: ["..#####..", ".#######.", "#########", "#########", "#########", ".#######.", "..#####.."],
  },
  square: { rows: ["#######", "#######", "#######", "#######", "#######", "#######"] },
};

const need = (set, name) => {
  const shape = set[name];
  if (!shape) throw new Error(`Unknown face shape: ${name}`);
  return shape;
};

export function eyePath(av, shapeName, side, offset = [0, 0]) {
  const shape = need(EYE_SHAPES, shapeName);
  const rows =
    shape.mirror && side === "R" ? shape.rows.map((r) => r.split("").reverse().join("")) : shape.rows;
  const center = side === "L" ? av.eyes[0] : av.eyes[1];
  return centeredPath(
    rows,
    av.cell,
    center[0] + offset[0],
    center[1] + offset[1],
    shape.bias || [0, 0],
  );
}

export function mouthPath(av, shapeName) {
  const shape = need(MOUTH_SHAPES, shapeName);
  return centeredPath(shape.rows, av.cell, av.mouth[0], av.mouth[1], shape.bias || [0, 0]);
}

export function mergedPath(av, shapeName) {
  const shape = need(MERGED_SHAPES, shapeName);
  return centeredPath(shape.rows, av.cell, av.center[0], av.center[1], shape.bias || [0, 0]);
}

/* ----------------------------------------------------------------- render */

export function buildAvatar(svg, av) {
  svg.setAttribute("viewBox", av.viewBox);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${av.name} avatar`);
  const [cx, cy, cw, ch] = av.clip;
  svg.innerHTML = `
    <defs>
      <clipPath id="avatar-face-clip">
        <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" />
      </clipPath>
    </defs>
    <g id="stage">
      <path id="shadow" d="${av.body}" fill="${INK}" opacity="0.9"/>
      <g id="turn">
        <path id="body" d="${av.body}" fill="${CREAM}"/>
        <g id="features" clip-path="url(#avatar-face-clip)">
          <g id="eyeL"><path fill="${INK}"/></g>
          <g id="eyeR"><path fill="${INK}"/></g>
          <path id="merged" fill="${INK}" opacity="0"/>
        </g>
        <path id="mouth" fill="${INK}"/>
      </g>
    </g>`;

  return {
    stage: svg.querySelector("#stage"),
    turn: svg.querySelector("#turn"),
    features: svg.querySelector("#features"),
    body: svg.querySelector("#body"),
    shadow: svg.querySelector("#shadow"),
    eyeL: svg.querySelector("#eyeL"),
    eyeR: svg.querySelector("#eyeR"),
    merged: svg.querySelector("#merged"),
    mouth: svg.querySelector("#mouth"),
  };
}
