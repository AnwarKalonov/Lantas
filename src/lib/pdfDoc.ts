import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  StandardFonts,
  rgb,
  type RGB,
} from "pdf-lib";
import {
  cleanTextForFont,
  loadPdfFonts,
  parseInline,
  parseMarkdownBlocks,
  splitMarkdownTitle,
  type TextRun,
} from "./pdfLayout";

/**
 * Live document model and styled renderer for the PDF editor.
 *
 * A Lantas PDF starts as Markdown. The Workbench opens it as editable blocks
 * (title + headings, paragraphs, quotes, lists, code and tables) that the user
 * can edit in place, add, delete, reorder and style: font family, size, colour,
 * bold, italic and alignment. Every change rebuilds the real PDF bytes, so the
 * download always matches what is on screen.
 *
 * The layout is deliberately self-contained and uses the same Lantas palette
 * and embedded Lato font as `pdfLayout.ts`; the other font families are PDF
 * standard fonts so a document never fails to save.
 */

export type PdfFontFamily = "lato" | "helvetica" | "times" | "courier";
export type PdfAlign = "left" | "center" | "right" | "justify";
export type PdfBlockKind = "heading" | "paragraph" | "quote" | "list" | "code" | "rule" | "table";

export interface PdfBlock {
  id: string;
  kind: PdfBlockKind;
  text: string;
  level?: 1 | 2 | 3;
  fontFamily?: PdfFontFamily;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  align?: PdfAlign;
  ordered?: boolean;
}

export interface PdfDoc {
  title: string;
  titleFont?: PdfFontFamily;
  titleSize?: number;
  titleColor?: string;
  blocks: PdfBlock[];
}

export const PDF_FONT_FAMILIES: Array<{ id: PdfFontFamily; label: string; css: string }> = [
  { id: "lato", label: "Lato", css: "Lato, system-ui, sans-serif" },
  { id: "helvetica", label: "Helvetica", css: "Helvetica, Arial, sans-serif" },
  { id: "times", label: "Times", css: "\"Times New Roman\", Times, serif" },
  { id: "courier", label: "Courier", css: "\"Courier New\", Courier, monospace" },
];

export const PDF_BLOCK_KINDS: Array<{ id: PdfBlockKind; label: string }> = [
  { id: "paragraph", label: "Text" },
  { id: "heading", label: "Heading" },
  { id: "quote", label: "Quote" },
  { id: "list", label: "List" },
  { id: "code", label: "Code" },
  { id: "table", label: "Table" },
  { id: "rule", label: "Divider" },
];

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_X = 56;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = PAGE_H - 64;
const BOTTOM_Y = 62;

const INK = "#1b1e23";
const BODY = "#2e3239";
const MUTED = "#636b76";
const FAINT = "#8d95a1";
const RULE = "#e3e6eb";
const ACCENT = "#262626";
const ACCENT_SOFT = "#f0f0f0";
const ACCENT_LINE = "#d4d4d4";
const CODE_BG = "#f5f6f8";
const CODE_LINE = "#e5e8ee";
const ZEBRA = "#f8f9fb";

function colorOf(value: string | undefined, fallback: string): RGB {
  const raw = (value || fallback).trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  if (/^[0-9a-fA-F]{6}$/.test(full)) {
    return rgb(
      Number.parseInt(full.slice(0, 2), 16) / 255,
      Number.parseInt(full.slice(2, 4), 16) / 255,
      Number.parseInt(full.slice(4, 6), 16) / 255,
    );
  }
  return colorOf(fallback, "#2e3239");
}

