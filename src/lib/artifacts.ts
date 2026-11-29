import { strToU8, zipSync } from "fflate";

/**
 * Files the assistant can hand back to the user.
 *
 * The model has no filesystem of its own, so "make me a zip / a pdf / a csv"
 * used to end as a code block. Here the bytes are built in the renderer, kept
 * in memory for the session and saved the moment the user presses Download:
 * the desktop build opens the native save dialog, the browser build uses a
 * blob download. Nothing is written to the workspace unless the user saves it.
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
}

/** `report.PDF` -> `pdf`; unknown extensions fall back to text. */
export function detectFormat(filename: string): ArtifactFormat {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase() ?? "";
  return EXTENSION[ext] ?? "txt";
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

/* ------------------------------------------------------------------ PDF --- */

/** Helvetica only covers WinAnsi; common typography is folded, the rest is '?'. */
function asciiText(value: string): string {
  return value
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/\t/g, "  ")
    .replace(/[^\x20-\x7e]/g, "?");
}

function escapePdf(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapLine(text: string, maxChars: number): string[] {
  if (!text) return [""];
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxChars) {
      line += ` ${word}`;
    } else {
      out.push(line);
      line = word;
    }
    while (line.length > maxChars) {
      out.push(line.slice(0, maxChars));
      line = line.slice(maxChars);
    }
  }
  out.push(line);
  return out;
}

interface PdfLine {
  text: string;
  size: number;
  font: "F1" | "F2";
  leading: number;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 62;

/**
 * A small, valid PDF 1.4 with Helvetica text and real page breaks. Enough for
 * reports, letters and exports; deliberately not a layout engine.
 */
export function pdfFromText(title: string, body: string): Uint8Array {
  const lines: PdfLine[] = [];
  const heading = asciiText(title.trim()).slice(0, 120) || "Document";
  for (const part of wrapLine(heading, 46)) {
    lines.push({ text: part, size: 19, font: "F2", leading: 26 });
  }
  lines.push({ text: "", size: 11, font: "F1", leading: 16 });

  for (const paragraph of asciiText(body).replace(/\r\n?/g, "\n").split("\n")) {
    for (const part of wrapLine(paragraph, 92)) {
      lines.push({ text: part, size: 11, font: "F1", leading: 15.5 });
    }
  }

  const pages: string[] = [];
  const usable = PAGE_H - MARGIN * 2;
  let cursor = 0;
  while (cursor < lines.length || pages.length === 0) {
    let used = 0;
    const page: string[] = [];
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (used + line.leading > usable && page.length > 0) break;
      used += line.leading;
      page.push(
        `BT /${line.font} ${line.size} Tf ${MARGIN} ${PAGE_H - MARGIN - used + line.size * 0.35} Td (${escapePdf(
          line.text,
        )}) Tj ET`,
      );
      cursor += 1;
    }
    pages.push(page.join("\n"));
  }

  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 5 + index * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  objects.push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  objects.push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  );
  pages.forEach((stream, index) => {
    const contentId = 6 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.push(`<< /Length ${strToU8(stream).length} >>\nstream\n${stream}\nendstream`);
  });

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(strToU8(out).length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = strToU8(out).length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return strToU8(out);
}

/* ----------------------------------------------------------------- OOXML --- */

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const CT = "application/vnd.openxmlformats-officedocument";

/** Text that is legal inside an XML text node, with the five entities escaped. */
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
    `<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="${target}"/>`,
    "</Relationships>",
  ].join("");
}

/* ------------------------------------------------------------------ DOCX --- */

const DOCX_STYLES = `${XML_HEAD}<w:styles xmlns:w="${NS_W}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
</w:styles>`;

