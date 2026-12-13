/* The Lantas mascot, ported for the site.
   The data half is the app's own mascot module, bundled once into the
   `LantasMascot` global. The rig below it is plain DOM and SVG, written for
   this page. Change the character in the app, then bundle it again.
*/
"use strict";
var LantasMascot = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // the mascot module
  var mascot_exports = {};
  __export(mascot_exports, {
    AVATARS: () => AVATARS,
    BUILT_IN_MASCOTS: () => BUILT_IN_MASCOTS,
    EXPRESSIONS: () => EXPRESSIONS,
    EXPRESSION_LABELS: () => EXPRESSION_LABELS,
    EYE_SHAPES: () => EYE_SHAPES,
    GROUPS: () => GROUPS,
    MASCOT_LIBRARY: () => MASCOT_LIBRARY,
    MERGED_SHAPES: () => MERGED_SHAPES,
    MOUTH_SHAPES: () => MOUTH_SHAPES,
    byName: () => byName,
    centeredPath: () => centeredPath,
    clamp: () => clamp,
    customSpec: () => customSpec,
    easeInOut: () => easeInOut,
    easeOut: () => easeOut,
    eyePath: () => eyePath,
    lerp: () => lerp,
    liveMood: () => liveMood,
    maskSize: () => maskSize,
    mergedPath: () => mergedPath,
    mouthPath: () => mouthPath,
    pathFromMask: () => pathFromMask,
    pixelSpec: () => pixelSpec,
    pulse: () => pulse,
    resolveAvatar: () => resolveAvatar,
    seg: () => seg,
    settledMood: () => settledMood
  });

  // the avatar library
  var MASCOT_LIBRARY = [
    {
      id: "sprout",
      name: "Sprout",
      blurb: "New growth, one leaf at a time",
      rows: [
        "................",
        "....##....##....",
        "...#..#..#..#...",
        "...#..#..#..#...",
        "....##....##....",
        "......####......",
        "....########....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "...##########...",
        "....########....",
        ".....######.....",
        "......####......",
        "................"
      ],
      eyes: [
        [5, 8],
        [10, 8]
      ],
      mouth: [8, 11],
      body: "#9dbf8a",
      ink: "#33402f",
      shadow: "#7d9c6d"
    },
    {
      id: "ghost",
      name: "Ghost",
      blurb: "A draft that never quite left",
      rows: [
        "................",
        "......####......",
        "....########....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..##.##.##.##...",
        "..#..#..#..#....",
        "................",
        "................"
      ],
      eyes: [
        [5, 6],
        [10, 6]
      ],
      mouth: [8, 9],
      body: "#dfe3ee",
      ink: "#4b5064",
      shadow: "#bcc2d4"
    },
    {
      id: "cat",
      name: "Cat",
      blurb: "Pokes at every new file",
      rows: [
        "................",
        "..##......##....",
        "..####..####....",
        "..##########....",
        "..##########....",
        "..##########....",
        "..##########....",
        "...########.....",
        "....######......",
        "...########.....",
        "..##########....",
        "..##########....",
        "..##########....",
        "...########.....",
        "....######......",
        "................"
      ],
      eyes: [
        [5, 5],
        [10, 5]
      ],
      mouth: [8, 8],
      body: "#d7b590",
      ink: "#453a2f",
      shadow: "#b3906f"
    },
    {
      id: "fox",
      name: "Fox",
      blurb: "Finds the shorter path",
      rows: [
        "................",
        ".##..........##.",
        ".####......####.",
        ".######..######.",
        ".##############.",
        ".##############.",
        ".###.######.###.",
        "..############..",
        "...##########...",
        "....########....",
        "...##########...",
        "..############..",
        "..############..",
        "...##########...",
        "....########....",
        ".....######....."
      ],
      eyes: [
        [4, 5],
        [11, 5]
      ],
      mouth: [8, 8],
      body: "#d68a5c",
      ink: "#4a2f23",
      shadow: "#b06a44"
    },
    {
      id: "robot",
      name: "Robot",
      blurb: "Steady hands for the build",
      rows: [
        ".......##.......",
        ".......##.......",
        ".....######.....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "...##########...",
        "....########....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "...##########...",
        "................"
      ],
      eyes: [
        [5, 4],
        [10, 4]
      ],
      mouth: [8, 7],
      body: "#a7b8c8",
      ink: "#2f3a45",
      shadow: "#8499ab"
    },
    {
      id: "moon",
      name: "Moon",
      blurb: "For work after the sun leaves",
      rows: [
        "................",
        "....######......",
        "..##########....",
        ".###########....",
        ".##########.....",
        ".#########......",
        ".#########......",
        ".#########......",
        ".#########......",
        ".#########......",
        ".##########.....",
        "..###########...",
        "...##########...",
        "....######......",
        "................",
        "................"
      ],
      eyes: [
        [3, 7],
        [7, 7]
      ],
      mouth: [5, 10],
      body: "#e3d6a5",
      ink: "#4a432f",
      shadow: "#c4b588"
    },
    {
      id: "star",
      name: "Star",
      blurb: "Small, bright, worth keeping",
      rows: [
        ".......##.......",
        "......####......",
        "......####......",
        ".....######.....",
        "..############..",
        "..############..",
        "...##########...",
        "....########....",
        "....########....",
        "...##########...",
        "...##########...",
        "..####..####....",
        ".###......###...",
        "................",
        "................",
        "................"
      ],
      eyes: [
        [5, 5],
        [10, 5]
      ],
      mouth: [8, 8],
      body: "#f0c66e",
      ink: "#4a3c20",
      shadow: "#d3a64e"
    },
    {
      id: "key",
      name: "Key",
      blurb: "Only opens what you allow",
      rows: [
        "................",
        ".....######.....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "...#########....",
        "......####......",
        "......####......",
        "......####......",
        "......####.##...",
        "......####.##...",
        "......####......",
        "................"
      ],
      eyes: [
        [5, 4],
        [10, 4]
      ],
      mouth: [8, 7],
      body: "#c6a04f",
      ink: "#3f3320",
      shadow: "#a5813b"
    },
    {
      id: "book",
      name: "Book",
      blurb: "Reads before it writes",
      rows: [
        "................",
        "..####..####....",
        ".######.######..",
        ".######.######..",
        ".##############.",
        ".##############.",
        ".##############.",
        ".##############.",
        ".##############.",
        ".##############.",
        ".##############.",
        "..############..",
        "...##########...",
        "....########....",
        "................",
        "................"
      ],
      eyes: [
        [5, 6],
        [10, 6]
      ],
      mouth: [8, 9],
      body: "#94a1c6",
      ink: "#2f3550",
      shadow: "#7685ad"
    },
    {
      id: "coffee",
      name: "Coffee",
      blurb: "Fuel for the next thousand tokens",
      rows: [
        "....#.....#.....",
        "....#.....#.....",
        "................",
        "..############..",
        ".############.##",
        ".############.#.",
        ".############.#.",
        ".############.#.",
        ".############.#.",
        ".############.#.",
        ".############.##",
        ".############...",
        "..##########....",
        "...########.....",
        "................",
        "................"
      ],
      eyes: [
        [5, 6],
        [10, 6]
      ],
      mouth: [8, 9],
      body: "#c39c80",
      ink: "#3f2f26",
      shadow: "#a37f66"
    },
    {
      id: "rocket",
      name: "Rocket",
      blurb: "For the last push before release",
      rows: [
        ".......##.......",
        "......####......",
        ".....######.....",
        ".....######.....",
        "....########....",
        "....########....",
        "....########....",
        "....########....",
        "....########....",
        "...##########...",
        "..############..",
        "..##..####..##..",
        "..#....##....#..",
        ".......##.......",
        "......####......",
        "................"
      ],
      eyes: [
        [5, 5],
        [10, 5]
      ],
      mouth: [8, 8],
      body: "#c3c9d1",
      ink: "#333941",
      shadow: "#9fa6af"
    },
    {
      id: "cactus",
      name: "Cactus",
      blurb: "Slow, steady, hard to knock over",
      rows: [
        "......###.......",
        "....#######.....",
        "......###.......",
        "....######......",
        "...########.....",
        "...########.....",
        ".##.########.##.",
        ".##.########.##.",
        ".##.########.##.",
        "..############..",
        "...########.....",
        "...########.....",
        "..############..",
        "..############..",
        "...##########...",
        "................"
      ],
      eyes: [
        [5, 6],
        [10, 6]
      ],
      mouth: [8, 9],
      body: "#84b48c",
      ink: "#2f4034",
      shadow: "#688f6f"
    },
    {
      id: "whale",
      name: "Whale",
      blurb: "Holds a very large context",
      rows: [
        "........#.......",
        ".......###......",
        "........#.......",
        "................",
        "...##########...",
        "..############..",
        ".##############.",
        ".##############.",
        ".##############.",
        ".###############",
        "..##########.###",
        "...########..###",
        "....######...##.",
        "................",
        "................",
        "................"
      ],
      eyes: [
        [5, 5],
        [10, 5]
      ],
      mouth: [8, 8],
      body: "#8fadc6",
      ink: "#2c3c4a",
      shadow: "#7190a8"
    },
    {
      id: "owl",
      name: "Owl",
      blurb: "Sees the bug before you do",
      rows: [
        "...##....##.....",
        "...##########...",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "..############..",
        "...##########...",
        "....########....",
        "..############..",
        ".##############.",
        ".##############.",
        "..############..",
        "...##########...",
        "....########....",
        "................"
      ],
      eyes: [
        [5, 4],
        [10, 4]
      ],
      mouth: [8, 7],
      body: "#b39a7c",
      ink: "#3f3226",
      shadow: "#947b60"
    },
    {
      id: "mushroom",
      name: "Mushroom",
      blurb: "Appears after the rain",
      rows: [
        "................",
        "....########....",
        "..############..",
        ".##############.",
        ".##############.",
        ".##############.",
        "..############..",
        "....########....",
        "......####......",
        "......####......",
        "......####......",
        "......####......",
        ".....######.....",
        "....########....",
        "................",
        "................"
      ],
      eyes: [
        [5, 4],
        [10, 4]
      ],
      mouth: [8, 7],
      body: "#d6a0a0",
      ink: "#4a2f2f",
      shadow: "#b88383"
    }
  ];

  // the mascot module
  var BUILT_IN_MASCOTS = [
    { id: "cloud", name: "Cloud", blurb: "The stepped cumulus" },
    { id: "face", name: "Face", blurb: "The dome with a face" },
    ...MASCOT_LIBRARY.map(({ id, name, blurb }) => ({ id, name, blurb }))
  ];
  var BODY_FACE = "M120 48h16v8h16v8h16v8h16v8h16v16h-16v104H88V96H56V80h16v-8h16v-8h16v-8h16z";
  var BODY_CLOUD = "M230 88H281V100H294V116H332V128H345V144H358V156H371V192H358V200H141V192H128V156H141V144H153V128H166V116H179V104H217V100H230Z";
  var AVATARS = {
    face: {
      id: "face",
      name: "Face",
      viewBox: "40 38 180 180",
      body: BODY_FACE,
      shadow: [20, 8],
      cell: 4,
      eyes: [
        [112, 140],
        [152, 140]
      ],
      mouth: [132, 180],
      center: [132, 140],
      pivot: [132, 200],
      clip: [88, 96, 96, 104],
      eyeSpread: 20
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
        [278, 142]
      ],
      mouth: [249.5, 176],
      center: [249.5, 144],
      pivot: [249, 196],
      clip: [128, 88, 243, 112],
      eyeSpread: 26.5
    },
    ...Object.fromEntries(
      MASCOT_LIBRARY.map((mascot) => [
        mascot.id,
        pixelSpec({
          ...mascot,
          colors: { body: mascot.body, ink: mascot.ink, shadow: mascot.shadow }
        })
      ])
    )
  };
  function pixelSpec(mascot) {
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
    const px2 = (col) => pad + (col + 0.5) * cell;
    const py = (row) => pad + (row + 0.5) * cell;
    const leftPx = pad + left * cell;
    const rightPx = pad + (right + 1) * cell;
    const topPx = pad + top * cell;
    const bottomPx = pad + (bottom + 1) * cell;
    const midX = Math.round((leftPx + rightPx) / 2);
    const midY = Math.round((topPx + bottomPx) / 2);
    const spread = Math.max(cell * 2, Math.round((rightPx - leftPx) * 0.18));
    const eyes = mascot.eyes ? [mascot.eyes[0], mascot.eyes[1]].map(([col, row]) => [px2(col), py(row)]) : [
      [midX - spread, midY - cell],
      [midX + spread, midY - cell]
    ];
    const mouth = mascot.mouth ? [px2(mascot.mouth[0]), py(mascot.mouth[1])] : [midX, midY + cell * 2];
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
      colors: mascot.colors
    };
  }
  function customSpec(custom) {
    return pixelSpec({
      ...custom,
      colors: { body: custom.body, ink: custom.ink, shadow: custom.shadow }
    });
  }
  function resolveAvatar(id, customAvatars = []) {
    if (id && id in AVATARS) return AVATARS[id];
    const custom = customAvatars.find((entry) => entry.id === id);
    return custom ? customSpec(custom) : AVATARS.cloud;
  }
  var EYE_SHAPES = {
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
      bias: [0, -2]
    }
  };
  var MOUTH_SHAPES = {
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
    waver: { rows: [".##..##.", "##....##"], bias: [0, 2] }
  };
  var MERGED_SHAPES = {
    circle: {
      rows: ["..#####..", ".#######.", "#########", "#########", "#########", ".#######.", "..#####.."]
    },
    square: { rows: ["#######", "#######", "#######", "#######", "#######", "#######"] }
  };
  var TAU = Math.PI * 2;
  var px = (v) => Math.round(v / 2) * 2;
  var lerp = (a, b, t) => a + (b - a) * t;
  var clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  var easeOut = (t) => 1 - Math.pow(1 - t, 3);
  var easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  var seg = (t, start, dur) => clamp((t - start) / dur, 0, 1);
  var pulse = (t, start, dur) => Math.sin(seg(t, start, dur) * Math.PI);
  var expr = (name, label, group, blurb, dur, frame, loop = false) => ({ name, label, group, blurb, dur, frame, loop });
  var EXPRESSIONS = [
    /* ------------------------------------------------------- idle & states */
    expr("idle", "Idle", "Idle & states", "Breathes, blinks, watches your cursor", 0, (t) => ({
      eyeL: "open",
      eyeR: "open",
      mouth: "neutral",
      ex: px(Math.sin(t / 2100) * 1.6),
      ey: px(Math.cos(t / 2900) * 1.2),
      sy: 1 + Math.sin(t / 1700) * 0.012
    }), true),
    expr("bored", "Bored", "Idle & states", "Droopy eyes, sagging, slow glance", 0, (t) => ({
      eyeL: "droop",
      eyeR: "droop",
      mouth: "flat",
      ex: px(Math.sin(t / 1700) * 3),
      hy: 4,
      sy: 0.965,
      sx: 1.02,
      rot: Math.sin(t / 1700) * 1.2
    }), true),
    expr("sleep", "Sleep", "Idle & states", "Asleep: lash lines, slow breathing", 0, (t) => ({
      eyeL: "closed",
      eyeR: "closed",
      mouth: "tiny",
      hy: 6,
      sy: 0.95 + Math.sin(t / 1600) * 0.02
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
        rot: Math.sin(t / 50) * 1.4 * (1 - seg(t, 250, 600))
      };
    }),
    /* ------------------------------------------------------------- waiting */
    expr("waiting-spin", "Waiting \xB7 spin", "Waiting", "The whole cloud turns on its axis", 0, (t) => ({
      eyeL: "open",
      eyeR: "open",
      mouth: "tiny",
      spin: t / 2600 * TAU,
      sy: 1 + Math.sin(t / 640) * 0.015
    }), true),
    expr("waiting-wrap", "Waiting \xB7 wrap", "Waiting", "Eyes wrap around the edge and back", 0, (t) => {
      const p = t % 1900 / 1900;
      const wrap = Math.sin(p * Math.PI * 2);
      return {
        eyeL: "open",
        eyeR: "open",
        mouth: "tiny",
        ex: px(wrap * 7),
        sx: 1 + wrap * 0.02
      };
    }, true),
    expr("waiting-wave", "Waiting \xB7 wave", "Waiting", "Eyes bob in turn while the puffs wiggle", 0, (t) => ({
      eyeL: "open",
      eyeR: "open",
      mouth: "tiny",
      ey: px(Math.sin(t / 380) * 2),
      eyR: px(Math.sin(t / 380 + Math.PI) * 2),
      sy: 1 + Math.sin(t / 380) * 0.02
    }), true),
    expr("waiting-bloom", "Waiting \xB7 bloom", "Waiting", "Crossed ovals breathe like a flower", 0, (t) => ({
      eyeL: "cross",
      eyeR: "cross",
      mouth: "tiny",
      sx: 1 + Math.sin(t / 900) * 0.06,
      sy: 0.94 + Math.sin(t / 900) * 0.08,
      rot: Math.sin(t / 1800) * 2
    }), true),
    expr("waiting-cross", "Waiting \xB7 cross", "Waiting", "Crossed ovals swap slim and full", 0, (t) => {
      const swap = Math.floor(t / 650) % 2 === 0;
      return {
        eyeL: swap ? "cross" : "x",
        eyeR: swap ? "x" : "cross",
        mouth: "pout",
        ex: swap ? 2 : -2,
        ey: swap ? -2 : 2,
        spin: swap ? 0 : Math.PI * 0.08
      };
    }, true),
    expr("shape-wait", "Waiting \xB7 shape", "Waiting", "Eyes merge into one shape, circle to square", 0, (t) => {
      const round = Math.floor(t / 900) % 2 === 0;
      return {
        merge: round ? "circle" : "square",
        mouth: "tiny",
        sx: round ? 1 : 1.08,
        sy: round ? 1 : 0.94
      };
    }, true),
    /* -------------------------------------------------------- conversation */
    expr("input", "Input", "Conversation", "Eyes become blinking text cursors", 0, (t) => {
      const on = t % 1e3 < 560;
      return {
        eyeL: on ? "bar" : "closed",
        eyeR: on ? "bar" : "closed",
        mouth: "tiny"
      };
    }, true),
    expr("listening", "Listening", "Conversation", "One big eye swells, leaning in", 0, (t) => {
      const swell = 1 + Math.sin(t / 520) * 0.09;
      return {
        merge: "circle",
        mouth: "openO",
        sx: swell,
        sy: swell,
        hy: 3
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
        sy: 1 + Math.sin(t / 170) * 0.03
      };
    }, true),
    expr("think", "Think", "Conversation", "Eyes up and away, head tilting", 2200, (t) => ({
      eyeL: "half",
      eyeR: "half",
      mouth: "tiny",
      ex: px(lerp(3, -3, easeInOut(seg(t, 200, 1600)))),
      ey: -3,
      rot: lerp(0, -3, easeOut(seg(t, 0, 900))),
      hy: -1
    })),
    expr("ponder", "Ponder", "Conversation", "Down, side to side, then up again", 2900, (t) => ({
      eyeL: "droop",
      eyeR: "droop",
      mouth: "waver",
      ey: t < 1300 ? 3 : -2,
      ex: px(Math.sin(seg(t, 200, 2300) * TAU) * 3),
      hy: t < 1300 ? 4 : -2,
      sy: t < 1300 ? 0.97 : 1
    })),
    /* ------------------------------------------------------------ feedback */
    expr("affirm", "Affirm", "Feedback", "A nod: eyes blink shut on the dip", 950, (t) => {
      const nod = pulse(t, 0, 780);
      return {
        eyeL: nod > 0.55 ? "closed" : "open",
        eyeR: nod > 0.55 ? "closed" : "open",
        mouth: "neutral",
        hy: 8 * nod,
        sy: 1 - 0.04 * nod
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
        sx: 1 - 0.05 * hop + 0.04 * pulse(t, 780, 320)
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
        rot: -2 * sag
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
      sx: 0.97
    })),
    expr("inspect", "Inspect", "Feedback", "Narrow line eyes, leaning right in", 2e3, (t) => ({
      eyeL: "narrow",
      eyeR: "narrow",
      mouth: "flat",
      ey: px(Math.sin(seg(t, 0, 1800) * Math.PI) * 2.4 - 0.5),
      hy: 3,
      sx: 1.04,
      sy: 0.99
    })),
    expr("observe", "Observe", "Feedback", "Wide eyes, leans in and looks around", 1900, (t) => ({
      eyeL: "wide",
      eyeR: "wide",
      mouth: "openO",
      ex: px(lerp(-4, 4, easeInOut(seg(t, 150, 1500)))),
      sx: 1.07,
      sy: 1.05,
      hy: 2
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
        sx: 1 - 0.06 * jump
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
        sy: 1 - 0.08 * p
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
      dark: true
    })),
    expr("refuse", "Refuse", "Emotions", "Swings the whole body side to side, no", 1300, (t) => ({
      eyeL: "droop",
      eyeR: "droop",
      mouth: "flat",
      rot: Math.sin(t / 95) * 4.5 * (1 - seg(t, 850, 450)),
      hx: Math.sin(t / 95) * 3 * (1 - seg(t, 850, 450))
    })),
    expr("shake", "Shake", "Emotions", "Eyes look away first, body follows", 1500, (t) => ({
      eyeL: "squint",
      eyeR: "squint",
      mouth: "waver",
      ex: px(-6 * easeOut(seg(t, 0, 320)) * (1 - seg(t, 900, 500))),
      rot: -6 * easeOut(seg(t, 250, 550)) * (1 - seg(t, 950, 500)),
      spin: 0.05 * easeOut(seg(t, 250, 550)) * (1 - seg(t, 950, 500))
    })),
    expr("love", "Love", "Emotions", "Heart eyes, purring with joy", 2200, (t) => {
      const beat = Math.max(pulse(t, 0, 300), pulse(t, 440, 300), pulse(t, 1020, 260));
      return {
        eyeL: "heart",
        eyeR: "heart",
        mouth: "smile",
        sy: 1 + 0.1 * beat,
        sx: 1 + 0.05 * beat,
        hy: -2
      };
    }),
    expr("wink", "Wink", "Emotions", "One eye shut, big grin, tilted", 1300, () => ({
      eyeL: "open",
      eyeR: "closed",
      mouth: "grin",
      rot: -5,
      hx: -2,
      sy: 1.03
    })),
    expr("smug", "Smug", "Emotions", "Half-lidded, smirking, slow proud roll", 2100, (t) => ({
      eyeL: "half",
      eyeR: "half",
      mouth: "smirk",
      ex: px(2 + Math.sin(t / 700) * 1.5),
      ey: -2,
      rot: 3 + Math.sin(t / 900) * 1.5,
      hy: -1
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
        sx: 1 - 0.06 * hop + 0.06 * pulse(t, 900, 400)
      };
    }),
    expr("smug-bounce", "Smug bounce", "Play", "Two tilted hops, very pleased", 1900, (t) => ({
      eyeL: "happy",
      eyeR: "happy",
      mouth: "smirk",
      hy: -8 * Math.max(pulse(t, 0, 620), pulse(t, 820, 620)),
      rot: 5 * Math.sin(seg(t, 0, 1800) * TAU),
      sx: 1.02
    })),
    expr("dizzy", "Dizzy", "Play", "Eyes orbit backwards, body wobbles", 0, (t) => {
      const a = t / 780 * TAU;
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
        spin: Math.sin(t / 900) * 0.35
      };
    }, true),
    expr("random", "Random", "Play", "Slot-machine eyes, full body spin", 1900, (t) => {
      const step = Math.floor(t / 85);
      const shapes = ["open", "half", "dot", "cross", "bar", "happy", "wide"];
      return {
        eyeL: shapes[step % shapes.length],
        eyeR: shapes[(step + 3) % shapes.length],
        mouth: ["openO", "tiny", "openA"][step % 3],
        ex: px(step * 37 % 9 - 4),
        ey: px(step * 53 % 5 - 2),
        spin: easeInOut(seg(t, 0, 1200)) * TAU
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
        rot: Math.sin(t / 45) * 1.5 * jump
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
        rot: Math.sin(t / 700) * 2
      };
    }, true)
  ];
  var byName = Object.fromEntries(
    EXPRESSIONS.map((expression) => [expression.name, expression])
  );
  var GROUPS = [
    "Idle & states",
    "Waiting",
    "Conversation",
    "Feedback",
    "Emotions",
    "Play",
    "Reactions"
  ];
  function pathFromMask(rows, cell, ox, oy) {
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
  function maskSize(rows, cell) {
    const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
    return { w: cols * cell, h: rows.length * cell };
  }
  function centeredPath(rows, cell, cx, cy, bias = [0, 0]) {
    const { w, h } = maskSize(rows, cell);
    const ox = Math.round(cx - w / 2 + bias[0]);
    const oy = Math.round(cy - h / 2 + bias[1]);
    return pathFromMask(rows, cell, ox, oy);
  }
  var need = (set, name) => {
    const shape = set[name];
    if (!shape) throw new Error(`Unknown face shape: ${name}`);
    return shape;
  };
  function eyePath(av, shapeName, side, offset = [0, 0]) {
    const shape = need(EYE_SHAPES, shapeName);
    const rows = shape.mirror && side === "R" ? shape.rows.map((r) => r.split("").reverse().join("")) : shape.rows;
    const center = side === "L" ? av.eyes[0] : av.eyes[1];
    return centeredPath(rows, av.cell, center[0] + offset[0], center[1] + offset[1], shape.bias);
  }
  function mouthPath(av, shapeName) {
    const shape = need(MOUTH_SHAPES, shapeName);
    return centeredPath(shape.rows, av.cell, av.mouth[0], av.mouth[1], shape.bias);
  }
  function mergedPath(av, shapeName) {
    const shape = need(MERGED_SHAPES, shapeName);
    return centeredPath(shape.rows, av.cell, av.center[0], av.center[1], shape.bias);
  }
  function liveMood(message) {
    const last = message?.parts.at(-1);
    if (last?.kind === "reasoning" && last.state === "run") {
      return { expression: "think", label: "Thinking" };
    }
    if (last?.kind === "tool" && last.state === "run") {
      const byTool = {
        read: { expression: "inspect", label: "Reading" },
        glob: { expression: "inspect", label: "Looking" },
        grep: { expression: "inspect", label: "Searching" },
        semantic_search: { expression: "inspect", label: "Searching" },
        write: { expression: "waiting-spin", label: "Writing" },
        edit: { expression: "waiting-spin", label: "Editing" },
        deliver: { expression: "waiting-spin", label: "Building" },
        browser: { expression: "observe", label: "Browsing" },
        screen: { expression: "observe", label: "Looking at your screen" },
        mcp: { expression: "waiting-bloom", label: "Asking the server" },
        integrations: { expression: "waiting-bloom", label: "Asking the app" },
        git: { expression: "ponder", label: "Checking git" },
        terminal: { expression: "waiting-wave", label: "Running" },
        cli: { expression: "waiting-wave", label: "Running" },
        skill: { expression: "think", label: "Reading a skill" }
      };
      return byTool[last.tool] ?? { expression: "waiting-spin", label: "Working" };
    }
    if (last?.kind === "shell" && last.state === "run") {
      return { expression: "waiting-wave", label: "Running" };
    }
    if (last?.kind === "text" && last.text.trim()) {
      return { expression: "speaking", label: "Writing" };
    }
    return { expression: "think", label: "Thinking" };
  }
  function settledMood(message) {
    if (!message) return { expression: "idle", label: "Ready" };
    if (message.interrupted) return { expression: "wary", label: "Paused" };
    const failed = message.parts.some(
      (part) => part.kind === "tool" && part.state === "error" || part.kind === "shell" && part.state === "error"
    );
    if (failed) return { expression: "failure", label: "Needs a look" };
    return { expression: "success", label: "Done" };
  }
  var EXPRESSION_LABELS = Object.fromEntries(
    EXPRESSIONS.map((expression) => [expression.name, expression.label])
  );
  return __toCommonJS(mascot_exports);
})();
/* ==========================================================================
   The rig: the same drawing, the same motion.
   The data above is the app's own mascot module, bundled at build time. This
   half draws it, breathes, blinks, follows the pointer, and takes a poke.
   ========================================================================== */

