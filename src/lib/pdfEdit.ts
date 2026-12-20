import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  StandardFonts,
  degrees,
  rgb,
  type RGB,
} from "pdf-lib";
import { sanitizeWinAnsi } from "./pdfLayout";

/**
 * Real PDF editing for Lantas.
 *
 * The page operations follow the same split GenOffice uses (Apache-2.0):
 * pdf-lib handles assembly — merge, split, rotate, delete, reorder, blank
 * pages, metadata, text and watermark stamps — while rendering a new document
 * happens in `pdfLayout.ts`. Nothing here needs a server or a native binary.
 */

export interface PdfPageSize {
  width: number;
  height: number;
  rotation: number;
}

export interface PdfInfo {
  pages: number;
  title: string | null;
  author: string | null;
  subject: string | null;
  creator: string | null;
  producer: string | null;
  keywords: string[];
  encrypted: boolean;
  pageSizes: PdfPageSize[];
}

export interface PdfEditContext {
  /** Reads another PDF (workspace-relative or absolute) for merge operations. */
  loadFile?: (path: string) => Promise<Uint8Array | null>;
}

export interface PdfEditResult {
  bytes: Uint8Array;
  summary: string;
  info: PdfInfo;
}

const PAGE_SIZES: Record<string, [number, number]> = {
  letter: [612, 792],
  a4: [595.28, 841.89],
  legal: [612, 1008],
  a3: [841.89, 1190.55],
  a5: [419.53, 595.28],
  tabloid: [792, 1224],
};

const NAMED_COLORS: Record<string, RGB> = {
  black: rgb(0, 0, 0),
  white: rgb(1, 1, 1),
  gray: rgb(0.42, 0.45, 0.5),
  grey: rgb(0.42, 0.45, 0.5),
  red: rgb(0.8, 0.23, 0.2),
  blue: rgb(0.25, 0.44, 0.82),
  green: rgb(0.2, 0.55, 0.35),
  orange: rgb(0.86, 0.5, 0.16),
  navy: rgb(0.12, 0.2, 0.38),
};

function parseColor(value: unknown, fallback: RGB): RGB {
  if (value === undefined || value === null || value === "") return fallback;
  if (Array.isArray(value) && value.length >= 3) {
    const numbers = value.slice(0, 3).map(Number);
    if (numbers.every((number) => Number.isFinite(number))) {
      const scale = numbers.some((number) => number > 1) ? 255 : 1;
      return rgb(numbers[0] / scale, numbers[1] / scale, numbers[2] / scale);
    }
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const r = Number(record.r);
    const g = Number(record.g);
    const b = Number(record.b);
    if ([r, g, b].every(Number.isFinite)) {
      const scale = [r, g, b].some((number) => number > 1) ? 255 : 1;
      return rgb(r / scale, g / scale, b / scale);
    }
  }
  if (typeof value === "string") {
    const raw = value.trim().toLowerCase();
    if (NAMED_COLORS[raw]) return NAMED_COLORS[raw];
    const hex = raw.replace(/^#/, "");
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return rgb(
        Number.parseInt(hex[0] + hex[0], 16) / 255,
        Number.parseInt(hex[1] + hex[1], 16) / 255,
        Number.parseInt(hex[2] + hex[2], 16) / 255,
      );
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return rgb(
        Number.parseInt(hex.slice(0, 2), 16) / 255,
        Number.parseInt(hex.slice(2, 4), 16) / 255,
        Number.parseInt(hex.slice(4, 6), 16) / 255,
      );
    }
  }
  return fallback;
}

function parsePageSize(value: unknown): [number, number] | null {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value) && value.length >= 2) {
    const width = Number(value[0]);
    const height = Number(value[1]);
    if (width > 36 && height > 36) return [width, height];
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const width = Number(record.width ?? record.w);
    const height = Number(record.height ?? record.h);
    if (width > 36 && height > 36) return [width, height];
    return null;
  }
  if (typeof value === "string") {
    const raw = value.trim().toLowerCase();
    if (PAGE_SIZES[raw]) return PAGE_SIZES[raw];
    const match = /^([\d.]+)\s*[x×,]\s*([\d.]+)$/.exec(raw);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      if (width > 36 && height > 36) return [width, height];
    }
  }
  return null;
}