function newId(): string {
  return `blk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Safe inline HTML for the live editor: **bold**, *italic*, `code`, ~~strike~~. */
export function parseInlineHtml(text: string): string {
  return parseInline(text || "")
    .map((run) => {
      let html = escapeHtml(run.text).replace(/\n/g, "<br>");
      if (run.code) html = `<code>${html}</code>`;
      if (run.bold) html = `<strong>${html}</strong>`;
      if (run.italic) html = `<em>${html}</em>`;
      if (run.strike) html = `<s>${html}</s>`;
      return html;
    })
    .join("");
}

/** Turns Markdown into editable styled blocks. */
export function pdfDocFromMarkdown(filename: string, markdown: string): PdfDoc {
  const { title, body } = splitMarkdownTitle(filename, markdown || "");
  let index = 0;
  const nextId = () => `b${index++}`;
  const blocks: PdfBlock[] = [];
  for (const block of parseMarkdownBlocks(body)) {
    if (block.type === "heading") {
      const level = Math.min(3, Math.max(1, block.level)) as 1 | 2 | 3;
      blocks.push({ id: nextId(), kind: "heading", level, text: block.text });
    } else if (block.type === "paragraph") {
      blocks.push({ id: nextId(), kind: "paragraph", text: block.text });
    } else if (block.type === "list") {
      blocks.push({
        id: nextId(),
        kind: "list",
        text: block.items.map((item) => item.text).join("\n"),
        ordered: block.ordered,
        italic: false,
      });
    } else if (block.type === "code") {
      blocks.push({ id: nextId(), kind: "code", text: block.text, fontFamily: "courier" });
    } else if (block.type === "quote") {
      blocks.push({ id: nextId(), kind: "quote", text: block.paragraphs.join("\n\n"), italic: true });
    } else if (block.type === "table") {
      const lines = [
        `| ${block.header.join(" | ")} |`,
        ...block.rows.map((row) => `| ${row.join(" | ")} |`),
      ];
      blocks.push({ id: nextId(), kind: "table", text: lines.join("\n") });
    } else if (block.type === "rule") {
      blocks.push({ id: nextId(), kind: "rule", text: "" });
    }
  }
  return {
    title,
    titleFont: "lato",
    titleSize: 26,
    titleColor: INK,
    blocks,
  };
}

export function newPdfBlock(kind: PdfBlockKind): PdfBlock {
  const base: PdfBlock = { id: newId(), kind, text: "" };
  if (kind === "heading") {
    base.text = "New heading";
    base.level = 2;
    base.bold = true;
  } else if (kind === "paragraph") {
    base.text = "Write something…";
  } else if (kind === "quote") {
    base.text = "A quote or a key point";
    base.italic = true;
  } else if (kind === "list") {
    base.text = "First item\nSecond item";
  } else if (kind === "code") {
    base.text = "// code";
    base.fontFamily = "courier";
  } else if (kind === "table") {
    base.text = "| Column 1 | Column 2 |\n| Value 1 | Value 2 |";
  }
  return base;
}

/** Applies block style changes without touching the text or id. */
export function updatePdfBlock(doc: PdfDoc, id: string, patch: Partial<PdfBlock>): PdfDoc {
  return {
    ...doc,
    blocks: doc.blocks.map((block) => (block.id === id ? { ...block, ...patch, id: block.id } : block)),
  };
}

export function movePdfBlock(doc: PdfDoc, id: string, delta: number): PdfDoc {
  const index = doc.blocks.findIndex((block) => block.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= doc.blocks.length) return doc;
  const blocks = doc.blocks.slice();
  [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
  return { ...doc, blocks };
}

export function removePdfBlock(doc: PdfDoc, id: string): PdfDoc {
  return { ...doc, blocks: doc.blocks.filter((block) => block.id !== id) };
}

export function addPdfBlock(doc: PdfDoc, kind: PdfBlockKind, afterId?: string): { doc: PdfDoc; added: PdfBlock } {
  const added = newPdfBlock(kind);
  const blocks = doc.blocks.slice();
  const index = afterId ? blocks.findIndex((block) => block.id === afterId) : -1;
  if (index >= 0) blocks.splice(index + 1, 0, added);
  else blocks.push(added);
  return { doc: { ...doc, blocks }, added };
}

/** Plain Markdown text for the editable source fallback and thumbnails. */
export function pdfDocToMarkdown(doc: PdfDoc): string {
  const parts: string[] = [`# ${doc.title}`];
  for (const block of doc.blocks) {
    if (block.kind === "heading") {
      parts.push(`${"#".repeat(block.level ?? 2)} ${block.text}`);
    } else if (block.kind === "paragraph") {
      parts.push(block.text);
    } else if (block.kind === "quote") {
      parts.push(
        block.text
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n"),
      );
    } else if (block.kind === "list") {
      parts.push(
        block.text
          .split("\n")
          .map((line, index) => `${block.ordered ? `${index + 1}.` : "-"} ${line}`)
          .join("\n"),
      );
    } else if (block.kind === "code") {
      parts.push("```\n" + block.text + "\n```");
    } else if (block.kind === "table") {
      parts.push(block.text);
    } else if (block.kind === "rule") {
      parts.push("---");
    }
  }
  return parts.join("\n\n");
}

