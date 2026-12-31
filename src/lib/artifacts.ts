import { strToU8, zipSync } from "fflate";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import PptxGenJS from "pptxgenjs";
import {
  parseInline,
  parseMarkdownBlocks,
  pdfFromText,
  splitMarkdownTitle,
  type Block,
  type TextRun as InlineRun,
} from "./pdfLayout";
import { pdfDocFromMarkdown, pdfDocToMarkdown, renderStyledPdf, type PdfDoc } from "./pdfDoc";

export { pdfFromText, renderMarkdownPdf } from "./pdfLayout";
export { pdfDocFromMarkdown, pdfDocToMarkdown, renderStyledPdf } from "./pdfDoc";
export type { PdfDoc } from "./pdfDoc";

/**
 * Files the assistant can hand back to the user.
 *
 * The model has no filesystem of its own, so "make me a zip / a pdf / a csv"
 * used to end as a code block. Here the bytes are built in the renderer, kept
 * in memory for the session and saved the moment the user presses Download:
 * the desktop build opens the native save dialog, the browser build uses a
 * blob download. Nothing is written to the workspace unless the user saves it.
 *
 * PDFs are typeset by `pdfLayout.ts` (embedded Lato, real page layout) and
 * DOCX/PPTX use the maintained `docx` and `pptxgenjs` libraries. The document
 * pipeline follows the split GenOffice (Apache-2.0) uses: PDF assembly and
 * layout stay in the renderer instead of calling a server.
 */

export type ArtifactFormat =
  | "txt"
  | "md"
  | "csv"
  | "json"
  | "html"
  | "svg"
  | "pdf"
  | "zip"
  | "docx"
  | "xlsx"
  | "pptx"
  | "png"
  | "jpeg"
  | "stl"
  | "glb"
  | "scad"
  /** Any other extension, kept as written and delivered as UTF-8 text. */
  | "file";

export const ARTIFACT_FORMATS: ArtifactFormat[] = [
  "txt",
  "md",
  "csv",
  "json",
  "html",
  "svg",
  "pdf",
  "zip",
  "docx",
  "xlsx",
  "pptx",
  "png",
  "jpeg",
  "stl",
  "glb",
  "scad",
];

const MIME: Record<ArtifactFormat, string> = {
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  csv: "text/csv;charset=utf-8",
  json: "application/json;charset=utf-8",
  html: "text/html;charset=utf-8",
  svg: "image/svg+xml;charset=utf-8",
  pdf: "application/pdf",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpeg: "image/jpeg",
  stl: "model/stl",
  glb: "model/gltf-binary",
  scad: "text/plain;charset=utf-8",
  file: "application/octet-stream",
};

const EXTENSION: Record<string, ArtifactFormat> = {
  txt: "txt",
  text: "txt",
  log: "txt",
  md: "md",
  markdown: "md",
  csv: "csv",
  tsv: "csv",
  json: "json",
  html: "html",
  htm: "html",
  svg: "svg",
  pdf: "pdf",
  zip: "zip",
  docx: "docx",
  doc: "docx",
  xlsx: "xlsx",
  xls: "xlsx",
  pptx: "pptx",
  ppt: "pptx",
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  stl: "stl",
  glb: "glb",
  gltf: "glb",
  scad: "scad",
};

/** Extensions that are plain text even though they are not in the table above. */
const TEXT_MIME: Record<string, string> = {
  gcode: "text/plain;charset=utf-8",
  nc: "text/plain;charset=utf-8",
  stl: "model/stl",
  obj: "model/obj",
  scad: "text/plain;charset=utf-8",
  tex: "application/x-tex",
  py: "text/x-python;charset=utf-8",
  js: "text/javascript;charset=utf-8",
  ts: "text/plain;charset=utf-8",
  sh: "application/x-sh;charset=utf-8",
  yml: "text/yaml;charset=utf-8",
  yaml: "text/yaml;charset=utf-8",
  toml: "text/plain;charset=utf-8",
  ics: "text/calendar;charset=utf-8",
  vcf: "text/vcard;charset=utf-8",
  srt: "text/plain;charset=utf-8",
  vtt: "text/vtt;charset=utf-8",
  xml: "application/xml;charset=utf-8",
  sql: "application/sql;charset=utf-8",
  r: "text/plain;charset=utf-8",
};

