import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  StandardFonts,
  rgb,
  type RGB,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

/**
 * The PDF layout engine behind "deliver" and the `pdf` tool.
 *
 * A Markdown document becomes a properly typeset, multi-page PDF: a cover
 * header with an accent rule, headings, run-in bold/italic/code, hanging
 * bullet and numbered lists, wrapped tables with a tinted header, quotes,
 * code panels, horizontal rules, and a footer with page numbers.
 *
 * The visual language follows Lantas: neutral ink, one soft blue accent and
 * generous margins. Lato (SIL Open Font License) is embedded when the app can
 * load it from `public/fonts`; otherwise the standard PDF fonts take over so a
 * file is always produced.
 */

/* ------------------------------------------------------------------ Colour --- */

function hex(value: string): RGB {
  const clean = value.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((part) => part + part)
          .join("")
      : clean;
  return rgb(
    Number.parseInt(full.slice(0, 2), 16) / 255,
    Number.parseInt(full.slice(2, 4), 16) / 255,
    Number.parseInt(full.slice(4, 6), 16) / 255,
  );
}

export const PDF_COLORS = {
  ink: hex("#1b1e23"),
  body: hex("#2e3239"),
  muted: hex("#636b76"),
  faint: hex("#8d95a1"),
  rule: hex("#e3e6eb"),
  accent: hex("#262626"),
  accentSoft: hex("#f0f0f0"),
  accentLine: hex("#d4d4d4"),
  codeBg: hex("#f5f6f8"),
  codeLine: hex("#e5e8ee"),
  zebra: hex("#f8f9fb"),
  white: hex("#ffffff"),
};

/* ------------------------------------------------------------- Text safety --- */

/**
 * The built-in PDF fonts only cover WinAnsi. Typographic punctuation is folded
 * and anything else becomes "?", so a stray arrow or emoji never fails a file.
 */
export function sanitizeWinAnsi(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u25cf\u25aa\u25e6]/g, "*")
    .replace(/\u00a0/g, " ")
    .replace(/\t/g, "  ")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/[\u2713\u2714]/g, "v")
    .replace(/[\u2715\u2716\u2717\u2718]/g, "x")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
}

/** Letters, numbers and punctuation that an embedded Latin font can show. */
function sanitizeEmbedded(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/\t/g, "  ")
    .replace(/[\u2192\u2794]/g, "->")
    .replace(/[\u2190]/g, "<-")
    .replace(/[\u2713\u2714]/g, "v")
    .replace(/[\u2715\u2716]/g, "x")
    .replace(/\u2022/g, "•")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0E}\u{FE0F}\u{200D}]/gu, "")
    // Control characters are not drawable in any font.
    .replace(/[\u0000-\u001f\u007f]/g, "");
}

/** Cleans a string for the font that will actually draw it. */
export function cleanTextForFont(value: string, embedded: boolean): string {
  return embedded ? sanitizeEmbedded(value) : sanitizeWinAnsi(value);
}

/* ------------------------------------------------------------------ Fonts --- */

interface FontFiles {
  regular: string;
  bold: string;
  italic: string;
  boldItalic: string;
}

const FONT_FILES: FontFiles = {
  regular: "Lato-Regular.ttf",
  bold: "Lato-Bold.ttf",
  italic: "Lato-Italic.ttf",
  boldItalic: "Lato-BoldItalic.ttf",
};

export interface PdfFontSet {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  code: PDFFont;
  codeBold: PDFFont;
  /** True when Lato (with Unicode coverage) was embedded. */
  embedded: boolean;
}

const fontBytes = new Map<string, Promise<Uint8Array | null>>();

function fontUrl(name: string): string {
  const base = (import.meta.env?.BASE_URL as string | undefined) || "/";
  const path = `${base.replace(/\/?$/, "/")}fonts/${name}`;
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      return new URL(path, window.location.href).href;
    } catch {
      /* fall through to the plain path */
    }
  }
  return path;
}

function loadFontBytes(name: string): Promise<Uint8Array | null> {
  const cached = fontBytes.get(name);
  if (cached) return cached;
  const task = (async () => {
    if (typeof fetch !== "function") return null;
    try {
      const response = await fetch(fontUrl(name));
      if (!response.ok) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      // A TrueType file starts with 0x00010000 or "true"/"OTTO".
      if (bytes.length < 4096) return null;
      const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
      if (tag !== "true" && tag !== "OTTO" && bytes[0] !== 0 && bytes[1] !== 1) return null;
      return bytes;
    } catch {
      return null;
    }
  })();
  fontBytes.set(name, task);
  return task;
}