(() => {
  const M = window.LantasMascot;
  if (!M) return;

  const { AVATARS, BUILT_IN_MASCOTS, byName } = M;
  const NS = "http://www.w3.org/2000/svg";
  const asks = (query) => (window.matchMedia ? window.matchMedia(query).matches : false);
  const reduced = asks("(prefers-reduced-motion: reduce)");

  const el = (name, attrs) => {
    const node = document.createElementNS(NS, name);
    if (attrs) {
      for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
    }
    return node;
  };

  /** Build the groups the app builds, and hand back their handles. */
  function structure(host, av, clipId) {
    const svg = el("svg", {
      viewBox: av.viewBox,
      class: "mascot-svg",
      role: "img",
      "aria-label": `Lantas ${av.name} mascot`,
    });
    const defs = el("defs");
    const clip = el("clipPath", { id: clipId });
    clip.appendChild(
      el("rect", {
        x: av.clip[0],
        y: av.clip[1],
        width: av.clip[2],
        height: av.clip[3],
      })
    );
    defs.appendChild(clip);

    const stage = el("g");
    const shadow = el("path", { class: "mascot-shadow", d: av.body });
    const turn = el("g");
    const body = el("path", { class: "mascot-body", d: av.body });
    const features = el("g", { "clip-path": `url(#${clipId})` });
    const eyeL = el("g");
    const eyeLPath = el("path", { class: "mascot-ink" });
    eyeL.appendChild(eyeLPath);
    const eyeR = el("g");
    const eyeRPath = el("path", { class: "mascot-ink" });
    eyeR.appendChild(eyeRPath);
    const merged = el("path", { class: "mascot-ink", opacity: "0" });
    const mouth = el("path", { class: "mascot-ink" });

    features.append(eyeL, eyeR, merged);
    turn.append(body, features, mouth);
    stage.append(shadow, turn);
    svg.append(defs, stage);
    host.appendChild(svg);

    if (av.colors) {
      host.style.setProperty("--mascot-body", av.colors.body);
      host.style.setProperty("--mascot-ink", av.colors.ink);
      host.style.setProperty("--mascot-shadow", av.colors.shadow);
    } else {
      host.style.removeProperty("--mascot-body");
      host.style.removeProperty("--mascot-ink");
      host.style.removeProperty("--mascot-shadow");
    }

    return { svg, stage, turn, body, shadow, features, eyeL, eyeLPath, eyeR, eyeRPath, merged, mouth };
  }

  /** One still frame, for the gallery. */
  function drawStill(host, av, index) {
    host.textContent = "";
    const rig = structure(host, av, `av-still-${index}`);
    const pose = byName.idle.frame(0) || {};
    rig.eyeLPath.setAttribute("d", M.eyePath(av, pose.eyeL || "open", "L"));
    rig.eyeRPath.setAttribute("d", M.eyePath(av, pose.eyeR || pose.eyeL || "open", "R"));
    rig.mouth.setAttribute("d", M.mouthPath(av, pose.mouth || "neutral"));
    rig.eyeL.setAttribute("transform", `translate(${Math.round(pose.ex || 0)} ${Math.round(pose.ey || 0)})`);
    rig.eyeR.setAttribute(
      "transform",
      `translate(${Math.round(pose.exR ?? pose.ex ?? 0)} ${Math.round(pose.eyR ?? pose.ey ?? 0)})`
    );
  }

  /** The stage: one avatar, alive. */
  function createRig(host, av, onChange) {
    host.textContent = "";
    const rig = structure(host, av, "av-stage-clip");

    let current = byName.idle;
    let startedAt = performance.now();
    let lastInteraction = startedAt;
    let blinkAt = startedAt + 2200;
    let blinkUntil = 0;
    let raf = 0;
    let alive = true;
    let pokes = [];
    const rub = { lastX: null, dir: 0, flips: 0, last: 0 };
    const cur = { ex: 0, ey: 0, exR: 0, eyR: 0, hx: 0, hy: 0, rot: 0, sx: 1, sy: 1 };
    const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
    const paths = {};
    let rect = rig.svg.getBoundingClientRect();
    let rectAt = 0;

    const measure = (now) => {
      if (now - rectAt < 500) return;
      rect = rig.svg.getBoundingClientRect();
      rectAt = now;
    };

    const setPath = (node, key, d) => {
      if (paths[key] === d) return;
      paths[key] = d;
      node.setAttribute("d", d);
    };

    const announce = () => {
      host.setAttribute("aria-label", `Poke the ${av.name} avatar. Now ${current.label}.`);
      if (onChange) onChange(current.name);
    };

    const play = (name) => {
      current = byName[name] || byName.idle;
      startedAt = performance.now();
      announce();
    };

    /* pointer: gaze, wake, pet */
    const onGaze = (event) => {
      if (reduced) return;
      measure(performance.now());
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      gaze.tx = Math.max(-1, Math.min(1, (event.clientX - cx) / Math.max(rect.width * 1.1, 260)));
      gaze.ty = Math.max(-1, Math.min(1, (event.clientY - cy) / Math.max(rect.height * 1.1, 260)));
      lastInteraction = performance.now();
    };

    const onPet = (event) => {
      const now = performance.now();
      measure(now);
      const inside =
        event.clientX > rect.left &&
        event.clientX < rect.right &&
        event.clientY > rect.top &&
        event.clientY < rect.bottom;
      if (!inside) {
        rub.lastX = null;
        rub.flips = 0;
        return;
      }
      lastInteraction = now;
      if (rub.lastX === null) {
        rub.lastX = event.clientX;
        return;
      }
      const dx = event.clientX - rub.lastX;
      if (Math.abs(dx) < 3) return;
      rub.lastX = event.clientX;
      const dir = Math.sign(dx);
      if (dir !== rub.dir) {
        if (now - rub.last < 520) rub.flips += 1;
        rub.last = now;
        rub.dir = dir;
      }
      if (now - rub.last > 700) rub.flips = 0;
      if (rub.flips >= 4 && current.name !== "pet") {
        rub.flips = 0;
        play("pet");
      }
    };

    const poke = () => {
      const now = performance.now();
      lastInteraction = now;
      if (current.name === "sleep" || current.name === "bored") play("wake");
      pokes = pokes.filter((at) => now - at < 2200);
      pokes.push(now);
      if (pokes.length >= 4) {
        pokes = [];
        play("angry");
      } else {
        play("poke");
      }
    };

    const onPoke = (event) => {
      event.preventDefault();
      poke();
    };

    const onKey = (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      poke();
    };

    const onWake = () => {
      lastInteraction = performance.now();
      if (current.name === "sleep" || current.name === "bored") play("wake");
    };

    host.setAttribute("role", "button");
    host.setAttribute("tabindex", "0");
    host.setAttribute("aria-label", `Poke the ${av.name} avatar`);
    rig.svg.setAttribute("aria-hidden", "true");
    rig.svg.removeAttribute("role");
    rig.svg.addEventListener("pointerdown", onPoke);
    rig.svg.addEventListener("pointerenter", onWake);
    host.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onGaze, { passive: true });
    window.addEventListener("pointermove", onPet, { passive: true });

    /* the frame */
    const render = (now) => {
      if (!alive) return;
      measure(now);

      if (!current.loop && current.dur && now - startedAt > current.dur + 320) play("idle");

      if (!reduced) {
        const quiet = now - lastInteraction;
        if (quiet > 180000 && current.name !== "sleep") play("sleep");
        else if (quiet > 45000 && current.name === "idle") play("bored");
      }

      const elapsed = reduced ? 0 : now - startedAt;
      const pose = current.frame(elapsed) || {};
      const fx = !reduced ? gaze.x * 2.6 : 0;
      const fy = !reduced ? gaze.y * 2 : 0;
      const baseEx = pose.ex || 0;
      const baseEy = pose.ey || 0;
      const target = {
        ex: baseEx + fx,
        ey: baseEy + fy,
        exR: (pose.exR ?? baseEx) + fx,
        eyR: (pose.eyR ?? baseEy) + fy,
        hx: (pose.hx || 0) + (!reduced ? gaze.x * 6 : 0),
        hy: (pose.hy || 0) + (!reduced ? gaze.y * 4 : 0),
        rot: (pose.rot || 0) + (!reduced ? gaze.x * 1.8 : 0),
        sx: pose.sx ?? 1,
        sy: pose.sy ?? 1,
      };
      for (const key of Object.keys(cur)) {
        const rate = key === "sx" || key === "sy" ? 0.3 : 0.22;
        cur[key] += (target[key] - cur[key]) * rate;
      }
      if (!reduced) {
        gaze.x += (gaze.tx - gaze.x) * 0.14;
        gaze.y += (gaze.ty - gaze.y) * 0.14;
        if (now > blinkAt) {
          blinkUntil = now + 130;
          blinkAt = now + 2600 + Math.random() * 3000;
        }
      }
      const blinking = !reduced && now < blinkUntil;

      const spin = pose.spin || 0;
      const cos = Math.cos(spin);
      const back = cos < 0;
      const width = Math.max(0.055, Math.abs(cos));
      const pivotX = av.pivot[0];
      const pivotY = av.pivot[1];
      const hx = Math.round(cur.hx);
      const hy = Math.round(cur.hy);

      rig.stage.setAttribute(
        "transform",
        `translate(${hx} ${hy}) translate(${pivotX} ${pivotY}) rotate(${cur.rot.toFixed(2)}) scale(${(width * cur.sx).toFixed(3)} ${cur.sy.toFixed(3)}) translate(${-pivotX} ${-pivotY})`
      );

      rig.body.style.filter = `brightness(${(0.72 + 0.28 * width).toFixed(3)})`;
      rig.shadow.setAttribute("opacity", (0.85 * (0.25 + 0.75 * width)).toFixed(3));
      rig.shadow.setAttribute(
        "transform",
        `translate(${back ? -av.shadow[0] : av.shadow[0]} ${av.shadow[1]})`
      );

      const mergeShape = pose.merge || null;
      const eyeLName = pose.eyeL || "open";
      const eyeRName = pose.eyeR || eyeLName;
      const canBlink =
        !mergeShape && ["open", "wide", "shocked", "half", "squint", "droop"].includes(eyeLName);
      const shownL = blinking && canBlink ? "closed" : eyeLName;
      const shownR =
        blinking && canBlink && ["open", "wide", "half", "squint", "droop"].includes(eyeRName)
          ? "closed"
          : eyeRName;

      const featuresOn = !back && width > 0.3;
      rig.features.setAttribute("opacity", featuresOn ? "1" : "0");
      rig.mouth.style.opacity = featuresOn ? "1" : "0";

      if (mergeShape) {
        rig.eyeL.style.opacity = "0";
        rig.eyeR.style.opacity = "0";
        rig.merged.style.opacity = "1";
        setPath(rig.merged, "merged", M.mergedPath(av, mergeShape));
      } else {
        rig.merged.style.opacity = "0";
        rig.eyeL.style.opacity = "1";
        rig.eyeR.style.opacity = "1";
        rig.eyeL.setAttribute("transform", `translate(${Math.round(cur.ex)} ${Math.round(cur.ey)})`);
        rig.eyeR.setAttribute("transform", `translate(${Math.round(cur.exR)} ${Math.round(cur.eyR)})`);
        setPath(rig.eyeLPath, "L", M.eyePath(av, shownL, "L"));
        setPath(rig.eyeRPath, "R", M.eyePath(av, shownR, "R"));
      }

      setPath(rig.mouth, "mouth", M.mouthPath(av, pose.mouth || "neutral"));

      raf = requestAnimationFrame(render);
    };

    announce();
    raf = requestAnimationFrame(render);

    return {
      play,
      dispose() {
        alive = false;
        cancelAnimationFrame(raf);
        rig.svg.removeEventListener("pointerdown", onPoke);
        rig.svg.removeEventListener("pointerenter", onWake);
        host.removeEventListener("keydown", onKey);
        window.removeEventListener("pointermove", onGaze);
        window.removeEventListener("pointermove", onPet);
        host.textContent = "";
        host.removeAttribute("tabindex");
        host.removeAttribute("role");
        host.removeAttribute("aria-label");
      },
    };
  }

  /* ------------------------------------------------------------------ page */

  const stageHost = document.querySelector("[data-avatar-stage]");
  const gallery = document.querySelector("[data-avatar-gallery]");
  const nameNode = document.querySelector("[data-avatar-name]");
  const blurbNode = document.querySelector("[data-avatar-blurb]");
  const moodHost = document.querySelector("[data-avatar-moods]");
  const moodLabel = document.querySelector("[data-avatar-mood]");
  if (!stageHost || !gallery || !moodHost) return;

  const MOODS = [
    ["idle", "Idle"],
    ["think", "Think"],
    ["speaking", "Speaking"],
    ["waiting-spin", "Working"],
    ["success", "Success"],
    ["wink", "Wink"],
    ["love", "Love"],
    ["surprise", "Surprise"],
    ["angry", "Angry"],
    ["bored", "Bored"],
    ["sleep", "Sleep"],
  ];

  let selected = "cloud";
  let rig = null;

  const blurbOf = (id) => {
    const found = BUILT_IN_MASCOTS.find((item) => item.id === id);
    return found ? found.blurb : "";
  };

  const setMood = (name) => {
    if (!rig) return;
    rig.play(name);
    for (const button of moodHost.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.mood === name));
    }
  };

  const select = (id) => {
    const av = AVATARS[id];
    if (!av) return;
    selected = id;
    if (rig) rig.dispose();
    rig = createRig(stageHost, av, (mood) => {
      if (moodLabel) moodLabel.textContent = byName[mood] ? byName[mood].label : "Idle";
      for (const button of moodHost.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String(button.dataset.mood === mood));
      }
    });
    if (nameNode) nameNode.textContent = av.name;
    if (blurbNode) blurbNode.textContent = blurbOf(id);
    for (const button of gallery.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.avatar === id));
    }
    if (history.replaceState) history.replaceState(null, "", `#${id}`);
    setMood("idle");
  };

  /* gallery */
  BUILT_IN_MASCOTS.forEach((item, index) => {
    const av = AVATARS[item.id];
    if (!av) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.avatar = item.id;
    button.setAttribute("aria-pressed", "false");
    button.className = "av-card";
    const figure = document.createElement("span");
    figure.className = "av-card-figure mascot";
    figure.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.className = "av-card-text";
    const name = document.createElement("b");
    name.textContent = item.name;
    const blurb = document.createElement("small");
    blurb.textContent = item.blurb;
    text.append(name, blurb);
    button.append(figure, text);
    button.addEventListener("click", () => select(item.id));
    gallery.appendChild(button);
    drawStill(figure, av, index);
  });

  /* moods */
  MOODS.forEach(([id, label]) => {
    if (!byName[id]) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "av-mood";
    button.dataset.mood = id;
    button.textContent = label;
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => setMood(id));
    moodHost.appendChild(button);
  });

  const fromHash = location.hash.replace("#", "");
  select(AVATARS[fromHash] ? fromHash : "cloud");

  window.addEventListener("hashchange", () => {
    const id = location.hash.replace("#", "");
    if (id !== selected && AVATARS[id]) select(id);
  });
})();