export interface ArtifactEntry {
  name: string;
  content: string;
}

export interface BuiltArtifact {
  filename: string;
  format: ArtifactFormat;
  mime: string;
  bytes: Uint8Array;
  /** Original editable text for a generated document (markdown, csv, html…). */
  source?: string;
  /** Original entries for a zip, kept so the side panel can list and edit them. */
  entries?: ArtifactEntry[];
  /** Editable styled document for a PDF, kept so the live editor sees block styles. */
  pdfDoc?: PdfDoc;
}

export interface ArtifactSource {
  content?: string;
  entries?: ArtifactEntry[];
  pdfDoc?: PdfDoc;
}

/** `report.PDF` -> `pdf`; an extension with no builder stays `file`. */
export function detectFormat(filename: string): ArtifactFormat {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase() ?? "";
  return EXTENSION[ext] ?? "file";
}

function sanitizeName(name: string, fallback: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 96);
  return clean || fallback;
}

function friendlyTitle(stem: string): string {
  const cleaned = stem.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "Document";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatDateLong(date: Date): string {
  try {
    return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function readingMinutes(body: string): number {
  const words = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*`>|_-]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/* ----------------------------------------------------------------- OOXML --- */

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types";

/** Text that is legal inside an XML text node, with XML entities escaped. */
function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Control characters are not allowed in XML 1.0 at all.
    .replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD]/g, "");
}

function packageZip(parts: Record<string, string>): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const [path, xml] of Object.entries(parts)) files[path] = strToU8(xml);
  return zipSync(files, { level: 6 });
}

function contentTypes(overrides: Record<string, string>): string {
  return [
    XML_HEAD,
    `<Types xmlns="${NS_CT}">`,
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    ...Object.entries(overrides).map(
      ([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`,
    ),
    "</Types>",
  ].join("");
}

function rootRels(target: string): string {
  return [
    XML_HEAD,
    `<Relationships xmlns="${NS_RELS}">`,
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/>`,
    "</Relationships>",
  ].join("");
}

/* ------------------------------------------------------------------ DOCX --- */

const DOCX_ACCENT = "3F6FD1";
const DOCX_INK = "1B1E23";
const DOCX_BODY = "2E3239";
const DOCX_MUTED = "636B76";
const DOCX_PAPER_LINE = "E3E6EB";

function docxInline(runs: InlineRun[], options: { size?: number; color?: string; bold?: boolean; italics?: boolean } = {}): TextRun[] {
  return runs
    .filter((run) => run.text.length > 0)
    .map(
      (run) =>
        new TextRun({
          text: run.text,
          bold: run.bold || options.bold || false,
          italics: run.italic || options.italics || false,
          strike: run.strike || false,
          font: run.code ? "Consolas" : undefined,
          size: run.code ? Math.round((options.size ?? 22) * 0.92) : options.size ?? 22,
          color: run.accent ? DOCX_ACCENT : options.color ?? DOCX_BODY,
        }),
    );
}

function docxCodeBlock(text: string): Table {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const children = lines.map(
    (line) =>
      new Paragraph({
        spacing: { after: 0, line: 240 },
        children: [
          new TextRun({
            text: line.length ? line : " ",
            font: "Consolas",
            size: 17,
            color: DOCX_BODY,
          }),
        ],
      }),
  );
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F5F6F8" },
            margins: { top: 140, bottom: 140, left: 200, right: 200 },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: "E5E8EE" },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: "E5E8EE" },
              left: { style: BorderStyle.SINGLE, size: 4, color: "E5E8EE" },
              right: { style: BorderStyle.SINGLE, size: 4, color: "E5E8EE" },
            },
            children,
          }),
        ],
      }),
    ],
  });
}

function docxTable(block: Extract<Block, { type: "table" }>): Table {
  const columns = Math.max(1, block.header.length);
  const cell = (text: string, header: boolean, rowIndex: number) => {
    const runs = parseInline(text);
    const paragraphs = [
      new Paragraph({
        spacing: { after: 0, line: 260 },
        children: docxInline(runs, {
          size: 20,
          bold: header,
          color: header ? DOCX_INK : DOCX_BODY,
        }),
      }),
    ];
    return new TableCell({
      shading: header
        ? { type: ShadingType.CLEAR, color: "auto", fill: "EEF3FD" }
        : rowIndex % 2 === 1
          ? { type: ShadingType.CLEAR, color: "auto", fill: "F8F9FB" }
          : undefined,
      margins: { top: 90, bottom: 90, left: 130, right: 130 },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 3, color: DOCX_PAPER_LINE },
        bottom: { style: BorderStyle.SINGLE, size: 3, color: DOCX_PAPER_LINE },
        left: { style: BorderStyle.SINGLE, size: 3, color: DOCX_PAPER_LINE },
        right: { style: BorderStyle.SINGLE, size: 3, color: DOCX_PAPER_LINE },
      },
      children: paragraphs,
    });
  };

  const rows: TableRow[] = [];
  rows.push(
    new TableRow({
      tableHeader: true,
      children: block.header.map((text, index) => cell(text ?? "", true, 0)),
    }),
  );
  block.rows.forEach((row, rowIndex) => {
    const cells: TableCell[] = [];
    for (let col = 0; col < columns; col += 1) cells.push(cell(row[col] ?? "", false, rowIndex));
    rows.push(new TableRow({ children: cells }));
  });
  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows });
}

function docxBlockChildren(block: Block): Array<Paragraph | Table> {
  switch (block.type) {
    case "heading": {
      const sizes: Record<number, number> = { 1: 34, 2: 27, 3: 23, 4: 21 };
      const before: Record<number, number> = { 1: 320, 2: 260, 3: 200, 4: 160 };
      const after: Record<number, number> = { 1: 140, 2: 90, 3: 60, 4: 40 };
      const level = Math.min(4, Math.max(1, block.level));
      return [
        new Paragraph({
          keepNext: true,
          spacing: { before: before[level], after: after[level], line: 280 },
          border:
            level === 1
              ? {
                  bottom: {
                    style: BorderStyle.SINGLE,
                    size: 10,
                    color: DOCX_ACCENT,
                    space: 5,
                  },
                }
              : undefined,
          children: docxInline(parseInline(block.text), {
            size: sizes[level],
            bold: true,
            color: level === 4 ? DOCX_MUTED : DOCX_INK,
          }),
        }),
      ];
    }
    case "paragraph":
      return [
        new Paragraph({
          spacing: { after: 160, line: 300 },
          alignment: AlignmentType.LEFT,
          children: docxInline(parseInline(block.text)),
        }),
      ];
    case "list": {
      const out: Paragraph[] = [];
      let number = 0;
      for (const item of block.items) {
        number += 1;
        const level = Math.max(0, Math.min(3, item.level));
        let text = item.text;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        let prefix: InlineRun[] = [];
        if (task) {
          const done = task[1].toLowerCase() === "x";
          text = task[2];
          prefix = [{ text: done ? "☑ " : "☐ ", accent: done }];
        }
        const runs = [...(prefix.length ? prefix : block.ordered ? [{ text: `${item.marker} `, bold: true, accent: true }] : []), ...parseInline(text)];
        if (block.ordered) {
          // Keep each item as its own numbered paragraph with the original marker
          // so lists that start at 3 or restart stay faithful.
          out.push(
            new Paragraph({
              spacing: { after: 70, line: 290 },
              indent: { left: 520 + level * 360, hanging: 280 },
              children: docxInline(runs),
            }),
          );
        } else {
          out.push(
            new Paragraph({
              bullet: { level },
              spacing: { after: 70, line: 290 },
              children: docxInline(runs),
            }),
          );
        }
      }
      void number;
      return out;
    }
    case "code":
      return [docxCodeBlock(block.text)];
    case "quote":
      return block.paragraphs.map(
        (paragraph) =>
          new Paragraph({
            spacing: { after: 110, line: 290 },
            indent: { left: 340 },
            border: {
              left: { style: BorderStyle.SINGLE, size: 16, color: "C3D3F3", space: 10 },
            },
            children: docxInline(parseInline(paragraph), {
              italics: true,
              color: DOCX_MUTED,
            }),
          }),
      );
    case "table":
      return [docxTable(block)];
    case "rule":
      return [
        new Paragraph({
          spacing: { before: 140, after: 180 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: DOCX_PAPER_LINE, space: 1 } },
          children: [new TextRun({ text: "" })],
        }),
      ];
    default:
      return [];
  }
}

async function docxFromText(rawTitle: string, body: string): Promise<Uint8Array> {
  const { title, body: markdown } = splitMarkdownTitle(rawTitle, body || "");
  const blocks = parseMarkdownBlocks(markdown);
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({
      spacing: { before: 60, after: 40 },
      children: [new TextRun({ text: "▬▬", color: DOCX_ACCENT, size: 16, bold: true })],
    }),
    new Paragraph({
      spacing: { after: 120, line: 320 },
      children: [new TextRun({ text: title, size: 52, bold: true, color: DOCX_INK })],
    }),
    new Paragraph({
      spacing: { after: 220 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: DOCX_PAPER_LINE, space: 10 } },
      children: [
        new TextRun({
          text: `${formatDateLong(new Date())}   ·   ${readingMinutes(markdown)} min read`,
          size: 18,
          color: DOCX_MUTED,
        }),
      ],
    }),
  );

  let drawn = 0;
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1 && drawn === 0) {
      const plain = block.text.replace(/[*`_]/g, "").trim().toLowerCase();
      if (plain === title.trim().toLowerCase()) continue;
    }
    children.push(...docxBlockChildren(block));
    drawn += 1;
  }
  if (!blocks.length) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: "This document has no body text.", italics: true, color: DOCX_MUTED })],
      }),
    );
  }

  const doc = new Document({
    creator: "Lantas",
    title,
    description: "Document created in Lantas",
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: 22, color: DOCX_BODY },
          paragraph: { spacing: { after: 140, line: 300 } },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "lantas-ordered",
          levels: [0, 1, 2, 3].map((level) => ({
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.LEFT,
            style: { paragraph: { indent: { left: 720 + level * 360, hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                spacing: { after: 60 },
                border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: DOCX_PAPER_LINE, space: 4 } },
                children: [new TextRun({ text: title, size: 16, color: "8D95A1" })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                    size: 16,
                    color: DOCX_MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}

/* ------------------------------------------------------------------ XLSX --- */

/** A small RFC 4180 reader: quoted cells, doubled quotes, blank lines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/\r\n?/g, "\n");
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length ? rows : [["Copy goes here."]];
}

function columnName(index: number): string {
  let name = "";
  let value = index;
  while (value >= 0) {
    name = String.fromCharCode(65 + (value % 26)) + name;
    value = Math.floor(value / 26) - 1;
  }
  return name;
}

const XLSX_STYLES = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3">
<font><sz val="11"/><color rgb="FF2E3239"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><sz val="11"/><color rgb="FF2E3239"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF3F6FD1"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FFE3E6EB"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2">
<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyAlignment="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyBorder="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function xlsxFromCsv(body: string, rawTitle: string): Uint8Array {
  const rows = parseCsv(body || "Copy goes here.");
  const columns = Math.max(...rows.map((row) => row.length), 1);
  const isNumeric = (value: string) =>
    /^-?\d+(\.\d+)?$/.test(value.trim()) && !/^0\d/.test(value.trim()) && value.trim() !== "";
  const sheetRows = rows.map((row, rowIndex) => {
    const header = rowIndex === 0 && rows.length > 1;
    const cells: string[] = [];
    for (let col = 0; col < columns; col += 1) {
      const value = row[col] ?? "";
      const ref = `${columnName(col)}${rowIndex + 1}`;
      const style = header ? ' s="1"' : ' s="0"';
      if (!header && isNumeric(value)) {
        cells.push(`<c r="${ref}"${style}><v>${value.trim()}</v></c>`);
      } else {
        cells.push(
          `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`,
        );
      }
    }
    return `<row r="${rowIndex + 1}">${cells.join("")}</row>`;
  });

  // Column widths follow the widest visible cell, kept readable.
  const widths: number[] = [];
  for (let col = 0; col < columns; col += 1) {
    let widest = 9;
    for (const row of rows) {
      const value = (row[col] ?? "").replace(/\s+/g, " ");
      widest = Math.max(widest, Math.min(46, value.length + 2));
    }
    widths.push(widest);
  }
  const cols = `<cols>${widths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("")}</cols>`;
  const lastRef = `${columnName(columns - 1)}${rows.length}`;
  const filter = rows.length > 1 ? `<autoFilter ref="A1:${lastRef}"/>` : "";
  const sheetName = (rawTitle || rows[0]?.[0] || "Sheet1").replace(/[\\/?*[\]:]/g, "-").slice(0, 28) || "Sheet1";

  const sheet = `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>${cols}<sheetData>${sheetRows.join("")}</sheetData>${filter}</worksheet>`;
  const workbook = `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  return packageZip({
    "[Content_Types].xml": contentTypes({
      "/xl/workbook.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
      "/xl/worksheets/sheet1.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
      "/xl/styles.xml": "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    }),
    "_rels/.rels": rootRels("xl/workbook.xml"),
    "xl/workbook.xml": workbook,
    "xl/_rels/workbook.xml.rels": `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": XLSX_STYLES,
  });
}

/* ------------------------------------------------------------------ PPTX --- */

export interface Slide {
  title: string;
  bullets: string[];
}

/** `# Title` then bullets; a `---` line starts the next slide. */
export function parseSlides(body: string): Slide[] {
  const chunks = (body || "# Untitled").replace(/\r\n?/g, "\n").split(/^\s*---+$/m);
  const slides: Slide[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0].replace(/^#+\s*/, "");
    slides.push({
      title: first || `Slide ${slides.length + 1}`,
      bullets: lines.slice(1).map((line) => line.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "")),
    });
  }
  return slides.length ? slides : [{ title: "Untitled", bullets: [] }];
}

/** The deck a PPTX build will contain, from the same title and body. */
export function pptxSlides(rawTitle: string, body: string): Slide[] {
  const { body: markdown } = splitMarkdownTitle(rawTitle, body || "");
  return parseSlides(markdown);
}

async function pptxFromText(rawTitle: string, body: string): Promise<Uint8Array> {
  const { title, body: markdown } = splitMarkdownTitle(rawTitle, body || "");
  const slides = parseSlides(markdown);
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = title;
  pptx.author = "Lantas";
  pptx.company = "Lantas";
  pptx.subject = "Presentation created in Lantas";
  pptx.theme = {
    headFontFace: "Aptos Display",
    bodyFontFace: "Aptos",
  };

  const INK = "1B1E23";
  const BODY = "2E3239";
  const MUTED = "636B76";
  const ACCENT = "3F6FD1";
  const RULE = "E3E6EB";
  const bar = pptx.ShapeType.rect;

  slides.forEach((slideData, index) => {
    const slide = pptx.addSlide();
    slide.background = { color: index === 0 ? "F7F9FC" : "FFFFFF" };

    if (index === 0 && slideData.bullets.length === 0) {
      // Title slide: accent bar, large title, subtitle line.
      slide.addShape(bar, { x: 0.6, y: 1.55, w: 0.95, h: 0.09, fill: { color: ACCENT }, line: { color: ACCENT, width: 0 } });
      slide.addText(slideData.title, {
        x: 0.6,
        y: 1.85,
        w: 12,
        h: 2.1,
        fontFace: "Aptos Display",
        fontSize: 40,
        bold: true,
        color: INK,
        valign: "top",
        fit: "shrink",
      });
      slide.addText(`${formatDateLong(new Date())}   ·   Prepared with Lantas`, {
        x: 0.62,
        y: 4.15,
        w: 9,
        h: 0.4,
        fontFace: "Aptos",
        fontSize: 13,
        color: MUTED,
      });
      slide.addShape(bar, { x: 0.6, y: 6.55, w: 12.1, h: 0.02, fill: { color: RULE }, line: { color: RULE, width: 0 } });
      return;
    }

    // Content slide: top accent tick, title, hairline, bullets.
    slide.addShape(bar, { x: 0.6, y: 0.42, w: 0.42, h: 0.07, fill: { color: ACCENT }, line: { color: ACCENT, width: 0 } });
    slide.addText(slideData.title || `Slide ${index + 1}`, {
      x: 0.6,
      y: 0.56,
      w: 11.9,
      h: 0.86,
      fontFace: "Aptos Display",
      fontSize: 28,
      bold: true,
      color: INK,
      valign: "middle",
      fit: "shrink",
    });
    slide.addShape(bar, { x: 0.6, y: 1.5, w: 12.1, h: 0.014, fill: { color: RULE }, line: { color: RULE, width: 0 } });

    if (slideData.bullets.length) {
      const items = slideData.bullets.map((line) => {
        const clean = line.replace(/\*\*/g, "").replace(/`/g, "");
        const indent = /^  +/.test(line) ? 1 : 0;
        return {
          text: clean,
          options: {
            bullet: { code: "2022" },
            breakLine: true,
            indentLevel: indent,
            paraSpaceAfter: 10,
            color: BODY,
            fontSize: 18,
            fontFace: "Aptos",
          },
        };
      });
      slide.addText(items, {
        x: 0.72,
        y: 1.78,
        w: 11.8,
        h: 4.85,
        valign: "top",
        color: BODY,
        fontFace: "Aptos",
        fontSize: 18,
        lineSpacingMultiple: 1.15,
        fit: "shrink",
      });
    }

    slide.addShape(bar, { x: 0.6, y: 6.94, w: 12.1, h: 0.012, fill: { color: RULE }, line: { color: RULE, width: 0 } });
    slide.addText(title, {
      x: 0.6,
      y: 7.02,
      w: 9,
      h: 0.3,
      fontFace: "Aptos",
      fontSize: 10,
      color: MUTED,
      valign: "middle",
    });
    slide.addText(`${index + 1}`, {
      x: 12,
      y: 7.02,
      w: 0.7,
      h: 0.3,
      fontFace: "Aptos",
      fontSize: 10,
      color: MUTED,
      align: "right",
      valign: "middle",
    });
  });

  const data = await pptx.write({ outputType: "arraybuffer" });
  return new Uint8Array(data as ArrayBuffer);
}

/* ------------------------------------------------------------------ Raster --- */

/**
 * Pixels for a PNG or JPEG come from the SVG the model wrote. The renderer's
 * canvas is the only image decoder the app can rely on, so this path needs a
 * window; it never runs on a server.
 */
async function rasterizeSvg(svg: string, kind: "png" | "jpeg"): Promise<Uint8Array> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw new Error("PNG and JPEG are built in the app window, not in this context.");
  }
  const markup = svg.trim();
  if (!/^<svg[\s>]/i.test(markup)) {
    throw new Error("For PNG or JPEG, pass SVG markup as the content (start with <svg).");
  }
  const image = new Image();
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("The SVG could not be drawn. Check that it is valid markup."));
    image.src = source;
  });
  const naturalWidth = image.naturalWidth || 1600;
  const naturalHeight = image.naturalHeight || Math.round(naturalWidth * 0.5625);
  const width = Math.max(320, Math.min(4096, naturalWidth));
  const height = Math.max(1, Math.round(width * (naturalHeight / naturalWidth)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This window has no 2D canvas.");
  if (kind === "jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, kind === "png" ? "image/png" : "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("The image could not be encoded.");
  return new Uint8Array(await blob.arrayBuffer());
}

/* ------------------------------------------------------------- Building --- */

export async function buildArtifact(input: {
  name: string;
  format?: string;
  content?: string;
  /** Raw bytes as base64, for any binary file the model builds itself. */
  base64?: string;
  files?: ArtifactEntry[];
  pdfDoc?: PdfDoc;
}): Promise<BuiltArtifact> {
  const rawName = sanitizeName(input.name || "", "download");
  const requestedRaw = input.format?.trim().toLowerCase().replace(/^\./, "");
  const requested = requestedRaw === "jpg" ? "jpeg" : requestedRaw;
  const namedExt = /\.([a-z0-9]+)$/i.exec(rawName)?.[1]?.toLowerCase() ?? "";
  const knownExt = EXTENSION[namedExt];

  let format: ArtifactFormat;
  if (requested && (ARTIFACT_FORMATS as string[]).includes(requested)) {
    format = requested as ArtifactFormat;
  } else if (knownExt) {
    format = knownExt;
  } else if (namedExt) {
    // An extension the app has no builder for (.gcode, .stl, .tex …) is kept
    // exactly as written and delivered as UTF-8, rather than renamed to .txt.
    format = "file";
  } else if (requested && /^[a-z0-9]+$/.test(requested)) {
    format = "file";
  } else {
    format = "txt";
  }

  const sameExt =
    namedExt &&
    (knownExt === format ||
      (format === "jpeg" && /^jpe?g$/.test(namedExt)) ||
      (format === "file" && namedExt === requested));
  const filename =
    format === "file"
      ? namedExt
        ? rawName
        : `${rawName}.${requested || "bin"}`
      : sameExt
        ? rawName
        : `${rawName.replace(/\.[a-z0-9]+$/i, "")}.${format === "jpeg" ? "jpg" : format}`;
  const content = input.content ?? "";
  const entries = (input.files ?? []).filter((file) => file && file.name);
  const stem = filename.replace(/\.[a-z0-9]+$/i, "");

  // A model can send any binary file (an ICO, a WAV, a font, a compiled
  // archive) as base64. Keep the exact bytes and the requested name; the side
  // preview shows the file card and Download saves it as is.
  if (typeof input.base64 === "string" && input.base64.trim()) {
    const raw = input.base64.trim().replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    try {
      const binary = atob(raw);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const mime = format === "file" ? (TEXT_MIME[namedExt || requested || ""] ?? MIME.file) : MIME[format];
      return {
        filename,
        format,
        mime,
        bytes,
        source: format === "file" && /^(text|application\/(json|xml|sql|x-tex))/i.test(mime) ? new TextDecoder().decode(bytes) : undefined,
      };
    } catch {
      throw new Error("The base64 payload is not valid. Send the file bytes as standard base64.");
    }
  }

  if (format === "docx") {
    return { filename, format, mime: MIME.docx, bytes: await docxFromText(stem, content), source: content };
  }

  if (format === "xlsx") {
    return { filename, format, mime: MIME.xlsx, bytes: xlsxFromCsv(content, stem), source: content };
  }

  if (format === "pptx") {
    return { filename, format, mime: MIME.pptx, bytes: await pptxFromText(stem, content), source: content };
  }

  if (format === "png" || format === "jpeg") {
    return { filename, format, mime: MIME[format], bytes: await rasterizeSvg(content, format), source: content };
  }

  if (format === "file") {
    const mime = TEXT_MIME[namedExt || requested || ""] ?? MIME.file;
    return { filename, format, mime, bytes: strToU8(content), source: content };
  }

  if (format === "zip") {
    const used = new Set<string>();
    const archive: Record<string, Uint8Array> = {};
    const list = entries.length > 0 ? entries : [{ name: `${stem}.txt`, content }];
    list.forEach((file, index) => {
      let name = sanitizeName(file.name, `file-${index + 1}.txt`);
      if (!/\.[a-z0-9]+$/i.test(name)) name += ".txt";
      let unique = name;
      let n = 2;
      while (used.has(unique)) {
        unique = name.replace(/(\.[a-z0-9]+)$/i, `-${n}$1`);
        n += 1;
      }
      used.add(unique);
      archive[unique] = strToU8(file.content ?? "");
    });
    return {
      filename,
      format,
      mime: MIME.zip,
      bytes: zipSync(archive, { level: 6 }),
      entries: list.map((file) => ({ name: file.name, content: file.content ?? "" })),
    };
  }

  if (format === "pdf") {
    const pdfDoc = input.pdfDoc ?? pdfDocFromMarkdown(friendlyTitle(stem), content);
    return {
      filename,
      format,
      mime: MIME.pdf,
      bytes: await renderStyledPdf(pdfDoc),
      source: content || pdfDocToMarkdown(pdfDoc),
      pdfDoc,
    };
  }

  return { filename, format, mime: MIME[format], bytes: strToU8(content), source: content };
}

/**
 * Wraps bytes that were produced elsewhere (an edited PDF, an image decoder)
 * into the same shape `buildArtifact` returns, so it can be stashed as a card.
 */
export function artifactFromBytes(
  filename: string,
  bytes: Uint8Array,
  format?: ArtifactFormat,
): BuiltArtifact {
  const clean = sanitizeName(filename || "download", "download");
  const ext = /\.([a-z0-9]+)$/i.exec(clean)?.[1]?.toLowerCase() ?? "";
  const resolved = format ?? EXTENSION[ext] ?? "file";
  const finalName = /\.[a-z0-9]+$/i.test(clean)
    ? clean
    : `${clean}.${resolved === "jpeg" ? "jpg" : resolved === "file" ? "bin" : resolved}`;
  return {
    filename: finalName,
    format: resolved,
    mime: MIME[resolved] ?? MIME.file,
    bytes,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* ------------------------------------------------------------- Registry --- */

interface Held {
  blob: Blob;
  filename: string;
  format: ArtifactFormat;
  bytes: number;
  source?: string;
  entries?: ArtifactEntry[];
  pdfDoc?: PdfDoc;
}

const held = new Map<string, Held>();

/** Keep the bytes for this session and return the id the transcript renders. */
export function stashArtifact(
  built: BuiltArtifact,
  existingId?: string,
  source?: ArtifactSource,
): string {
  const id = existingId ?? `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  held.set(id, {
    // The Uint8Array is an ArrayBufferView, which Blob accepts directly.
    blob: new Blob([built.bytes as unknown as BlobPart], { type: built.mime }),
    filename: built.filename,
    format: built.format,
    bytes: built.bytes.length,
    source: source?.content ?? built.source,
    entries: source?.entries ?? built.entries,
    pdfDoc: source?.pdfDoc ?? built.pdfDoc,
  });
  return id;
}

/** The editable source kept beside a generated artifact (markdown, CSV, HTML…). */
export function artifactSource(id: string): ArtifactSource | null {
  const item = held.get(id);
  if (!item) return null;
  if (item.source === undefined && item.entries === undefined) return null;
  return { content: item.source, entries: item.entries, pdfDoc: item.pdfDoc };
}

/** Replace an artifact's bytes under the same id after an edit in the Workbench. */
export function updateArtifact(id: string, built: BuiltArtifact, source?: ArtifactSource): boolean {
  if (!held.has(id)) return false;
  held.set(id, {
    blob: new Blob([built.bytes as unknown as BlobPart], { type: built.mime }),
    filename: built.filename,
    format: built.format,
    bytes: built.bytes.length,
    source: source?.content ?? built.source,
    entries: source?.entries ?? built.entries,
    pdfDoc: source?.pdfDoc ?? built.pdfDoc,
  });
  return true;
}

export function hasArtifact(id: string): boolean {
  return held.has(id);
}

export function artifactMeta(id: string): { filename: string; format: ArtifactFormat; bytes: number } | null {
  const item = held.get(id);
  return item ? { filename: item.filename, format: item.format, bytes: item.bytes } : null;
}

/** A blob URL for previews. Caller should revoke it when finished. */
export function artifactObjectUrl(id: string): string | null {
  const item = held.get(id);
  if (!item) return null;
  return URL.createObjectURL(item.blob);
}

/** The bytes of a file delivered earlier in this session, for follow-up edits. */
export async function artifactBytes(id: string): Promise<Uint8Array | null> {
  const item = held.get(id);
  if (!item) return null;
  try {
    return new Uint8Array(await item.blob.arrayBuffer());
  } catch {
    return null;
  }
}

let cachedTauri: boolean | null = null;
async function isTauri(): Promise<boolean> {
  if (cachedTauri !== null) return cachedTauri;
  cachedTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  return cachedTauri;
}

/**
 * Save where the platform prefers: a native save dialog on desktop, the
 * browser's downloads folder otherwise. Returns "cancelled" when the user
 * closes the dialog, and "missing" when the session no longer holds the bytes.
 */
export async function saveArtifact(id: string): Promise<"saved" | "cancelled" | "missing"> {
  const item = held.get(id);
  if (!item) return "missing";

  if (await isTauri()) {
    try {
      const [{ save }, { writeFile }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("@tauri-apps/plugin-fs"),
      ]);
      const target = await save({ defaultPath: item.filename });
      if (!target) return "cancelled";
      await writeFile(target, new Uint8Array(await item.blob.arrayBuffer()));
      return "saved";
    } catch {
      // Fall through to the browser path so a missing dialog plugin still saves.
    }
  }

  const url = URL.createObjectURL(item.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = item.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