/* ------------------------------------------------------------- Renderer --- */

interface FamilyFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  code: PDFFont;
  codeBold: PDFFont;
}

interface Piece {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
}

interface Line {
  pieces: Piece[];
  width: number;
}

class Flow {
  doc: PDFDocument;
  fonts: Map<PdfFontFamily, FamilyFonts>;
  embedded: boolean;
  pages: PDFPage[] = [];
  page: PDFPage;
  y = TOP_Y;

  constructor(doc: PDFDocument, fonts: Map<PdfFontFamily, FamilyFonts>, embedded: boolean) {
    this.doc = doc;
    this.fonts = fonts;
    this.embedded = embedded;
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
  }

  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = TOP_Y;
  }

  ensure(height: number) {
    if (this.y - height < BOTTOM_Y) this.newPage();
  }
}

function fontFor(
  fonts: Map<PdfFontFamily, FamilyFonts>,
  family: PdfFontFamily,
  bold: boolean,
  italic: boolean,
  code: boolean,
): PDFFont {
  const set = fonts.get(family) ?? fonts.get("lato")!;
  if (code) return bold ? set.codeBold : set.code;
  if (bold && italic) return set.boldItalic;
  if (bold) return set.bold;
  if (italic) return set.italic;
  return set.regular;
}

function buildLines(
  runs: TextRun[],
  fonts: Map<PdfFontFamily, FamilyFonts>,
  family: PdfFontFamily,
  size: number,
  maxWidth: number,
  blockStyle: { bold?: boolean; italic?: boolean },
): Line[] {
  const pieces: Piece[] = [];
  for (const run of runs) {
    const parts = (run.text || "").replace(/\r/g, "").split("\n");
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) pieces.push({ text: "\n", bold: false, italic: false, code: false });
      for (const token of part.split(/(\s+)/)) {
        if (!token) continue;
        pieces.push({
          text: token,
          bold: Boolean(run.bold || blockStyle.bold),
          italic: Boolean(run.italic || blockStyle.italic),
          code: Boolean(run.code),
        });
      }
    });
  }

  const lines: Line[] = [{ pieces: [], width: 0 }];
  const current = () => lines[lines.length - 1];
  const measure = (piece: Piece, text: string, fontSize: number) => {
    const font = fontFor(fonts, piece.code ? "courier" : family, piece.bold, piece.italic, piece.code);
    const safe = cleanTextForFont(text, true);
    return font.widthOfTextAtSize(safe, fontSize);
  };
  const trimTrailingSpace = () => {
    const line = current();
    while (line.pieces.length && /^\s+$/.test(line.pieces[line.pieces.length - 1].text)) {
      const removed = line.pieces.pop()!;
      line.width -= measure(removed, removed.text, size);
    }
  };

  for (const piece of pieces) {
    if (piece.text === "\n") {
      trimTrailingSpace();
      lines.push({ pieces: [], width: 0 });
      continue;
    }
    const fontSize = piece.code ? size * 0.93 : size;
    const isSpace = /^\s+$/.test(piece.text);
    let text = piece.text;
    if (isSpace && current().pieces.length === 0) continue;
    let width = measure(piece, text, fontSize);
    if (!isSpace && current().pieces.length > 0 && current().width + width > maxWidth) {
      trimTrailingSpace();
      lines.push({ pieces: [], width: 0 });
    }
    // A single word wider than the line is split by characters.
    while (width > maxWidth && text.length > 1) {
      let fit = 1;
      while (fit < text.length && measure(piece, text.slice(0, fit + 1), fontSize) <= maxWidth) fit += 1;
      const head = text.slice(0, fit);
      const headWidth = measure(piece, head, fontSize);
      current().pieces.push({ ...piece, text: head });
      current().width += headWidth;
      text = text.slice(fit);
      if (text) lines.push({ pieces: [], width: 0 });
      width = measure(piece, text, fontSize);
    }
    if (!text) continue;
    if (!isSpace && current().pieces.length > 0 && current().width + width > maxWidth) {
      trimTrailingSpace();
      lines.push({ pieces: [], width: 0 });
    }
    current().pieces.push({ ...piece, text });
    current().width += width;
  }
  return lines.filter((line, index) => line.pieces.length > 0 || (index > 0 && index < lines.length - 1));
}