/** Embeds Lato once per document, with the standard fonts as a safe fallback. */
export async function loadPdfFonts(doc: PDFDocument): Promise<PdfFontSet> {
  try {
    const [regular, bold, italic, boldItalic] = await Promise.all([
      loadFontBytes(FONT_FILES.regular),
      loadFontBytes(FONT_FILES.bold),
      loadFontBytes(FONT_FILES.italic),
      loadFontBytes(FONT_FILES.boldItalic),
    ]);
    if (regular && bold && italic && boldItalic) {
      doc.registerFontkit(fontkit);
      const [fRegular, fBold, fItalic, fBoldItalic, fCode, fCodeBold] = await Promise.all([
        doc.embedFont(regular, { subset: true }),
        doc.embedFont(bold, { subset: true }),
        doc.embedFont(italic, { subset: true }),
        doc.embedFont(boldItalic, { subset: true }),
        doc.embedFont(StandardFonts.Courier),
        doc.embedFont(StandardFonts.CourierBold),
      ]);
      return {
        regular: fRegular,
        bold: fBold,
        italic: fItalic,
        boldItalic: fBoldItalic,
        code: fCode,
        codeBold: fCodeBold,
        embedded: true,
      };
    }
  } catch {
    /* fall back to the built-in fonts below */
  }

  const [regular, bold, italic, boldItalic, code, codeBold] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedFont(StandardFonts.HelveticaOblique),
    doc.embedFont(StandardFonts.HelveticaBoldOblique),
    doc.embedFont(StandardFonts.Courier),
    doc.embedFont(StandardFonts.CourierBold),
  ]);
  return {
    regular,
    bold,
    italic,
    boldItalic,
    code,
    codeBold,
    embedded: false,
  };
}

/* ---------------------------------------------------------------- Markdown --- */

export interface InlineStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  accent?: boolean;
}

export interface TextRun extends InlineStyle {
  text: string;
}

/** Splits inline Markdown into styled runs: **bold**, *italic*, `code`, ~~strike~~, [links](url). */
export function parseInline(input: string): TextRun[] {
  const runs: TextRun[] = [];
  let bold = false;
  let italic = false;
  let strike = false;
  let buffer = "";
  const flush = () => {
    if (!buffer) return;
    runs.push({ text: buffer, bold, italic, strike });
    buffer = "";
  };

  let index = 0;
  while (index < input.length) {
    const char = input[index];
    const next = input[index + 1] ?? "";
    const pair = char + next;

    if (char === "\\" && index + 1 < input.length) {
      buffer += next;
      index += 2;
      continue;
    }

    if (char === "`") {
      // A code span ends at the next backtick on the same line.
      const end = input.indexOf("`", index + 1);
      if (end > index + 1) {
        flush();
        runs.push({ text: input.slice(index + 1, end), code: true });
        index = end + 1;
        continue;
      }
    }

    if (pair === "**" || pair === "__") {
      flush();
      bold = !bold;
      index += 2;
      continue;
    }

    if (pair === "~~") {
      flush();
      strike = !strike;
      index += 2;
      continue;
    }

    if (char === "*" || (char === "_" && (index === 0 || /\s|\(|\[|“|"|'/.test(input[index - 1])))) {
      flush();
      italic = !italic;
      index += 1;
      continue;
    }

    if (char === "[") {
      const close = input.indexOf("](", index + 1);
      if (close !== -1) {
        const end = input.indexOf(")", close + 2);
        if (end !== -1) {
          flush();
          const label = input.slice(index + 1, close);
          const inner = parseInline(label);
          for (const run of inner) {
            runs.push({ ...run, bold: run.bold || bold, italic: run.italic || italic, accent: true });
          }
          index = end + 1;
          continue;
        }
      }
    }

    if ((char === "h" || char === "w") && /^https?:\/\//.test(input.slice(index))) {
      const match = /^https?:\/\/[^\s)]+/.exec(input.slice(index));
      if (match) {
        flush();
        runs.push({ text: match[0], accent: true, strike });
        index += match[0].length;
        continue;
      }
    }

    buffer += char;
    index += 1;
  }
  flush();
  return runs;
}

type Align = "left" | "center" | "right";

export type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | {
      type: "list";
      ordered: boolean;
      items: Array<{ level: number; marker: string; text: string }>;
    }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; paragraphs: string[] }
  | { type: "table"; header: string[]; align: Align[]; rows: string[][] }
  | { type: "rule" };

function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < row.length; index += 1) {
    const char = row[index];
    if (char === "\\" && row[index + 1] === "|") {
      cell += "|";
      index += 1;
      continue;
    }
    if (char === "|") {
      cells.push(cell.trim());
      cell = "";
      continue;
    }
    cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const clean = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!clean.includes("-")) return false;
  const cells = clean.split("|");
  return cells.length > 0 && cells.every((cell) => /^\s*:?-{2,}:?\s*$/.test(cell));
}

function alignmentOf(cell: string): Align {
  const clean = cell.trim();
  const left = clean.startsWith(":");
  const right = clean.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return "left";
}