/** Turns 1-based page numbers, ranges ("2-4,7") or "all" into sorted 0-based indices. */
export function parsePageSpec(spec: unknown, count: number, label = "pages"): number[] {
  if (count <= 0) return [];
  const out = new Set<number>();
  const addOne = (raw: number) => {
    if (!Number.isFinite(raw) || raw < 1 || raw > count) {
      throw new Error(`Page ${raw} is outside 1-${count} for ${label}.`);
    }
    out.add(Math.round(raw) - 1);
  };
  const addRange = (raw: string) => {
    const value = raw.trim().toLowerCase();
    if (!value || value === "all" || value === "*") {
      for (let index = 0; index < count; index += 1) out.add(index);
      return;
    }
    if (value === "last") {
      out.add(count - 1);
      return;
    }
    const match = /^(\d+)\s*(?:-|–|to)\s*(\d+)$/.exec(value);
    if (match) {
      let start = Number(match[1]);
      let end = Number(match[2]);
      if (start > end) [start, end] = [end, start];
      for (let page = start; page <= end; page += 1) addOne(page);
      return;
    }
    if (/^\d+$/.test(value)) {
      addOne(Number(value));
      return;
    }
    throw new Error(`Could not read page "${raw}". Use numbers like 1, "2-4" or "all".`);
  };

  if (spec === undefined || spec === null || spec === "" || spec === "all" || spec === "*") {
    for (let index = 0; index < count; index += 1) out.add(index);
    return Array.from(out).sort((a, b) => a - b);
  }
  if (typeof spec === "number") {
    addOne(spec);
    return Array.from(out).sort((a, b) => a - b);
  }
  if (typeof spec === "string") {
    for (const part of spec.split(",")) addRange(part);
    if (!out.size) throw new Error(`No ${label} matched "${spec}".`);
    return Array.from(out).sort((a, b) => a - b);
  }
  if (Array.isArray(spec)) {
    for (const entry of spec) {
      if (typeof entry === "number") addOne(entry);
      else if (typeof entry === "string") {
        for (const part of entry.split(",")) addRange(part);
      } else {
        throw new Error(`Could not read page entry ${JSON.stringify(entry)}.`);
      }
    }
    return Array.from(out).sort((a, b) => a - b);
  }
  throw new Error("pages must be a number, a range like \"1-3\", or an array of page numbers.");
}

function formatPageList(indices: number[]): string {
  if (!indices.length) return "";
  const sorted = indices.slice().sort((a, b) => a - b).map((index) => index + 1);
  // Collapse consecutive runs: 1,2,3,5 -> 1-3, 5
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let index = 1; index <= sorted.length; index += 1) {
    const value = sorted[index];
    if (value !== prev + 1) {
      parts.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = value;
    }
    prev = value;
  }
  return parts.join(", ");
}

async function readInfo(doc: PDFDocument): Promise<PdfInfo> {
  return {
    pages: doc.getPageCount(),
    title: doc.getTitle() ?? null,
    author: doc.getAuthor() ?? null,
    subject: doc.getSubject() ?? null,
    creator: doc.getCreator() ?? null,
    producer: doc.getProducer() ?? null,
    keywords: (doc.getKeywords() ?? "")
      .split(/[,;]/)
      .map((entry) => entry.trim())
      .filter(Boolean),
    encrypted: doc.isEncrypted,
    pageSizes: doc.getPages().map((page) => ({
      width: Math.round(page.getWidth() * 100) / 100,
      height: Math.round(page.getHeight() * 100) / 100,
      rotation: page.getRotation().angle,
    })),
  };
}

async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`This file is not a readable PDF (${detail}).`);
  }
}