/** Markdown headings, blank lines and list dashes map onto Word paragraphs. */
function docxFromText(body: string): Uint8Array {
  const paragraphs: string[] = [];
  for (const raw of (body || "Copy goes here.").replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimRight();
    if (!line.trim()) {
      paragraphs.push("<w:p/>");
      continue;
    }
    let style = "";
    let text = line;
    if (/^#\s+/.test(line)) {
      style = "Title";
      text = line.replace(/^#\s+/, "");
    } else if (/^##\s+/.test(line)) {
      style = "Heading1";
      text = line.replace(/^##\s+/, "");
    } else if (/^###+\s+/.test(line)) {
      style = "Heading2";
      text = line.replace(/^###+\s+/, "");
    } else if (/^[-*]\s+/.test(line)) {
      text = `\u2022 ${line.replace(/^[-*]\s+/, "")}`;
    }
    const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
    paragraphs.push(
      `<w:p>${pPr}<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`,
    );
  }

  const document = [
    XML_HEAD,
    `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}">`,
    `<w:body>${paragraphs.join("")}`,
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>',
    "</w:body></w:document>",
  ].join("");

  return packageZip({
    "[Content_Types].xml": contentTypes({
      "/word/document.xml": `${CT}.wordprocessingml.document.main+xml`,
      "/word/styles.xml": `${CT}.wordprocessingml.styles+xml`,
    }),
    "_rels/.rels": rootRels("word/document.xml"),
    "word/document.xml": document,
    "word/styles.xml": DOCX_STYLES,
    "word/_rels/document.xml.rels": `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/styles" Target="styles.xml"/></Relationships>`,
  });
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

function xlsxFromCsv(body: string): Uint8Array {
  const rows = parseCsv(body);
  const sheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
      const numeric = /^-?\d+(\.\d+)?$/.test(value.trim()) && !/^0\d/.test(value.trim());
      return numeric
        ? `<c r="${ref}"><v>${value.trim()}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    });
    return `<row r="${rowIndex + 1}">${cells.join("")}</row>`;
  });
  const name = rows[0]?.[0]?.trim().slice(0, 28) || "Sheet1";

  const sheet = `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}"><sheetData>${sheetRows.join("")}</sheetData></worksheet>`;
  const workbook = `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}"><sheets><sheet name="${xmlEscape(name).replace(/[\\/?*\[\]:]/g, "-") || "Sheet1"}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  return packageZip({
    "[Content_Types].xml": contentTypes({
      "/xl/workbook.xml": `${CT}.spreadsheetml.sheet.main+xml`,
      "/xl/worksheets/sheet1.xml": `${CT}.spreadsheetml.worksheet+xml`,
    }),
    "_rels/.rels": rootRels("xl/workbook.xml"),
    "xl/workbook.xml": workbook,
    "xl/_rels/workbook.xml.rels": `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
  });
}

/* ------------------------------------------------------------------ PPTX --- */

interface Slide {
  title: string;
  bullets: string[];
}

/** `# Title` then bullets; a `---` line starts the next slide. */
function parseSlides(body: string): Slide[] {
  const chunks = (body || "# Untitled").replace(/\r\n?/g, "\n").split(/^\s*---+\s*$/m);
  const slides: Slide[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0].replace(/^#+\s*/, "");
    slides.push({
      title: first || `Slide ${slides.length + 1}`,
      bullets: lines.slice(1).map((line) => line.replace(/^[-*]\s+/, "")),
    });
  }
  return slides.length ? slides : [{ title: "Untitled", bullets: [] }];
}

const PP_GRP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function placeholderShape(
  id: number,
  name: string,
  type: "title" | "body",
  x: number,
  y: number,
  cx: number,
  cy: number,
): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${type === "title" ? ' type="title"' : ' idx="1"'}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`;
}

const PP_THEME = `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F3864"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="2C6A4E"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

const PP_SLIDE_SIZE = { cx: 12192000, cy: 6858000 };

function slideXml(slide: Slide): string {
  const title = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3200" b="1" dirty="0"/><a:t>${xmlEscape(slide.title)}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const paragraphs = slide.bullets.length
    ? slide.bullets
    : [""];
  const bodyParagraphs = paragraphs
    .map(
      (line) =>
        `<a:p><a:pPr marL="285750" indent="-285750"><a:buFont typeface="Arial"/><a:buChar char="\u2022"/></a:pPr><a:r><a:rPr lang="en-US" sz="1800" dirty="0"/><a:t>${xmlEscape(line)}</a:t></a:r></a:p>`,
    )
    .join("");
  const body = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${bodyParagraphs}</p:txBody></p:sp>`;
  return `${XML_HEAD}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${PP_GRP}${title}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function pptxFromText(body: string): Uint8Array {
  const slides = parseSlides(body);
  const titleBox = { x: 838200, y: 365125, cx: 10515600, cy: 1325563 };
  const bodyBox = { x: 838200, y: 1825625, cx: 10515600, cy: 4351338 };

  const master = `${XML_HEAD}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${PP_GRP}${placeholderShape(2, "Title Placeholder 1", "title", titleBox.x, titleBox.y, titleBox.cx, titleBox.cy)}${placeholderShape(3, "Content Placeholder 2", "body", bodyBox.x, bodyBox.y, bodyBox.cx, bodyBox.cy)}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200" b="1"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const layout = `${XML_HEAD}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="obj" preserve="1"><p:cSld name="Title and Content"><p:spTree>${PP_GRP}${placeholderShape(2, "Title 1", "title", titleBox.x, titleBox.y, titleBox.cx, titleBox.cy)}${placeholderShape(3, "Content 2", "body", bodyBox.x, bodyBox.y, bodyBox.cx, bodyBox.cy)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

  const parts: Record<string, string> = {};
  const overrides: Record<string, string> = {
    "/ppt/presentation.xml": `${CT}.presentationml.presentation.main+xml`,
    "/ppt/slideMasters/slideMaster1.xml": `${CT}.presentationml.slideMaster+xml`,
    "/ppt/slideLayouts/slideLayout1.xml": `${CT}.presentationml.slideLayout+xml`,
    "/ppt/theme/theme1.xml": `${CT}.theme+xml`,
  };

  parts["ppt/slideMasters/slideMaster1.xml"] = master;
  parts["ppt/slideLayouts/slideLayout1.xml"] = layout;
  parts["ppt/theme/theme1.xml"] = PP_THEME;
  parts["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${NS_R}/theme" Target="../theme/theme1.xml"/></Relationships>`;
  parts["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;

  const slideIds: string[] = [];
  slides.forEach((slide, index) => {
    const part = `/ppt/slides/slide${index + 1}.xml`;
    overrides[part] = `${CT}.presentationml.slide+xml`;
    parts[`ppt/slides/slide${index + 1}.xml`] = slideXml(slide);
    parts[`ppt/slides/_rels/slide${index + 1}.xml.rels`] = `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`;
    slideIds.push(`<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`);
  });

  parts["ppt/presentation.xml"] = `${XML_HEAD}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join("")}</p:sldIdLst><p:sldSz cx="${PP_SLIDE_SIZE.cx}" cy="${PP_SLIDE_SIZE.cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  parts["ppt/_rels/presentation.xml.rels"] = `${XML_HEAD}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${NS_R}/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slides.map((_, index) => `<Relationship Id="rId${index + 2}" Type="${NS_R}/slide" Target="slides/slide${index + 1}.xml"/>`).join("")}</Relationships>`;
  parts["[Content_Types].xml"] = contentTypes(overrides);
  parts["_rels/.rels"] = rootRels("ppt/presentation.xml");

  return packageZip(parts);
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
  files?: ArtifactEntry[];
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

  if (format === "docx") {
    return { filename, format, mime: MIME.docx, bytes: docxFromText(content) };
  }

  if (format === "xlsx") {
    return { filename, format, mime: MIME.xlsx, bytes: xlsxFromCsv(content) };
  }

  if (format === "pptx") {
    return { filename, format, mime: MIME.pptx, bytes: pptxFromText(content) };
  }

  if (format === "png" || format === "jpeg") {
    return { filename, format, mime: MIME[format], bytes: await rasterizeSvg(content, format) };
  }

  if (format === "file") {
    const mime = TEXT_MIME[namedExt || requested || ""] ?? MIME.file;
    return { filename, format, mime, bytes: strToU8(content) };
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
    return { filename, format, mime: MIME.zip, bytes: zipSync(archive, { level: 6 }) };
  }

  if (format === "pdf") {
    return { filename, format, mime: MIME.pdf, bytes: pdfFromText(stem, content) };
  }

  return { filename, format, mime: MIME[format], bytes: strToU8(content) };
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
}

const held = new Map<string, Held>();

/** Keep the bytes for this session and return the id the transcript renders. */
export function stashArtifact(built: BuiltArtifact, existingId?: string): string {
  const id = existingId ?? `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  held.set(id, {
    // The Uint8Array is an ArrayBufferView, which Blob accepts directly.
    blob: new Blob([built.bytes as unknown as BlobPart], { type: built.mime }),
    filename: built.filename,
    format: built.format,
    bytes: built.bytes.length,
  });
  return id;
}

export function hasArtifact(id: string): boolean {
  return held.has(id);
}

export function artifactMeta(id: string): { filename: string; format: ArtifactFormat; bytes: number } | null {
  const item = held.get(id);
  return item ? { filename: item.filename, format: item.format, bytes: item.bytes } : null;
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