/** Line-based Markdown parser tuned for reports, notes, specs and letters. */
export function parseMarkdownBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n");
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Fenced code
    const fence = /^(\s*)(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const indent = fence[1].length;
      const marker = fence[2][0];
      const lang = fence[3] || "";
      const body: string[] = [];
      index += 1;
      while (index < lines.length) {
        const current = lines[index];
        if (new RegExp(`^\\s*${marker}{3,}\\s*$`).test(current)) {
          index += 1;
          break;
        }
        body.push(indent > 0 ? current.slice(Math.min(indent, current.length)) : current);
        index += 1;
      }
      blocks.push({ type: "code", lang, text: body.join("\n") });
      continue;
    }

    // Table: header row plus a separator row
    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const header = splitTableRow(line);
      const align = splitTableRow(lines[index + 1]).map(alignmentOf);
      while (align.length < header.length) align.push("left");
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes("|")) {
        if (/^\s*```/.test(lines[index])) break;
        const cells = splitTableRow(lines[index]);
        while (cells.length < header.length) cells.push("");
        rows.push(cells.slice(0, header.length));
        index += 1;
      }
      blocks.push({ type: "table", header, align: align.slice(0, header.length), rows });
      continue;
    }

    // ATX heading
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }

    // Setext heading
    if (
      line.trim() &&
      index + 1 < lines.length &&
      /^\s*(=+|-+)\s*$/.test(lines[index + 1]) &&
      !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)
    ) {
      const level = lines[index + 1].trim().startsWith("=") ? 1 : 2;
      blocks.push({ type: "heading", level, text: line.trim() });
      index += 2;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    // Blockquote
    if (/^\s{0,3}>\s?/.test(line)) {
      const paragraphs: string[] = [];
      let current: string[] = [];
      while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
        const body = lines[index].replace(/^\s{0,3}>\s?/, "");
        if (!body.trim()) {
          if (current.length) {
            paragraphs.push(current.join(" "));
            current = [];
          }
        } else {
          current.push(body.trim());
        }
        index += 1;
      }
      if (current.length) paragraphs.push(current.join(" "));
      if (paragraphs.length) blocks.push({ type: "quote", paragraphs });
      continue;
    }

    // Lists
    const listMatch = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2]);
      const items: Array<{ level: number; marker: string; text: string }> = [];
      while (index < lines.length) {
        const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index]);
        if (match) {
          const level = Math.min(3, Math.floor(match[1].replace(/\t/g, "  ").length / 2));
          items.push({ level, marker: match[2], text: match[3] });
          index += 1;
          continue;
        }
        // An indented continuation line belongs to the previous item.
        if (items.length && /^\s{2,}\S/.test(lines[index]) && !/^\s*[-*+]\s+/.test(lines[index])) {
          items[items.length - 1].text += ` ${lines[index].trim()}`;
          index += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph: collect until a blank line or another block starts.
    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index];
      if (!current.trim()) break;
      if (
        /^\s{0,3}(#{1,6})\s+/.test(current) ||
        /^(\s*)(`{3,}|~{3,})/.test(current) ||
        /^\s{0,3}>\s?/.test(current) ||
        /^(\s*)([-*+]|\d+[.)])\s+/.test(current) ||
        /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(current) ||
        (current.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]))
      ) {
        break;
      }
      paragraph.push(current.trim());
      index += 1;
    }
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    }
  }

  return blocks;
}

/* ------------------------------------------------------------ Flow layout --- */

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_X = 56;
const TOP = 64;
const BOTTOM = 66;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

interface FontChoice {
  font: PDFFont;
  size: number;
}

function fontFor(style: InlineStyle, fonts: PdfFontSet): PDFFont {
  if (style.code) return style.bold ? fonts.codeBold : fonts.code;
  if (style.bold) return style.italic ? fonts.boldItalic : fonts.bold;
  return style.italic ? fonts.italic : fonts.regular;
}

interface Token {
  text: string;
  style: InlineStyle;
  spaceBefore: boolean;
}

function clean(value: string, fonts: PdfFontSet): string {
  return cleanTextForFont(value, fonts.embedded);
}

function tokenWidth(token: Token, fonts: PdfFontSet, size: number): number {
  const font = fontFor(token.style, fonts);
  const fontSize = token.style.code ? size * 0.92 : size;
  const text = clean(token.text, fonts);
  if (!text) return 0;
  try {
    return font.widthOfTextAtSize(text, fontSize);
  } catch {
    return text.length * fontSize * 0.52;
  }
}

function tokenize(runs: TextRun[], base: InlineStyle): Token[] {
  const tokens: Token[] = [];
  // Whitespace can sit at the end of one run and separate it from the next
  // styled run ("A **bold** word"), so it carries across runs.
  let pendingSpace = false;
  for (const run of runs) {
    const style: InlineStyle = {
      bold: run.bold ?? base.bold,
      italic: run.italic ?? base.italic,
      code: run.code ?? base.code,
      strike: run.strike ?? base.strike,
      accent: run.accent ?? base.accent,
    };
    const parts = run.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        pendingSpace = true;
        continue;
      }
      tokens.push({ text: part, style, spaceBefore: pendingSpace && tokens.length > 0 });
      pendingSpace = false;
    }
  }
  return tokens;
}

interface WrappedLine {
  tokens: Token[];
  width: number;
}

