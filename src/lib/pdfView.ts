/**
 * Small geometry and text-search helpers for the PDF viewer. Pure functions so
 * the viewer's scroll math stays predictable and testable without a DOM.
 */

export interface PageSize {
  width: number;
  height: number;
}

export interface PdfMatch {
  page: number;
  /** Character offset in the page's renderable text. */
  start: number;
  end: number;
}

/** Zoom levels relative to fit-to-width. 1 is fit width. */
export const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

const LETTER: PageSize = { width: 612, height: 792 };

const real = (value: number) => Number.isFinite(value) && value > 0;

/** A page's size in points. A damaged file that reports zero or NaN is drawn as US Letter. */
export function usablePageSize(width: number, height: number): PageSize {
  return real(width) && real(height) ? { width, height } : { ...LETTER };
}

/** The scale that fits a page of `pageWidth` points into `roomWidth` pixels. */
export function fitToWidth(roomWidth: number, pageWidth: number): number {
  return real(roomWidth) && real(pageWidth) ? roomWidth / pageWidth : 1;
}

/**
 * Where each page starts, in pixels, when page `n` is `heights[n - 1] * scale`
 * tall and pages sit `gap` pixels apart. The array has one extra entry: the
 * offset where a page after the last one would start.
 */
export function pageTops(heights: ArrayLike<number>, scale: number, gap: number): Float64Array {
  const tops = new Float64Array(heights.length + 1);
  for (let index = 0; index < heights.length; index += 1) {
    const height = Number.isFinite(heights[index]) && heights[index]! > 0 ? heights[index]! : LETTER.height;
    tops[index + 1] = tops[index]! + Math.floor(height * scale) + gap;
  }
  return tops;
}

/** The 1-based page that `offset` falls in, given `tops` from `pageTops`. */
export function pageAt(tops: Float64Array, offset: number): number {
  if (tops.length < 2) return 1;
  let low = 0;
  let high = tops.length - 2;
  const target = Math.max(0, offset);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (tops[middle]! <= target) low = middle;
    else high = middle - 1;
  }
  return Math.min(tops.length - 1, low + 1);
}

/**
 * The page a third of the way down the view, and the first and last page within
 * `margin` pixels of the viewport (all 1-based).
 */
export function pagesInView(
  top: number,
  height: number,
  tops: Float64Array,
  margin: number,
): { current: number; first: number; last: number } {
  const count = Math.max(0, tops.length - 1);
  if (count === 0) return { current: 1, first: 1, last: 0 };
  const current = pageAt(tops, top + height / 3);
  const first = Math.min(count, Math.max(1, pageAt(tops, top - margin)));
  const last = Math.min(count, Math.max(1, pageAt(tops, top + height + margin)));
  return { current, first, last: Math.max(first, last) };
}

/**
 * Case-folds text while keeping a map from every folded character back to its
 * offset in the original string, so a match found in folded text highlights
 * the right characters in the page.
 */
export function foldCase(text: string): { folded: string; origin: Uint32Array } {
  const parts: string[] = [];
  const origin: number[] = [];
  let at = 0;
  for (const char of text) {
    const lower = char.toLocaleLowerCase();
    parts.push(lower);
    for (let unit = 0; unit < lower.length; unit += 1) origin.push(at);
    at += char.length;
  }
  origin.push(text.length);
  return { folded: parts.join(""), origin: Uint32Array.from(origin) };
}

/** Every case-insensitive occurrence of `query` in one page's text. */
export function findAllMatches(
  text: string,
  query: string,
  page: number,
  limit = 500,
): PdfMatch[] {
  const wanted = query.trim().toLocaleLowerCase();
  if (!wanted || !text || limit <= 0) return [];
  const { folded, origin } = foldCase(text);
  const found: PdfMatch[] = [];
  let from = 0;
  while (found.length < limit) {
    const index = folded.indexOf(wanted, from);
    if (index === -1) break;
    const start = origin[index] ?? 0;
    const end = origin[index + wanted.length] ?? text.length;
    if (end > start) found.push({ page, start, end });
    from = index + Math.max(1, wanted.length);
  }
  return found;
}

/**
 * Multiplies two PDF transformation matrices, the same way pdf.js's
 * `Util.transform` does: the result applies `m2` first, then `m1`.
 */
export function composeTransform(m1: ArrayLike<number>, m2: ArrayLike<number>): number[] {
  return [
    m1[0]! * m2[0]! + m1[2]! * m2[1]!,
    m1[1]! * m2[0]! + m1[3]! * m2[1]!,
    m1[0]! * m2[2]! + m1[2]! * m2[3]!,
    m1[1]! * m2[2]! + m1[3]! * m2[3]!,
    m1[0]! * m2[4]! + m1[2]! * m2[5]! + m1[4]!,
    m1[1]! * m2[4]! + m1[3]! * m2[5]! + m1[5]!,
  ];
}