function drawLines(
  flow: Flow,
  lines: Line[],
  family: PdfFontFamily,
  size: number,
  color: RGB,
  align: PdfAlign,
  x0: number,
  maxWidth: number,
  lineHeight: number,
) {
  lines.forEach((line, lineIndex) => {
    flow.ensure(lineHeight);
    const top = flow.y;
    flow.y -= lineHeight;
    let x = x0;
    if (align === "center") x = x0 + Math.max(0, (maxWidth - line.width) / 2);
    else if (align === "right") x = x0 + Math.max(0, maxWidth - line.width);
    // Justify stretched spaces on every line except the last line of the block.
    const justifyLine =
      align === "justify" && lineIndex < lines.length - 1 && line.width > 0 && line.width < maxWidth;
    const spaces = justifyLine
      ? line.pieces.reduce((count, piece) => count + (piece.text.match(/\s/g)?.length ?? 0), 0)
      : 0;
    const extraPerSpace = spaces > 0 ? (maxWidth - line.width) / spaces : 0;
    const baseline = top - (lineHeight - size) / 2 - size * 0.8;
    for (const piece of line.pieces) {
      if (!piece.text) continue;
      const fontSize = piece.code ? size * 0.93 : size;
      const font = fontFor(flow.fonts, piece.code ? "courier" : family, piece.bold, piece.italic, piece.code);
      const safe = cleanTextForFont(piece.text, flow.embedded);
      if (!safe) continue;
      flow.page.drawText(safe, {
        x,
        y: baseline,
        size: fontSize,
        font,
        color: piece.code ? colorOf("#2e3239", "#2e3239") : color,
      });
      const wordSpaces = extraPerSpace ? piece.text.match(/\s/g)?.length ?? 0 : 0;
      x += font.widthOfTextAtSize(safe, fontSize) + wordSpaces * extraPerSpace;
    }
  });
}

function layoutRuns(
  text: string,
  flow: Flow,
  family: PdfFontFamily,
  size: number,
  maxWidth: number,
  style: { bold?: boolean; italic?: boolean },
): Line[] {
  return buildLines(parseInline(text), flow.fonts, family, size, maxWidth, style);
}

function drawTableBlock(flow: Flow, block: PdfBlock) {
  const rows = block.text
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim()),
    )
    .filter((row) => row.some((cell) => cell.length > 0));
  if (!rows.length) return;
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const size = block.fontSize ?? 8.9;
  const lineHeight = size * 1.35;
  const padX = 6;
  const padY = 5;
  const colWidth = CONTENT_W / columns;
  const family = block.fontFamily ?? "lato";

  rows.forEach((row, rowIndex) => {
    const cellLines = Array.from({ length: columns }, (_, col) =>
      layoutRuns(row[col] ?? "", flow, family, size, colWidth - padX * 2, {
        bold: rowIndex === 0 || block.bold,
        italic: block.italic,
      }),
    );
    const maxLines = Math.max(1, ...cellLines.map((lines) => lines.length));
    const height = maxLines * lineHeight + padY * 2;
    flow.ensure(height);
    flow.y -= height;
    if (rowIndex === 0) {
      flow.page.drawRectangle({
        x: MARGIN_X,
        y: flow.y,
        width: CONTENT_W,
        height,
        color: colorOf(ACCENT_SOFT, ACCENT_SOFT),
      });
      flow.page.drawLine({
        start: { x: MARGIN_X, y: flow.y },
        end: { x: MARGIN_X + CONTENT_W, y: flow.y },
        thickness: 1,
        color: colorOf(ACCENT_LINE, ACCENT_LINE),
      });
    } else if (rowIndex % 2 === 0) {
      flow.page.drawRectangle({
        x: MARGIN_X,
        y: flow.y,
        width: CONTENT_W,
        height,
        color: colorOf(ZEBRA, ZEBRA),
      });
    }
    const inkColor = colorOf(block.color, rowIndex === 0 ? INK : BODY);
    cellLines.forEach((lines, col) => {
      const top = flow.y + height - padY;
      lines.forEach((line, lineIndex) => {
        let x = MARGIN_X + col * colWidth + padX;
        if (block.align === "center") x = MARGIN_X + col * colWidth + (colWidth - line.width) / 2;
        else if (block.align === "right") x = MARGIN_X + col * colWidth + colWidth - padX - line.width;
        const baseline = top - (lineIndex + 1) * lineHeight + (lineHeight - size) / 2 + size * 0.2;
        for (const piece of line.pieces) {
          if (!piece.text) continue;
          const font = fontFor(flow.fonts, family, piece.bold, piece.italic, piece.code);
          const safe = cleanTextForFont(piece.text, flow.embedded);
          if (!safe) continue;
          flow.page.drawText(safe, { x, y: baseline, size, font, color: inkColor });
          x += font.widthOfTextAtSize(safe, size);
        }
      });
    });
    flow.page.drawLine({
      start: { x: MARGIN_X, y: flow.y },
      end: { x: MARGIN_X + CONTENT_W, y: flow.y },
      thickness: 0.5,
      color: colorOf(RULE, RULE),
    });
  });
  flow.y -= 12;
}