function splitLongToken(token: Token, fonts: PdfFontSet, size: number, maxWidth: number): Token[] {
  if (tokenWidth(token, fonts, size) <= maxWidth) return [token];
  const chunks: Token[] = [];
  let rest = token.text;
  let first = true;
  while (rest.length) {
    let low = 1;
    let high = rest.length;
    let fit = 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const width = tokenWidth({ ...token, text: rest.slice(0, mid) }, fonts, size);
      if (width <= maxWidth) {
        fit = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    chunks.push({ text: rest.slice(0, fit), style: token.style, spaceBefore: first ? token.spaceBefore : false });
    rest = rest.slice(fit);
    first = false;
  }
  return chunks;
}

function wrapTokens(
  raw: Token[],
  fonts: PdfFontSet,
  size: number,
  maxWidth: number,
  firstWidth = maxWidth,
): WrappedLine[] {
  const baseFont = fonts.regular;
  const spaceWidth = baseFont.widthOfTextAtSize(" ", size);
  const expanded = raw.flatMap((token) => splitLongToken(token, fonts, size, maxWidth));
  const lines: WrappedLine[] = [];
  let current: Token[] = [];
  let width = 0;
  let limit = Math.max(24, firstWidth);

  for (const token of expanded) {
    const w = tokenWidth(token, fonts, size);
    const gap = current.length > 0 && token.spaceBefore ? spaceWidth : 0;
    if (current.length > 0 && width + gap + w > limit) {
      lines.push({ tokens: current, width });
      current = [];
      width = 0;
      limit = Math.max(24, maxWidth);
      // A space that wrapped to the next line is dropped.
      current.push({ ...token, spaceBefore: false });
      width = w;
    } else {
      current.push(token);
      width += gap + w;
    }
  }
  if (current.length) lines.push({ tokens: current, width });
  return lines;
}

class Flow {
  doc: PDFDocument;
  fonts: PdfFontSet;
  pages: PDFPage[] = [];
  page: PDFPage;
  y = PAGE_H - TOP;

  constructor(doc: PDFDocument, fonts: PdfFontSet) {
    this.doc = doc;
    this.fonts = fonts;
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
  }

  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - TOP;
  }

  ensure(height: number) {
    if (this.y - height < BOTTOM) this.newPage();
  }

  baselineFor(lineHeight: number, size: number, bottom: number): number {
    return bottom + lineHeight / 2 + size * 0.33;
  }
}

function drawToken(
  page: PDFPage,
  token: Token,
  x: number,
  baseline: number,
  fonts: PdfFontSet,
  size: number,
  color: RGB,
  opacity = 1,
) {
  const font = fontFor(token.style, fonts);
  const fontSize = token.style.code ? size * 0.92 : size;
  const text = clean(token.text, fonts);
  if (!text) return;
  const width = tokenWidth(token, fonts, size);
  if (token.style.code) {
    page.drawRectangle({
      x: x - 1,
      y: baseline - fontSize * 0.24,
      width: width + 2,
      height: fontSize * 1.14,
      color: PDF_COLORS.codeBg,
      opacity,
    });
  }
  const ink = token.style.accent ? PDF_COLORS.accent : color;
  page.drawText(text, {
    x,
    y: baseline,
    size: fontSize,
    font,
    color: ink,
    opacity,
  });
  if (token.style.strike) {
    page.drawLine({
      start: { x, y: baseline + fontSize * 0.28 },
      end: { x: x + width, y: baseline + fontSize * 0.28 },
      thickness: Math.max(0.6, fontSize * 0.055),
      color: ink,
      opacity: opacity * 0.8,
    });
  }
}

function countGaps(tokens: Token[]): number {
  let gaps = 0;
  for (let index = 1; index < tokens.length; index += 1) {
    if (tokens[index].spaceBefore) gaps += 1;
  }
  return gaps;
}

interface DrawOptions {
  color?: RGB;
  justify?: boolean;
  maxWidth?: number;
  opacity?: number;
}

function drawTokensLine(
  page: PDFPage,
  line: WrappedLine,
  x: number,
  baseline: number,
  fonts: PdfFontSet,
  size: number,
  options: DrawOptions = {},
) {
  const color = options.color ?? PDF_COLORS.body;
  const spaceWidth = fonts.regular.widthOfTextAtSize(" ", size);
  let extra = 0;
  if (options.justify && options.maxWidth) {
    const gaps = countGaps(line.tokens);
    if (gaps > 0) {
      const spare = options.maxWidth - line.width;
      if (spare > 0 && spare < options.maxWidth * 0.4) extra = spare / gaps;
    }
  }
  let cursor = x;
  line.tokens.forEach((token, index) => {
    if (index > 0 && token.spaceBefore) cursor += spaceWidth + extra;
    drawToken(page, token, cursor, baseline, fonts, size, color, options.opacity ?? 1);
    cursor += tokenWidth(token, fonts, size);
  });
}

interface ParagraphOptions {
  size?: number;
  color?: RGB;
  italic?: boolean;
  bold?: boolean;
  x?: number;
  width?: number;
  lineHeight?: number;
  spaceAfter?: number;
  justify?: boolean;
  opacity?: number;
  measureOnly?: boolean;
}

function renderParagraph(flow: Flow, text: string, options: ParagraphOptions = {}) {
  const size = options.size ?? 10.6;
  const lineHeight = options.lineHeight ?? size * 1.56;
  const x = options.x ?? MARGIN_X;
  const width = options.width ?? CONTENT_W;
  const base: InlineStyle = { italic: options.italic, bold: options.bold };
  const tokens = tokenize(parseInline(text), base);
  const lines = wrapTokens(tokens, flow.fonts, size, width);
  const color = options.color ?? PDF_COLORS.body;

  lines.forEach((line, index) => {
    flow.ensure(lineHeight);
    flow.y -= lineHeight;
    const baseline = flow.baselineFor(lineHeight, size, flow.y);
    const last = index === lines.length - 1;
    if (!options.measureOnly) {
      drawTokensLine(flow.page, line, x, baseline, flow.fonts, size, {
        color,
        justify: Boolean(options.justify) && !last,
        maxWidth: width,
        opacity: options.opacity,
      });
    }
  });
  flow.y -= options.spaceAfter ?? 8;
}

