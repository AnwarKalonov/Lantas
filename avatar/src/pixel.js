// Pixel-grid helpers: every face part is authored as an ASCII mask and rasterised
// into crisp rectangles, so the avatar keeps the mascot's 8px pixel language in
// every expression instead of drifting into smooth vector shapes.

export function pathFromMask(rows, cell, ox, oy) {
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

export function maskSize(rows, cell) {
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  return { w: cols * cell, h: rows.length * cell };
}

/** Place a mask so its centre sits on (cx, cy), plus an optional pixel bias. */
export function centeredPath(rows, cell, cx, cy, bias = [0, 0]) {
  const { w, h } = maskSize(rows, cell);
  const ox = Math.round(cx - w / 2 + bias[0]);
  const oy = Math.round(cy - h / 2 + bias[1]);
  return pathFromMask(rows, cell, ox, oy);
}

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const seg = (t, start, dur) => clamp((t - start) / dur, 0, 1);
/** 0 → 1 → 0 over a window. */
export const pulse = (t, start, dur) => {
  const p = seg(t, start, dur);
  return Math.sin(p * Math.PI);
};