function copyMetadata(from: PDFDocument, to: PDFDocument) {
  const title = from.getTitle();
  const author = from.getAuthor();
  const subject = from.getSubject();
  const creator = from.getCreator();
  const producer = from.getProducer();
  const keywords = from.getKeywords();
  if (title) to.setTitle(title);
  if (author) to.setAuthor(author);
  if (subject) to.setSubject(subject);
  if (creator) to.setCreator(creator);
  if (producer) to.setProducer(producer);
  if (keywords) {
    const list = keywords
      .split(/[,;]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (list.length) to.setKeywords(list);
  }
}

/** Reads page count, sizes and metadata without changing anything. */
export async function pdfInfo(bytes: Uint8Array): Promise<PdfInfo> {
  const doc = await loadPdf(bytes);
  return readInfo(doc);
}

type FontKind = "helvetica" | "times" | "courier";

interface FontCache {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}

async function embedFonts(doc: PDFDocument, kind: FontKind): Promise<FontCache> {
  if (kind === "times") {
    const [regular, bold, italic, boldItalic] = await Promise.all([
      doc.embedFont(StandardFonts.TimesRoman),
      doc.embedFont(StandardFonts.TimesRomanBold),
      doc.embedFont(StandardFonts.TimesRomanItalic),
      doc.embedFont(StandardFonts.TimesRomanBoldItalic),
    ]);
    return { regular, bold, italic, boldItalic };
  }
  if (kind === "courier") {
    const [regular, bold, italic, boldItalic] = await Promise.all([
      doc.embedFont(StandardFonts.Courier),
      doc.embedFont(StandardFonts.CourierBold),
      doc.embedFont(StandardFonts.CourierOblique),
      doc.embedFont(StandardFonts.CourierBoldOblique),
    ]);
    return { regular, bold, italic, boldItalic };
  }
  const [regular, bold, italic, boldItalic] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.HelveticaOblique),
    doc.embedFont(StandardFonts.HelveticaBoldOblique),
  ]);
  return { regular, bold, italic, boldItalic };
}

function fontKind(value: unknown): FontKind {
  const raw = String(value ?? "helvetica").toLowerCase();
  if (raw === "times" || raw.includes("serif") && !raw.includes("sans")) return "times";
  if (raw === "courier" || raw === "mono" || raw === "monospace") return "courier";
  return "helvetica";
}

function pickFont(fonts: FontCache, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return fonts.boldItalic;
  if (bold) return fonts.bold;
  if (italic) return fonts.italic;
  return fonts.regular;
}

function wrapPlainText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (!line || font.widthOfTextAtSize(test, size) <= maxWidth) {
        line = test;
        continue;
      }
      out.push(line);
      line = word;
      while (line && font.widthOfTextAtSize(line, size) > maxWidth && line.length > 1) {
        let fit = 1;
        while (fit < line.length && font.widthOfTextAtSize(line.slice(0, fit + 1), size) <= maxWidth) {
          fit += 1;
        }
        out.push(line.slice(0, fit));
        line = line.slice(fit);
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [""];
}

interface Position {
  x: number;
  top: number;
  align: "left" | "center" | "right";
}