function renderHeading(flow: Flow, level: number, text: string) {
  const configs: Record<number, { size: number; before: number; after: number; color: RGB }> = {
    1: { size: 17, before: 22, after: 9, color: PDF_COLORS.ink },
    2: { size: 13, before: 16, after: 5, color: PDF_COLORS.ink },
    3: { size: 11.2, before: 12, after: 3, color: PDF_COLORS.ink },
    4: { size: 9.8, before: 10, after: 2, color: PDF_COLORS.muted },
  };
  const style = configs[Math.min(4, Math.max(1, level))] ?? configs[4];
  const tokens = tokenize(parseInline(text), { bold: true });
  const size = style.size;
  const lineHeight = size * 1.32;
  const lines = wrapTokens(tokens, flow.fonts, size, CONTENT_W);
  const headingHeight = lines.length * lineHeight + style.after + (level === 1 ? 10 : 0);

  if (flow.y < PAGE_H - TOP - 2) flow.y -= style.before;
  // Keep a heading together with the first lines that follow it.
  flow.ensure(headingHeight + 34);

  for (const line of lines) {
    flow.y -= lineHeight;
    const baseline = flow.baselineFor(lineHeight, size, flow.y);
    drawTokensLine(flow.page, line, MARGIN_X, baseline, flow.fonts, size, {
      color: style.color,
      maxWidth: CONTENT_W,
    });
  }

  if (level === 1) {
    flow.y -= 6;
    flow.page.drawRectangle({
      x: MARGIN_X,
      y: flow.y,
      width: 30,
      height: 2,
      color: PDF_COLORS.accent,
    });
    flow.y -= 4;
  }
  flow.y -= style.after;
}

function renderList(flow: Flow, block: Extract<Block, { type: "list" }>) {
  const fonts = flow.fonts;
  const size = 10.5;
  const lineHeight = size * 1.5;
  let number = 0;

  for (const item of block.items) {
    number += 1;
    const level = Math.max(0, Math.min(3, item.level));
    const indent = 6 + level * 16;
    const markerWidth = block.ordered ? 19 : 12;
    const markerX = MARGIN_X + indent;
    const textX = markerX + markerWidth + 3;
    const textWidth = Math.max(80, CONTENT_W - indent - markerWidth - 9);

    let text = item.text;
    let task: boolean | null = null;
    const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (taskMatch) {
      task = taskMatch[1].toLowerCase() === "x";
      text = taskMatch[2];
    }

    const tokens = tokenize(parseInline(text), {});
    const lines = wrapTokens(tokens, fonts, size, textWidth);
    const first = lines[0];

    flow.ensure(lineHeight + 2);
    flow.y -= lineHeight;
    const baseline = flow.baselineFor(lineHeight, size, flow.y);

    if (task !== null) {
      const boxSize = 7.4;
      const boxX = markerX + 1.5;
      const boxY = baseline - 0.6;
      if (task) {
        flow.page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxSize,
          height: boxSize,
          color: PDF_COLORS.accent,
        });
        flow.page.drawLine({
          start: { x: boxX + 1.7, y: boxY + 3.9 },
          end: { x: boxX + 3.2, y: boxY + 2.1 },
          thickness: 1.2,
          color: PDF_COLORS.white,
        });
        flow.page.drawLine({
          start: { x: boxX + 3.2, y: boxY + 2.1 },
          end: { x: boxX + 5.9, y: boxY + 5.5 },
          thickness: 1.2,
          color: PDF_COLORS.white,
        });
      } else {
        flow.page.drawRectangle({
          x: boxX,
          y: boxY,
          width: boxSize,
          height: boxSize,
          borderColor: PDF_COLORS.faint,
          borderWidth: 0.9,
          color: PDF_COLORS.white,
        });
      }
    } else if (block.ordered) {
      const label = clean(`${item.marker}`, fonts);
      const font = fonts.bold;
      const labelWidth = font.widthOfTextAtSize(label, size * 0.95);
      flow.page.drawText(label, {
        x: markerX + markerWidth - labelWidth,
        y: baseline,
        size: size * 0.95,
        font,
        color: PDF_COLORS.accent,
      });
    } else {
      const filled = level === 0;
      flow.page.drawCircle({
        x: markerX + 4.2,
        y: baseline + size * 0.3,
        size: filled ? 2.1 : 1.7,
        color: filled ? PDF_COLORS.accent : PDF_COLORS.faint,
        borderColor: filled ? undefined : PDF_COLORS.faint,
        borderWidth: filled ? 0 : 0.8,
      });
    }

    if (first) {
      drawTokensLine(flow.page, first, textX, baseline, fonts, size, { maxWidth: textWidth });
    }
    for (let index = 1; index < lines.length; index += 1) {
      flow.ensure(lineHeight);
      flow.y -= lineHeight;
      const nextBaseline = flow.baselineFor(lineHeight, size, flow.y);
      drawTokensLine(flow.page, lines[index], textX, nextBaseline, fonts, size, {
        maxWidth: textWidth,
        justify: index < lines.length - 1,
      });
    }
    flow.y -= 3.5;
  }
  flow.y -= 5;
}