/** Renders the editable document model into finish-quality PDF bytes. */
export async function renderStyledPdf(docModel: PdfDoc): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  let lato: Awaited<ReturnType<typeof loadPdfFonts>> | null = null;
  try {
    lato = await loadPdfFonts(doc);
  } catch {
    lato = null;
  }
  const standard = async (regular: StandardFonts, bold: StandardFonts, italic: StandardFonts, boldItalic: StandardFonts) => ({
    regular: await doc.embedFont(regular),
    bold: await doc.embedFont(bold),
    italic: await doc.embedFont(italic),
    boldItalic: await doc.embedFont(boldItalic),
  });
  const helvetica = await standard(
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  );
  const times = await standard(
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic,
    StandardFonts.TimesRomanBoldItalic,
  );
  const courier = await standard(
    StandardFonts.Courier,
    StandardFonts.CourierBold,
    StandardFonts.CourierOblique,
    StandardFonts.CourierBoldOblique,
  );
  const latoSet: FamilyFonts = lato
    ? {
        regular: lato.regular,
        bold: lato.bold,
        italic: lato.italic,
        boldItalic: lato.boldItalic,
        code: lato.code,
        codeBold: lato.codeBold,
      }
    : {
        regular: helvetica.regular,
        bold: helvetica.bold,
        italic: helvetica.italic,
        boldItalic: helvetica.boldItalic,
        code: courier.regular,
        codeBold: courier.bold,
      };
  const fonts = new Map<PdfFontFamily, FamilyFonts>([
    ["lato", latoSet],
    ["helvetica", { ...helvetica, code: courier.regular, codeBold: courier.bold }],
    ["times", { ...times, code: courier.regular, codeBold: courier.bold }],
    ["courier", { ...courier, code: courier.regular, codeBold: courier.bold }],
  ]);
  const flow = new Flow(doc, fonts, lato?.embedded ?? false);

  // Cover: accent bar, title and rule.
  flow.page.drawRectangle({
    x: MARGIN_X,
    y: flow.y - 4,
    width: 38,
    height: 3,
    color: colorOf(ACCENT, ACCENT),
  });
  flow.y -= 26;
  const titleFamily = docModel.titleFont ?? "lato";
  const titleSize = Math.max(16, Math.min(56, docModel.titleSize ?? 26));
  const titleLines = layoutRuns(docModel.title || "Untitled document", flow, titleFamily, titleSize, CONTENT_W, {
    bold: true,
  });
  drawLines(
    flow,
    titleLines,
    titleFamily,
    titleSize,
    colorOf(docModel.titleColor, INK),
    "left",
    MARGIN_X,
    CONTENT_W,
    titleSize * 1.26,
  );
  flow.y -= 12;
  flow.page.drawLine({
    start: { x: MARGIN_X, y: flow.y },
    end: { x: MARGIN_X + CONTENT_W, y: flow.y },
    thickness: 0.8,
    color: colorOf(RULE, RULE),
  });
  flow.y -= 22;

  for (const block of docModel.blocks) {
    if (block.kind === "heading") {
      const level = block.level ?? 2;
      const family = block.fontFamily ?? "lato";
      const size = block.fontSize ?? (level === 1 ? 20 : level === 2 ? 15.5 : 12.5);
      const lineHeight = size * 1.3;
      flow.ensure(lineHeight * 2 + 6);
      flow.y -= level === 1 ? 10 : 6;
      const lines = layoutRuns(block.text, flow, family, size, CONTENT_W, {
        bold: block.bold ?? true,
        italic: block.italic,
      });
      drawLines(
        flow,
        lines,
        family,
        size,
        colorOf(block.color, INK),
        block.align ?? "left",
        MARGIN_X,
        CONTENT_W,
        lineHeight,
      );
      flow.y -= 8;
    } else if (block.kind === "paragraph") {
      const family = block.fontFamily ?? "lato";
      const size = block.fontSize ?? 10.9;
      const lineHeight = size * 1.5;
      const lines = layoutRuns(block.text, flow, family, size, CONTENT_W, {
        bold: block.bold,
        italic: block.italic,
      });
      drawLines(
        flow,
        lines,
        family,
        size,
        colorOf(block.color, BODY),
        block.align ?? "left",
        MARGIN_X,
        CONTENT_W,
        lineHeight,
      );
      flow.y -= 10;
    } else if (block.kind === "quote") {
      const family = block.fontFamily ?? "lato";
      const size = block.fontSize ?? 10.9;
      const lineHeight = size * 1.5;
      const lines = layoutRuns(block.text, flow, family, size, CONTENT_W - 18, {
        bold: block.bold,
        italic: block.italic ?? true,
      });
      const height = lines.length * lineHeight + 8;
      flow.ensure(height);
      const top = flow.y;
      flow.page.drawRectangle({
        x: MARGIN_X,
        y: flow.y - height + 2,
        width: 3,
        height: height - 4,
        color: colorOf(ACCENT_LINE, ACCENT_LINE),
      });
      flow.y -= 4;
      drawLines(
        flow,
        lines,
        family,
        size,
        colorOf(block.color, MUTED),
        block.align ?? "left",
        MARGIN_X + 16,
        CONTENT_W - 18,
        lineHeight,
      );
      flow.y = Math.min(flow.y, top - height) - 8;
    } else if (block.kind === "list") {
      const family = block.fontFamily ?? "lato";
      const size = block.fontSize ?? 10.9;
      const lineHeight = size * 1.45;
      const items = block.text.split("\n").filter((line) => line.trim().length > 0);
      items.forEach((item, itemIndex) => {
        const prefix = block.ordered ? `${itemIndex + 1}.` : "•";
        const lines = layoutRuns(item, flow, family, size, CONTENT_W - 20, {
          bold: block.bold,
          italic: block.italic,
        });
        flow.ensure(Math.max(1, lines.length) * lineHeight);
        const top = flow.y;
        flow.ensure(lineHeight);
        const baseline = top - (lineHeight - size) / 2 - size * 0.8;
        const prefixFont = fontFor(flow.fonts, family, block.bold ?? false, false, false);
        const safePrefix = cleanTextForFont(prefix, flow.embedded);
        flow.page.drawText(safePrefix, {
          x: MARGIN_X + 2,
          y: baseline,
          size,
          font: prefixFont,
          color: colorOf(block.color, BODY),
        });
        // Draw the first line at the same top as the bullet, the rest below it.
        const savedY = flow.y;
        flow.y = top;
        drawLines(
          flow,
          lines,
          family,
          size,
          colorOf(block.color, BODY),
          block.align === "justify" ? "left" : block.align ?? "left",
          MARGIN_X + 20,
          CONTENT_W - 20,
          lineHeight,
        );
        flow.y = Math.min(flow.y, savedY);
      });
      flow.y -= 8;
    } else if (block.kind === "code") {
      const family: PdfFontFamily = block.fontFamily ?? "courier";
      const size = block.fontSize ?? 9.2;
      const lineHeight = size * 1.42;
      const sourceLines = block.text.split("\n");
      const lines: Line[] = [];
      for (const sourceLine of sourceLines) {
        const wrapped = buildLines([{ text: sourceLine || " " }], flow.fonts, family, size, CONTENT_W - 20, {
          bold: block.bold,
          italic: block.italic,
        });
        if (wrapped.length) lines.push(...wrapped);
        else lines.push({ pieces: [], width: 0 });
      }
      const padX = 10;
      const padY = 8;
      let index = 0;
      while (index < lines.length) {
        flow.ensure(18);
        const available = flow.y - BOTTOM_Y - padY * 2;
        const fit = Math.max(1, Math.floor(available / lineHeight));
        const chunk = lines.slice(index, index + fit);
        const height = chunk.length * lineHeight + padY * 2;
        flow.y -= height;
        flow.page.drawRectangle({
          x: MARGIN_X,
          y: flow.y,
          width: CONTENT_W,
          height,
          color: colorOf(CODE_BG, CODE_BG),
          borderColor: colorOf(CODE_LINE, CODE_LINE),
          borderWidth: 0.7,
        });
        chunk.forEach((line, lineIndex) => {
          const top = flow.y + height - padY - lineIndex * lineHeight;
          const baseline = top - (lineHeight - size) / 2 - size * 0.8;
          let x = MARGIN_X + padX;
          for (const piece of line.pieces) {
            if (!piece.text) continue;
            const font = fontFor(flow.fonts, family, piece.bold, piece.italic, false);
            const safe = cleanTextForFont(piece.text, flow.embedded);
            if (!safe) continue;
            flow.page.drawText(safe, {
              x,
              y: baseline,
              size,
              font,
              color: colorOf(block.color, BODY),
            });
            x += font.widthOfTextAtSize(safe, size);
          }
        });
        index += chunk.length;
        if (index < lines.length) flow.newPage();
      }
      flow.y -= 10;
    } else if (block.kind === "table") {
      drawTableBlock(flow, block);
    } else if (block.kind === "rule") {
      flow.ensure(18);
      flow.y -= 8;
      flow.page.drawLine({
        start: { x: MARGIN_X, y: flow.y },
        end: { x: MARGIN_X + CONTENT_W, y: flow.y },
        thickness: 0.8,
        color: colorOf(block.color, RULE),
      });
      flow.y -= 12;
    }
  }

  if (docModel.blocks.length === 0) {
    const lines = layoutRuns("This document has no body text yet.", flow, "lato", 11, CONTENT_W, { italic: true });
    drawLines(flow, lines, "lato", 11, colorOf(MUTED, MUTED), "left", MARGIN_X, CONTENT_W, 16);
  }

  // Running header on later pages and footer on every page.
  const titleFont = fontFor(fonts, titleFamily, false, false, false);
  const total = flow.pages.length;
  flow.pages.forEach((page, index) => {
    let header = cleanTextForFont(docModel.title || "Document", flow.embedded);
    if (titleFont.widthOfTextAtSize(header, 8) > CONTENT_W) {
      header = header.slice(0, Math.max(1, Math.floor((header.length * CONTENT_W) / titleFont.widthOfTextAtSize(header, 8))));
    }
    if (index > 0) {
      page.drawText(header, {
        x: MARGIN_X,
        y: PAGE_H - 36,
        size: 8,
        font: titleFont,
        color: colorOf(FAINT, FAINT),
      });
      page.drawLine({
        start: { x: MARGIN_X, y: PAGE_H - 44 },
        end: { x: MARGIN_X + CONTENT_W, y: PAGE_H - 44 },
        thickness: 0.6,
        color: colorOf(RULE, RULE),
      });
    }
    page.drawLine({
      start: { x: MARGIN_X, y: 46 },
      end: { x: MARGIN_X + CONTENT_W, y: 46 },
      thickness: 0.6,
      color: colorOf(RULE, RULE),
    });
    page.drawText(header, {
      x: MARGIN_X,
      y: 32,
      size: 8,
      font: titleFont,
      color: colorOf(MUTED, MUTED),
    });
    const label = cleanTextForFont(`Page ${index + 1} of ${total}`, flow.embedded);
    const labelWidth = titleFont.widthOfTextAtSize(label, 8);
    page.drawText(label, {
      x: MARGIN_X + CONTENT_W - labelWidth,
      y: 32,
      size: 8,
      font: titleFont,
      color: colorOf(MUTED, MUTED),
    });
  });

  doc.setTitle(docModel.title || "Document");
  doc.setAuthor("Lantas");
  doc.setCreator("Lantas");
  doc.setProducer("Lantas");
  doc.setSubject("Document edited in Lantas");
  const stamp = new Date(0);
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);
  return doc.save({ useObjectStreams: false });
}