function resolveTextPosition(
  args: Record<string, unknown>,
  page: PDFPage,
  lines: string[],
  size: number,
  lineHeight: number,
): Position {
  const pageW = page.getWidth();
  const pageH = page.getHeight();
  const totalHeight = lines.length * lineHeight;
  const margin = Number.isFinite(Number(args.margin)) ? Number(args.margin) : 36;
  const preset = String(args.position ?? args.place ?? "").toLowerCase().replace(/[\s_]+/g, "-");
  const rawX = Number(args.x);
  const rawY = Number(args.y);

  if (!preset && (Number.isFinite(rawX) || Number.isFinite(rawY))) {
    const bottomUp =
      args.from === "bottom" || args.origin === "bottom-left" || args.coordinates === "bottom-left";
    const alignRaw = String(args.align ?? "left").toLowerCase();
    const align = alignRaw === "center" ? "center" : alignRaw === "right" ? "right" : "left";
    const y = Number.isFinite(rawY) ? rawY : margin;
    return {
      x: Number.isFinite(rawX) ? rawX : margin,
      top: bottomUp ? pageH - y - size * 0.82 : y,
      align,
    };
  }

  let vertical = "top";
  let horizontal = "left";
  if (preset === "center" || preset === "middle" || preset === "centre") {
    return { x: pageW / 2, top: (pageH - totalHeight) / 2, align: "center" };
  }
  if (preset) {
    for (const part of preset.split("-")) {
      if (["top", "bottom", "left", "right", "center"].includes(part)) {
        if (part === "top" || part === "bottom") vertical = part;
        else horizontal = part;
      }
    }
  }

  if (vertical === "bottom") {
    // Keep stamps clear of the usual footer line when the caller names a corner.
    const bottomMargin = Number.isFinite(Number(args.margin)) ? Number(args.margin) : Math.max(margin, 54);
    const align = horizontal === "right" ? "right" : horizontal === "center" ? "center" : "left";
    const x = horizontal === "right" ? pageW - bottomMargin : horizontal === "center" ? pageW / 2 : bottomMargin;
    return { x, top: pageH - bottomMargin - totalHeight, align };
  }
  const align = horizontal === "right" ? "right" : horizontal === "center" ? "center" : "left";
  const x = horizontal === "right" ? pageW - margin : horizontal === "center" ? pageW / 2 : margin;
  return { x, top: margin, align };
}

function drawStampedText(
  page: PDFPage,
  args: Record<string, unknown>,
  lines: string[],
  font: PDFFont,
  size: number,
  lineHeight: number,
  color: RGB,
  opacity: number,
  rotation: number,
) {
  const place = resolveTextPosition(args, page, lines, size, lineHeight);
  const pageH = page.getHeight();
  const firstBaseline = pageH - place.top - size * 0.82;
  lines.forEach((line, index) => {
    const text = sanitizeWinAnsi(line);
    const width = text ? font.widthOfTextAtSize(text, size) : 0;
    let x = place.x;
    if (place.align === "center") x = place.x - width / 2;
    else if (place.align === "right") x = place.x - width;
    if (!text) return;
    page.drawText(text, {
      x,
      y: firstBaseline - index * lineHeight,
      size,
      font,
      color,
      opacity,
      rotate: degrees(rotation),
    });
  });
}

function drawWatermark(
  page: PDFPage,
  args: Record<string, unknown>,
  font: PDFFont,
  defaultSize: number,
  color: RGB,
  opacity: number,
  rotation: number,
) {
  const text = sanitizeWinAnsi(String(args.text ?? ""));
  if (!text) throw new Error("A watermark needs text.");
  const pageW = page.getWidth();
  const pageH = page.getHeight();
  const position = String(args.position ?? "center").toLowerCase();
  const requestedSize = Number(args.size);
  const radians = (rotation * Math.PI) / 180;

  if (position === "tile" || position === "grid") {
    const size = Number.isFinite(requestedSize) && requestedSize > 4 ? requestedSize : 22;
    const width = font.widthOfTextAtSize(text, size);
    const stepX = width * 1.7 + 24;
    const stepY = 140;
    for (let y = -40; y < pageH + stepY; y += stepY) {
      for (let x = -40; x < pageW + stepX; x += stepX) {
        page.drawText(text, {
          x,
          y,
          size,
          font,
          color,
          opacity,
          rotate: degrees(rotation),
        });
      }
    }
    return;
  }

  let size = Number.isFinite(requestedSize) && requestedSize > 4 ? requestedSize : defaultSize;
  if (!Number.isFinite(requestedSize) || requestedSize <= 0) {
    const widthAt100 = font.widthOfTextAtSize(text, 100) || 1;
    const fitWide = (pageW * 0.86 * 100) / widthAt100;
    const fitTall = pageH * 0.2;
    size = Math.max(18, Math.min(110, Math.min(fitWide, fitTall)));
  }
  const width = font.widthOfTextAtSize(text, size);
  const height = size;
  const cx = pageW / 2;
  const cy = pageH / 2;
  const originX = cx - (width / 2) * Math.cos(radians) + (height / 2) * Math.sin(radians);
  const originY = cy - (width / 2) * Math.sin(radians) - (height / 2) * Math.cos(radians);
  page.drawText(text, {
    x: originX,
    y: originY,
    size,
    font,
    color,
    opacity,
    rotate: degrees(rotation),
  });
}