function renderQuote(flow: Flow, block: Extract<Block, { type: "quote" }>) {
  const size = 10.3;
  const lineHeight = size * 1.52;
  const x = MARGIN_X + 13;
  const width = CONTENT_W - 13;

  for (const paragraph of block.paragraphs) {
    const tokens = tokenize(parseInline(paragraph), { italic: true });
    const lines = wrapTokens(tokens, flow.fonts, size, width);
    let barPage = flow.page;
    let barTop = 0;
    let barBottom = 0;
    const flushBar = () => {
      if (barTop > barBottom) {
        barPage.drawRectangle({
          x: MARGIN_X + 1,
          y: barBottom,
          width: 2.4,
          height: barTop - barBottom,
          color: PDF_COLORS.accentLine,
        });
      }
      barTop = 0;
      barBottom = 0;
    };
    for (let index = 0; index < lines.length; index += 1) {
      if (flow.y - lineHeight < BOTTOM) {
        flushBar();
        flow.newPage();
        barPage = flow.page;
      }
      if (barTop === 0) barTop = flow.y + 1;
      flow.y -= lineHeight;
      barBottom = flow.y - 1;
      const baseline = flow.baselineFor(lineHeight, size, flow.y);
      drawTokensLine(flow.page, lines[index], x, baseline, flow.fonts, size, {
        color: PDF_COLORS.muted,
        justify: index < lines.length - 1,
        maxWidth: width,
      });
    }
    flushBar();
    flow.y -= 3;
  }
  flow.y -= 9;
}

function wrapCodeLine(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const cleaned = cleanTextForFont(text || " ", true);
  const safe = cleaned.length ? cleaned : " ";
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return [safe];
  const out: string[] = [];
  let rest = safe;
  while (rest.length) {
    let low = 1;
    let high = rest.length;
    let fit = 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (font.widthOfTextAtSize(rest.slice(0, mid), size) <= maxWidth) {
        fit = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    out.push(rest.slice(0, fit));
    rest = rest.slice(fit);
  }
  return out;
}

function renderCode(flow: Flow, block: Extract<Block, { type: "code" }>) {
  const size = 8.7;
  const lineHeight = 12.7;
  const padX = 11;
  const padY = 9;
  const innerWidth = CONTENT_W - padX * 2 - 2;
  const rawLines = block.text.replace(/\r\n?/g, "\n").split("\n");
  const lines: string[] = [];
  for (const raw of rawLines) {
    for (const piece of wrapCodeLine(raw, flow.fonts.code, size, innerWidth)) lines.push(piece);
  }
  if (!lines.length) lines.push(" ");

  flow.ensure(padY * 2 + lineHeight * 2);
  let index = 0;
  while (index < lines.length) {
    const available = flow.y - BOTTOM - padY * 2;
    if (available < lineHeight) {
      flow.newPage();
      continue;
    }
    const fit = Math.max(1, Math.floor(available / lineHeight));
    const chunk = lines.slice(index, index + fit);
    const height = chunk.length * lineHeight + padY * 2;
    flow.y -= height;
    flow.page.drawRectangle({
      x: MARGIN_X,
      y: flow.y,
      width: CONTENT_W,
      height,
      color: PDF_COLORS.codeBg,
      borderColor: PDF_COLORS.codeLine,
      borderWidth: 0.7,
    });
    chunk.forEach((line, lineIndex) => {
      const baseline = flow.y + height - padY - (lineIndex + 1) * lineHeight + lineHeight / 2 + size * 0.24;
      flow.page.drawText(line, {
        x: MARGIN_X + padX,
        y: baseline,
        size,
        font: flow.fonts.code,
        color: PDF_COLORS.body,
      });
    });
    index += chunk.length;
    if (index < lines.length) flow.newPage();
  }
  flow.y -= 10;
}

interface CellLayout {
  lines: WrappedLine[];
  width: number;
}

function layoutCell(
  text: string,
  fonts: PdfFontSet,
  size: number,
  width: number,
  bold: boolean,
): CellLayout {
  const tokens = tokenize(parseInline(text), { bold });
  const lines = wrapTokens(tokens, fonts, size, Math.max(16, width));
  return { lines, width };
}

function renderTable(flow: Flow, block: Extract<Block, { type: "table" }>) {
  const fonts = flow.fonts;
  const columns = Math.max(1, block.header.length);
  const size = 9.3;
  const lineHeight = 13.2;
  const padX = 7;
  const padY = 5.5;

  // Column widths: longer content earns more space, with a sensible floor.
  const weights: number[] = [];
  for (let col = 0; col < columns; col += 1) {
    const headerLength = (block.header[col] ?? "").replace(/[*`_]/g, "").length;
    const cells = block.rows.map((row) => (row[col] ?? "").replace(/[*`_]/g, "").length);
    const sample = cells.length ? cells.slice().sort((a, b) => a - b)[Math.floor(cells.length / 2)] : 0;
    const longest = Math.max(headerLength, sample, 6);
    weights.push(Math.min(34, Math.max(8, longest)));
  }
  const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1;
  let widths = weights.map((weight) => (weight / totalWeight) * CONTENT_W);
  const minWidth = 46;
  let deficit = 0;
  widths = widths.map((width) => {
    if (width < minWidth) {
      deficit += minWidth - width;
      return minWidth;
    }
    return width;
  });
  if (deficit > 0) {
    const flexible = widths.map((width) => Math.max(0, width - minWidth));
    const totalFlexible = flexible.reduce((sum, value) => sum + value, 0) || 1;
    widths = widths.map((width, index) => width - (flexible[index] / totalFlexible) * deficit);
  }
  const totalWidth = widths.reduce((sum, value) => sum + value, 0);
  widths[widths.length - 1] += CONTENT_W - totalWidth;

  const buildRow = (cells: string[], header: boolean) => {
    const layouts = widths.map((width, col) =>
      layoutCell(cells[col] ?? "", fonts, size, width - padX * 2, header),
    );
    const maxLines = Math.max(1, ...layouts.map((layout) => layout.lines.length));
    const height = maxLines * lineHeight + padY * 2;
    return { layouts, height };
  };

  const header = buildRow(block.header, true);
  const rows = block.rows.map((cells) => buildRow(cells, false));

  const drawRow = (row: ReturnType<typeof buildRow>, options: { header?: boolean; zebra?: boolean; last?: boolean }) => {
    flow.y -= row.height;
    const top = flow.y + row.height;
    if (options.header) {
      flow.page.drawRectangle({
        x: MARGIN_X,
        y: flow.y,
        width: CONTENT_W,
        height: row.height,
        color: PDF_COLORS.accentSoft,
      });
      flow.page.drawLine({
        start: { x: MARGIN_X, y: flow.y },
        end: { x: MARGIN_X + CONTENT_W, y: flow.y },
        thickness: 1.1,
        color: PDF_COLORS.accentLine,
      });
    } else {
      if (options.zebra) {
        flow.page.drawRectangle({
          x: MARGIN_X,
          y: flow.y,
          width: CONTENT_W,
          height: row.height,
          color: PDF_COLORS.zebra,
        });
      }
      flow.page.drawLine({
        start: { x: MARGIN_X, y: flow.y },
        end: { x: MARGIN_X + CONTENT_W, y: flow.y },
        thickness: 0.6,
        color: PDF_COLORS.rule,
      });
    }
    let x = MARGIN_X;
    row.layouts.forEach((cell, col) => {
      const color = options.header ? PDF_COLORS.ink : PDF_COLORS.body;
      const align = block.align[col] ?? "left";
      cell.lines.forEach((line, index) => {
        const lineTop = top - padY - index * lineHeight;
        const baseline = lineTop - lineHeight + flow.baselineFor(lineHeight, size, 0);
        let drawX = x + padX;
        if (align === "center") drawX = x + (widths[col] - line.width) / 2;
        if (align === "right") drawX = x + widths[col] - padX - line.width;
        drawTokensLine(flow.page, line, drawX, baseline, fonts, size, { color });
      });
      x += widths[col];
    });
  };

  flow.ensure(header.height + 26);
  drawRow(header, { header: true });
  rows.forEach((row, index) => {
    if (flow.y - row.height < BOTTOM) {
      flow.newPage();
      drawRow(header, { header: true });
    }
    drawRow(row, { zebra: index % 2 === 1, last: index === rows.length - 1 });
  });
  flow.y -= 11;
}

function renderRule(flow: Flow) {
  flow.ensure(20);
  flow.y -= 9;
  flow.page.drawLine({
    start: { x: MARGIN_X, y: flow.y },
    end: { x: MARGIN_X + CONTENT_W, y: flow.y },
    thickness: 0.8,
    color: PDF_COLORS.rule,
  });
  flow.y -= 10;
}

function fitText(text: string, font: PDFFont, size: number, maxWidth: number, embedded: boolean): string {
  const safe = cleanTextForFont(text, embedded);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  const suffix = "...";
  let low = 0;
  let high = safe.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (font.widthOfTextAtSize(safe.slice(0, mid) + suffix, size) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${safe.slice(0, low).trimEnd()}${suffix}`;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function formatDate(date: Date): string {
  try {
    return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/* --------------------------------------------------------------- Document --- */

export interface PdfRenderOptions {
  /** Shows the date and reading time under the title. Default true. */
  meta?: boolean;
  /** Author written into the PDF metadata. */
  author?: string;
  /** Force a date for the cover line and metadata (tests, templates). */
  date?: Date;
}

/** Pulls a leading `# Title` out of the Markdown so the cover does not repeat it. */
export function splitMarkdownTitle(fallback: string, markdown: string): { title: string; body: string } {
  const cleanTitle = fallback
    .replace(/\.(pdf|docx?)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let firstContent = 0;
  while (firstContent < lines.length && !lines[firstContent].trim()) firstContent += 1;
  const first = lines[firstContent] ?? "";
  const match = /^\s{0,3}#\s+(.+?)\s*#*\s*$/.exec(first);
  if (match) {
    const heading = match[1].trim();
    const rest = lines.slice(firstContent + 1).join("\n").replace(/^\s*\n/, "");
    return { title: heading || cleanTitle || "Document", body: rest };
  }
  return { title: cleanTitle || "Document", body: markdown };
}

/**
 * Renders Markdown into a finish-quality PDF. Lato is embedded when it can be
 * loaded; the standard fonts take over otherwise, so this always resolves.
 */
export async function renderMarkdownPdf(
  title: string,
  markdown: string,
  options: PdfRenderOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fonts = await loadPdfFonts(doc);
  const flow = new Flow(doc, fonts);

  const { title: docTitle, body } = splitMarkdownTitle(title, markdown || "");
  const blocks = parseMarkdownBlocks(body);

  // Cover header: accent bar, title, date and reading time.
  const coverTop = flow.y;
  flow.page.drawRectangle({
    x: MARGIN_X,
    y: coverTop - 3,
    width: 38,
    height: 3,
    color: PDF_COLORS.accent,
  });
  flow.y -= 24;

  {
    const tokens = tokenize(parseInline(docTitle), { bold: true });
    const size = 26;
    const lineHeight = size * 1.24;
    const lines = wrapTokens(tokens, fonts, size, CONTENT_W);
    for (const line of lines.slice(0, 4)) {
      flow.ensure(lineHeight);
      flow.y -= lineHeight;
      const baseline = flow.baselineFor(lineHeight, size, flow.y);
      drawTokensLine(flow.page, line, MARGIN_X, baseline, fonts, size, {
        color: PDF_COLORS.ink,
        maxWidth: CONTENT_W,
      });
    }
    flow.y -= 10;
  }

  if (options.meta !== false) {
    const words = wordCount(body.replace(/[#*`>|_-]/g, " "));
    const minutes = Math.max(1, Math.round(words / 200));
    const dateText = formatDate(options.date ?? new Date());
    const meta = `${dateText}   ·   ${minutes} min read`;
    const safe = cleanTextForFont(meta, fonts.embedded);
    flow.page.drawText(safe, {
      x: MARGIN_X,
      y: flow.y - 10,
      size: 9,
      font: fonts.regular,
      color: PDF_COLORS.muted,
    });
    flow.y -= 22;
  }

  flow.page.drawLine({
    start: { x: MARGIN_X, y: flow.y },
    end: { x: MARGIN_X + CONTENT_W, y: flow.y },
    thickness: 0.8,
    color: PDF_COLORS.rule,
  });
  flow.y -= 20;

  let drawn = 0;
  for (const block of blocks) {
    if (block.type === "heading") {
      if (block.level === 1 && drawn === 0) {
        // A first H1 duplicates the cover title when the body already carried it.
        const plain = block.text.replace(/[*`_]/g, "").trim().toLowerCase();
        if (plain === docTitle.trim().toLowerCase()) continue;
      }
      renderHeading(flow, block.level, block.text);
    } else if (block.type === "paragraph") {
      renderParagraph(flow, block.text, { justify: true });
    } else if (block.type === "list") {
      renderList(flow, block);
    } else if (block.type === "code") {
      renderCode(flow, block);
    } else if (block.type === "quote") {
      renderQuote(flow, block);
    } else if (block.type === "table") {
      renderTable(flow, block);
    } else if (block.type === "rule") {
      renderRule(flow);
    }
    drawn += 1;
  }

  if (blocks.length === 0) {
    renderParagraph(flow, "_This document has no body text._", { italic: true, color: PDF_COLORS.muted });
  }

  // Running header on later pages and a footer on every page.
  const total = flow.pages.length;
  flow.pages.forEach((page, index) => {
    const headerTitle = fitText(docTitle, fonts.regular, 8, CONTENT_W, fonts.embedded);
    if (index > 0) {
      page.drawText(headerTitle, {
        x: MARGIN_X,
        y: PAGE_H - 36,
        size: 8,
        font: fonts.regular,
        color: PDF_COLORS.faint,
      });
      page.drawLine({
        start: { x: MARGIN_X, y: PAGE_H - 44 },
        end: { x: MARGIN_X + CONTENT_W, y: PAGE_H - 44 },
        thickness: 0.6,
        color: PDF_COLORS.rule,
      });
    }
    page.drawLine({
      start: { x: MARGIN_X, y: 46 },
      end: { x: MARGIN_X + CONTENT_W, y: 46 },
      thickness: 0.6,
      color: PDF_COLORS.rule,
    });
    page.drawText(headerTitle, {
      x: MARGIN_X,
      y: 32,
      size: 8,
      font: fonts.regular,
      color: PDF_COLORS.muted,
    });
    const pageLabel = cleanTextForFont(`Page ${index + 1} of ${total}`, fonts.embedded);
    const labelWidth = fonts.regular.widthOfTextAtSize(pageLabel, 8);
    page.drawText(pageLabel, {
      x: MARGIN_X + CONTENT_W - labelWidth,
      y: 32,
      size: 8,
      font: fonts.regular,
      color: PDF_COLORS.muted,
    });
  });

  doc.setTitle(docTitle);
  doc.setAuthor(options.author ?? "Lantas");
  doc.setCreator("Lantas");
  doc.setProducer("Lantas");
  doc.setSubject("Document created in Lantas");
  // Fixed dates make the bytes repeatable for the same input.
  const stamp = options.date ?? new Date(0);
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);

  return doc.save({ useObjectStreams: false });
}

/** Back-compat name used by `buildArtifact`. */
export async function pdfFromText(title: string, body: string): Promise<Uint8Array> {
  return renderMarkdownPdf(title, body);
}