function normalizeOp(raw: unknown): { op: string; args: Record<string, unknown> } {
  if (!raw || typeof raw !== "object") {
    throw new Error("Each PDF operation must be an object, e.g. {\"op\":\"rotate\",\"pages\":\"all\",\"degrees\":90}.");
  }
  const args = raw as Record<string, unknown>;
  const op = String(args.op ?? args.action ?? args.type ?? args.kind ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return { op, args };
}

/**
 * Applies page and content operations in order and returns new PDF bytes.
 * Operations: rotate, delete, reorder, insert_blank, extract/split, merge,
 * add_text, watermark, metadata.
 */
export async function editPdf(
  input: Uint8Array,
  operations: unknown[],
  context: PdfEditContext = {},
): Promise<PdfEditResult> {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error(
      "Name at least one operation, such as {\"op\":\"rotate\",\"pages\":\"all\",\"degrees\":90} or {\"op\":\"watermark\",\"text\":\"Draft\"}.",
    );
  }
  let doc = await loadPdf(input);
  if (doc.isEncrypted) {
    throw new Error("This PDF is password-protected. Remove the password first, then edit it.");
  }
  let fontsByKind = new Map<FontKind, FontCache>();
  const getFonts = async (kind: FontKind) => {
    const cached = fontsByKind.get(kind);
    if (cached) return cached;
    const fonts = await embedFonts(doc, kind);
    fontsByKind.set(kind, fonts);
    return fonts;
  };
  const resetDoc = (next: PDFDocument) => {
    doc = next;
    fontsByKind = new Map();
  };

  const notes: string[] = [];

  for (const rawOp of operations) {
    const { op, args } = normalizeOp(rawOp);
    const count = doc.getPageCount();

    switch (op) {
      case "rotate": {
        const indices = parsePageSpec(args.pages ?? args.page ?? "all", count);
        const delta = Number(args.degrees ?? args.angle ?? args.by ?? 90);
        if (!Number.isFinite(delta)) throw new Error("rotate needs degrees, e.g. 90.");
        for (const index of indices) {
          const page = doc.getPage(index);
          const current = page.getRotation().angle;
          page.setRotation(degrees((((current + delta) % 360) + 360) % 360));
        }
        notes.push(`Rotated pages ${formatPageList(indices)} by ${delta}°`);
        break;
      }

      case "delete":
      case "remove":
      case "remove_pages": {
        const indices = parsePageSpec(args.pages ?? args.page ?? "all", count);
        if (indices.length >= count) {
          throw new Error("A PDF needs at least one page; delete fewer pages or add the new pages first.");
        }
        for (const index of indices.slice().sort((a, b) => b - a)) {
          doc.removePage(index);
        }
        notes.push(`Deleted pages ${formatPageList(indices)}`);
        break;
      }

      case "reorder":
      case "order_pages":
      case "rearrange": {
        const orderSpec = args.order ?? args.pages;
        if (orderSpec === undefined) throw new Error("reorder needs order, e.g. [3, 1, 2].");
        const rawList = Array.isArray(orderSpec)
          ? orderSpec
          : String(orderSpec)
              .split(",")
              .map((part) => part.trim());
        const order: number[] = [];
        for (const entry of rawList) {
          if (typeof entry === "number") order.push(entry);
          else if (typeof entry === "string") {
            if (/^\d+$/.test(entry)) order.push(Number(entry));
            else {
              const range = /^(\d+)\s*-\s*(\d+)$/.exec(entry);
              if (!range) throw new Error(`Could not read page "${entry}" in order.`);
              const step = Number(range[2]) >= Number(range[1]) ? 1 : -1;
              for (let p = Number(range[1]); step > 0 ? p <= Number(range[2]) : p >= Number(range[2]); p += step) {
                order.push(p);
              }
            }
          }
        }
        if (order.length !== count) {
          throw new Error(`reorder needs every page exactly once: ${count} pages, got ${order.length}.`);
        }
        const seen = new Set<number>();
        for (const page of order) {
          if (page < 1 || page > count) throw new Error(`Page ${page} is outside 1-${count}.`);
          if (seen.has(page)) throw new Error(`Page ${page} appears twice in reorder.`);
          seen.add(page);
        }
        const next = await PDFDocument.create();
        const copied = await next.copyPages(
          doc,
          order.map((page) => page - 1),
        );
        for (const page of copied) next.addPage(page);
        copyMetadata(doc, next);
        resetDoc(next);
        notes.push(`Reordered pages to ${order.join(", ")}`);
        break;
      }

      case "insert_blank":
      case "blank_page":
      case "add_blank_page": {
        const times = Math.max(1, Math.min(50, Math.round(Number(args.count ?? 1) || 1)));
        const size =
          parsePageSize(args.size) ??
          (count > 0
            ? ([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()] as [number, number])
            : PAGE_SIZES.letter);
        let position = count;
        if (args.before !== undefined) {
          const before = Number(args.before);
          if (!Number.isFinite(before) || before < 1 || before > count + 1) {
            throw new Error(`before must be between 1 and ${count + 1}.`);
          }
          position = before - 1;
        } else if (args.after !== undefined) {
          const after = Number(args.after);
          if (!Number.isFinite(after) || after < 0 || after > count) {
            throw new Error(`after must be between 0 and ${count}.`);
          }
          position = after;
        } else if (args.page !== undefined) {
          position = parsePageSpec(args.page, count)[0] ?? count;
        }
        for (let index = 0; index < times; index += 1) {
          doc.insertPage(position + index, size);
        }
        notes.push(`Inserted ${times} blank page${times === 1 ? "" : "s"} at position ${position + 1}`);
        break;
      }

      case "extract":
      case "split": {
        const indices = parsePageSpec(args.pages ?? args.page, count);
        if (!indices.length) throw new Error("extract needs pages, e.g. \"1-2\".");
        const next = await PDFDocument.create();
        const copied = await next.copyPages(doc, indices);
        for (const page of copied) next.addPage(page);
        copyMetadata(doc, next);
        resetDoc(next);
        notes.push(`Kept pages ${formatPageList(indices)}`);
        break;
      }

      case "merge":
      case "append": {
        const rawPaths = args.paths ?? args.path ?? args.files ?? args.pdfs;
        const paths = Array.isArray(rawPaths) ? rawPaths.map(String) : rawPaths ? [String(rawPaths)] : [];
        if (!paths.length) throw new Error("merge needs paths: [\"other.pdf\"].");
        if (!context.loadFile) {
          throw new Error("Merging another PDF needs the desktop app, which can read files from disk.");
        }
        let insertAt = count;
        if (args.at !== undefined || args.before !== undefined) {
          const at = Number(args.before ?? args.at);
          if (Number.isFinite(at) && at >= 1 && at <= count + 1) insertAt = at - 1;
        }
        for (const path of paths) {
          const otherBytes = await context.loadFile(path);
          if (!otherBytes) throw new Error(`Could not read ${path}. Check the path and that file access is allowed.`);
          const other = await loadPdf(otherBytes);
          const otherCount = other.getPageCount();
          const wanted = args.pages !== undefined ? parsePageSpec(args.pages, otherCount) : other.getPages().map((_, index) => index);
          const copied = await doc.copyPages(other, wanted);
          copied.forEach((page, offset) => {
            doc.insertPage(insertAt + offset, page);
          });
          insertAt += copied.length;
          notes.push(`Merged ${copied.length} page${copied.length === 1 ? "" : "s"} from ${path.split("/").pop()}`);
        }
        break;
      }

      case "add_text":
      case "text":
      case "stamp":
      case "stamp_text": {
        const text = String(args.text ?? args.content ?? "");
        if (!text.trim()) throw new Error("add_text needs text.");
        const indices = parsePageSpec(args.pages ?? args.page ?? 1, count);
        const size = Math.max(4, Math.min(200, Number(args.size ?? 12) || 12));
        const lineHeight = size * 1.28;
        const fontSpec = fontKind(args.font);
        const fonts = await getFonts(fontSpec);
        const font = pickFont(fonts, Boolean(args.bold), Boolean(args.italic));
        const color = parseColor(args.color, rgb(0.11, 0.12, 0.14));
        const opacity = Math.max(0.02, Math.min(1, Number(args.opacity ?? 1) || 1));
        const rotation = Number(args.rotation ?? args.angle ?? 0) || 0;
        const maxWidth = Number(args.width);
        const lines =
          Number.isFinite(maxWidth) && maxWidth > 20
            ? wrapPlainText(text, font, size, maxWidth)
            : text.replace(/\r\n?/g, "\n").split("\n");
        for (const index of indices) {
          const page = doc.getPage(index);
          drawStampedText(page, args, lines, font, size, lineHeight, color, opacity, rotation);
        }
        notes.push(`Added text on pages ${formatPageList(indices)}`);
        break;
      }

      case "watermark": {
        const indices = parsePageSpec(args.pages ?? args.page ?? "all", count);
        const fonts = await getFonts("helvetica");
        const font = args.bold === false ? fonts.regular : fonts.bold;
        const color = parseColor(args.color, rgb(0.42, 0.45, 0.5));
        const opacity = Math.max(0.03, Math.min(0.9, Number(args.opacity ?? 0.12) || 0.12));
        const rotation = Number(args.rotation ?? args.angle ?? 45) || 45;
        for (const index of indices) {
          drawWatermark(doc.getPage(index), args, font, 64, color, opacity, rotation);
        }
        notes.push(`Watermarked pages ${formatPageList(indices)}`);
        break;
      }

      case "metadata":
      case "set_metadata": {
        if (typeof args.title === "string") doc.setTitle(args.title);
        if (typeof args.author === "string") doc.setAuthor(args.author);
        if (typeof args.subject === "string") doc.setSubject(args.subject);
        if (typeof args.creator === "string") doc.setCreator(args.creator);
        if (args.keywords !== undefined) {
          const keywords = Array.isArray(args.keywords)
            ? args.keywords.map(String)
            : String(args.keywords)
                .split(/[,;]/)
                .map((entry) => entry.trim());
          doc.setKeywords(keywords.filter(Boolean));
        }
        notes.push("Updated document metadata");
        break;
      }

      default:
        throw new Error(
          `Unknown PDF operation "${op || "(missing)"}". Use rotate, delete, reorder, insert_blank, extract, merge, add_text, watermark or metadata.`,
        );
    }
  }

  // Keep the modification date current and drop a stale producer note.
  try {
    doc.setModificationDate(new Date());
  } catch {
    /* metadata only */
  }

  const bytes = await doc.save({ useObjectStreams: false });
  const info = await readInfo(doc);
  return {
    bytes,
    summary: notes.length ? `${notes.join("; ")}. Now ${info.pages} page${info.pages === 1 ? "" : "s"}.` : "PDF updated.",
    info,
  };
}

/** A readable one-screen summary for the `pdf` info action. */
export function describePdfInfo(info: PdfInfo, label: string): string {
  const sizes = info.pageSizes
    .slice(0, 6)
    .map((size, index) => `page ${index + 1}: ${Math.round(size.width)}×${Math.round(size.height)}pt${size.rotation ? `, rotated ${size.rotation}°` : ""}`)
    .join("; ");
  return [
    `${label}: ${info.pages} page${info.pages === 1 ? "" : "s"}.`,
    sizes ? `${sizes}${info.pageSizes.length > 6 ? `; … ${info.pageSizes.length - 6} more` : ""}.` : "",
    info.title ? `Title: ${info.title}.` : "",
    info.author ? `Author: ${info.author}.` : "",
    info.subject ? `Subject: ${info.subject}.` : "",
    info.keywords.length ? `Keywords: ${info.keywords.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
