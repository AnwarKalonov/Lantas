import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { strFromU8, unzipSync } from "fflate";
import { cx } from "../lib/util";
import {
  PREVIEW_CATEGORY_LABELS,
  PREVIEW_EXTENSIONS,
  listPreviewExtensions,
  resetPreviewExtensions,
  setPreviewExtensionEnabled,
  subscribePreviewExtensions,
  type PreviewCategory,
  type PreviewExtensionState,
} from "../lib/previewExtensions";
import { Markdown } from "./Transcript";
import { Icon } from "./Icons";

/* ───────────────────────────── shared helpers ───────────────────────────── */

function Pickable({
  children,
  source,
  onSelect,
  className,
}: {
  children: ReactNode;
  source: string;
  onSelect?: (text: string, label: string) => void;
  className?: string;
}) {
  return (
    <div
      className={cx("wb-selectable wb-doc wb-doc-pad", className)}
      onMouseUp={() => {
        const selected = window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "";
        if (selected.length >= 2) onSelect?.(selected, `${source} · preview`);
      }}
    >
      {children}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

function useObjectUrl(bytes: Uint8Array | null, mime: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!bytes) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, mime]);
  return url;
}

/* ───────────────────────────── tables and JSON ───────────────────────────── */

/** Parses CSV/TSV text, including quoted cells with commas and newlines. */
export function parseDelimited(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((entry) => entry.length > 0) || row.length > 1) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((entry) => entry.length > 0) || row.length > 1) rows.push(row);
  }
  return rows;
}

export function CsvTable({
  text,
  delimiter = ",",
  maxRows = 1000,
  maxCols = 80,
}: {
  text: string;
  delimiter?: string;
  maxRows?: number;
  maxCols?: number;
}) {
  const all = useMemo(() => parseDelimited(text, delimiter), [text, delimiter]);
  if (all.length === 0) return <div className="wb-note">No rows yet.</div>;
  const rows = all.slice(0, maxRows + 1);
  const header = rows[0] ?? [];
  const width = Math.min(maxCols, Math.max(...rows.map((row) => row.length), 1));
  const clippedRows = all.length > maxRows;
  const clippedCols = Math.max(...rows.map((row) => row.length)) > maxCols;
  return (
    <div className="wb-table-wrap">
      <table className="wb-table pe-table">
        <thead>
          <tr>
            {Array.from({ length: width }).map((_, i) => (
              <th key={i}>{header[i] ?? ""}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, r) => (
            <tr key={r}>
              {Array.from({ length: width }).map((_, c) => (
                <td key={c}>{row[c] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(clippedRows || clippedCols) && (
        <p className="wb-fine-print">
          Showing {Math.min(maxRows, all.length - 1)} of {all.length - 1} rows
          {clippedCols ? ` and ${maxCols} columns` : ""}. The file itself is complete.
        </p>
      )}
    </div>
  );
}

function jsonSummary(value: unknown): string {
  if (Array.isArray(value)) return `array with ${value.length} item${value.length === 1 ? "" : "s"}`;
  if (value && typeof value === "object") {
    const count = Object.keys(value as Record<string, unknown>).length;
    return `object with ${count} key${count === 1 ? "" : "s"}`;
  }
  return typeof value;
}

export function JsonPreview({
  text,
  name,
  onSelect,
}: {
  text: string;
  name: string;
  onSelect?: (text: string, label: string) => void;
}) {
  const parsed = useMemo(() => {
    const raw = text.trim();
    if (!raw) return { text: "", note: "This file is empty." };
    try {
      const value = JSON.parse(raw);
      return { text: JSON.stringify(value, null, 2), note: `Valid JSON · ${jsonSummary(value)}.` };
    } catch {
      // JSON Lines: one object per line is valid data even when the whole file is not one value.
      const lines = raw.split(/\r?\n/).filter((line) => line.trim());
      if (lines.length > 1) {
        try {
          const values = lines.map((line) => JSON.parse(line) as unknown);
          return {
            text: values.map((value) => JSON.stringify(value)).join("\n"),
            note: `Valid JSON Lines · ${values.length} records.`,
          };
        } catch {
          /* fall through to the plain text view */
        }
      }
      return { text: raw, note: "Not valid JSON. Showing the raw text." };
    }
  }, [text]);
  return (
    <Pickable source={name} onSelect={onSelect}>
      <p className="pe-caption">{parsed.note}</p>
      <pre className="wb-pre">{parsed.text}</pre>
    </Pickable>
  );
}

/* ───────────────────────────── audio, video, fonts ───────────────────────────── */

const AUDIO_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  flac: "audio/flac",
  opus: "audio/ogg; codecs=opus",
  aiff: "audio/aiff",
  aif: "audio/aiff",
};

const VIDEO_MIME: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/mp4",
  ogv: "video/ogg",
};

function extOf(name: string): string {
  return /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
}

export function AudioPreview({ bytes, name }: { bytes: Uint8Array | null; name: string }) {
  const url = useObjectUrl(bytes, AUDIO_MIME[extOf(name)] ?? "audio/mpeg");
  if (!url) return <div className="wb-note">Reading {name}…</div>;
  return (
    <div className="pe-media">
      <div className="pe-media-icon">
        <Icon name="music" size={20} />
      </div>
      <strong className="pe-media-name">{name}</strong>
      <span className="wb-muted">{formatSize(bytes?.length ?? 0)} · audio</span>
      <audio className="pe-audio" controls src={url} preload="metadata">
        Your Mac cannot play this audio format in the preview.
      </audio>
    </div>
  );
}

export function VideoPreview({ bytes, name }: { bytes: Uint8Array | null; name: string }) {
  const url = useObjectUrl(bytes, VIDEO_MIME[extOf(name)] ?? "video/mp4");
  if (!url) return <div className="wb-note">Reading {name}…</div>;
  return (
    <div className="pe-video-wrap">
      <video className="pe-video" controls playsInline src={url}>
        Your Mac cannot play this video format in the preview.
      </video>
      <span className="wb-muted pe-media-meta">
        {name} · {formatSize(bytes?.length ?? 0)}
      </span>
    </div>
  );
}

export function FontPreview({
  bytes,
  name,
  onSelect,
}: {
  bytes: Uint8Array | null;
  name: string;
  onSelect?: (text: string, label: string) => void;
}) {
  const url = useObjectUrl(bytes, "font/ttf");
  const [family, setFamily] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const familyRef = useRef<string>("");

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const unique = `LantasPreview_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    let face: FontFace | null = null;
    try {
      face = new FontFace(unique, `url(${url})`);
      void face
        .load()
        .then((loaded) => {
          if (cancelled) return;
          document.fonts.add(loaded);
          familyRef.current = unique;
          setFamily(unique);
          setError(null);
        })
        .catch(() => {
          if (!cancelled) setError("This font file could not be loaded by the preview.");
        });
    } catch {
      setError("This font file could not be loaded by the preview.");
    }
    return () => {
      cancelled = true;
      if (familyRef.current && face) {
        try {
          document.fonts.delete(face);
        } catch {
          /* the face was never added */
        }
      }
    };
  }, [url]);

  return (
    <Pickable source={name} onSelect={onSelect}>
      {error && <div className="wb-error">{error}</div>}
      {!error && !family && <div className="wb-note">Loading typeface…</div>}
      {family && (
        <div className="pe-font" style={{ fontFamily: `${family}, sans-serif` }}>
          <p className="pe-font-display">The quick brown fox jumps over the lazy dog</p>
          <p className="pe-font-line">ABCDEFGHIJKLMNOPQRSTUVWXYZ</p>
          <p className="pe-font-line">abcdefghijklmnopqrstuvwxyz 0123456789</p>
          <p className="pe-font-small">
            Lantas can preview this typeface without installing it. Edit any file that uses it and the preview updates.
          </p>
        </div>
      )}
    </Pickable>
  );
}

/* ───────────────────────────── office documents ───────────────────────────── */

function xmlDocument(xml: string): Document {
  if (typeof DOMParser === "undefined") throw new Error("This document needs the desktop app to read.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("This file is not readable.");
  return doc;
}

function elements(parent: Document | Element, tag: string): Element[] {
  return Array.from(parent.getElementsByTagName(tag));
}

function elementText(parent: Document | Element, tag: string): string {
  return elements(parent, tag)
    .map((node) => node.textContent ?? "")
    .join("");
}

function unzipText(files: Record<string, Uint8Array>, path: string): string | null {
  const entry = files[path];
  if (!entry) return null;
  try {
    return strFromU8(entry);
  } catch {
    return null;
  }
}

function readDocxMarkdown(files: Record<string, Uint8Array>): string {
  const xml = unzipText(files, "word/document.xml");
  if (!xml) throw new Error("No document text was found in this .docx file.");
  const doc = xmlDocument(xml);
  const paragraphs = elements(doc, "w:p");
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const text = elementText(paragraph, "w:t").replace(/\s+/g, (space) => (space.includes("\n") ? "\n" : " ")).trim();
    if (!text) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      continue;
    }
    const style = elements(paragraph, "w:pStyle")[0]?.getAttribute("w:val") ?? "";
    const heading = /^Heading\s*(\d)/i.exec(style);
    if (/^Title$/i.test(style)) lines.push(`# ${text}`);
    else if (heading) lines.push(`${"#".repeat(Math.min(6, Number(heading[1]) + 1))} ${text}`);
    else if (elements(paragraph, "w:numPr").length) lines.push(`- ${text}`);
    else if (/^ListParagraph$/i.test(style)) lines.push(`- ${text}`);
    else lines.push(text, "");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

interface SheetData {
  name: string;
  rows: string[][];
}

function columnIndex(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase() ?? "";
  let value = 0;
  for (const ch of letters) value = value * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, value - 1);
}

function readXlsxSheets(files: Record<string, Uint8Array>): SheetData[] {
  const sharedXml = unzipText(files, "xl/sharedStrings.xml");
  const shared: string[] = [];
  if (sharedXml) {
    const doc = xmlDocument(sharedXml);
    for (const item of elements(doc, "si")) shared.push(elementText(item, "t"));
  }
  const workbookXml = unzipText(files, "xl/workbook.xml");
  const names: string[] = [];
  if (workbookXml) {
    const doc = xmlDocument(workbookXml);
    for (const sheet of elements(doc, "sheet")) {
      names.push(sheet.getAttribute("name") ?? `Sheet ${names.length + 1}`);
    }
  }
  const sheetPaths = Object.keys(files)
    .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(path))
    .sort((a, b) => {
      const na = Number(/sheet(\d+)\.xml/i.exec(a)?.[1] ?? 0);
      const nb = Number(/sheet(\d+)\.xml/i.exec(b)?.[1] ?? 0);
      return na - nb;
    });
  if (sheetPaths.length === 0) throw new Error("No sheets were found in this .xlsx file.");
  const sheets: SheetData[] = [];
  for (let index = 0; index < sheetPaths.length; index += 1) {
    const xml = unzipText(files, sheetPaths[index]);
    if (!xml) continue;
    const doc = xmlDocument(xml);
    const rows: string[][] = [];
    let nextRow = 0;
    for (const cell of elements(doc, "c")) {
      const ref = cell.getAttribute("r") ?? "";
      const rowDigits = Number(/\d+/.exec(ref.replace(/^[A-Z]+/i, ""))?.[0] ?? 0);
      const r = rowDigits > 0 ? rowDigits - 1 : nextRow;
      nextRow = r;
      const c = ref ? columnIndex(ref) : 0;
      const type = cell.getAttribute("t") ?? "";
      let value = "";
      if (type === "s") {
        const idx = Number(elements(cell, "v")[0]?.textContent ?? -1);
        value = Number.isFinite(idx) ? shared[idx] ?? "" : "";
      } else if (type === "inlineStr") {
        value = elementText(cell, "t");
      } else if (type === "b") {
        value = elements(cell, "v")[0]?.textContent === "1" ? "TRUE" : "FALSE";
      } else {
        value = elements(cell, "v")[0]?.textContent ?? elementText(cell, "t");
      }
      if (value === "") continue;
      while (rows.length <= r) rows.push([]);
      if (c <= 400) rows[r][c] = value;
    }
    const cleaned = rows.filter((row) => row && row.some((entry) => entry !== undefined && entry !== ""));
    for (const row of cleaned) {
      for (let c = 0; c < row.length; c += 1) if (row[c] === undefined) row[c] = "";
    }
    sheets.push({ name: names[index] ?? `Sheet ${index + 1}`, rows: cleaned });
  }
  return sheets;
}

interface SlideData {
  title: string;
  lines: string[];
}

function readPptxSlides(files: Record<string, Uint8Array>): SlideData[] {
  const slidePaths = Object.keys(files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((a, b) => {
      const na = Number(/slide(\d+)\.xml/i.exec(a)?.[1] ?? 0);
      const nb = Number(/slide(\d+)\.xml/i.exec(b)?.[1] ?? 0);
      return na - nb;
    });
  if (slidePaths.length === 0) throw new Error("No slides were found in this .pptx file.");
  const slides: SlideData[] = [];
  for (const path of slidePaths) {
    const xml = unzipText(files, path);
    if (!xml) continue;
    const doc = xmlDocument(xml);
    const paragraphs = elements(doc, "a:p")
      .map((p) => elementText(p, "a:t").trim())
      .filter(Boolean);
    slides.push({
      title: paragraphs[0] ?? `Slide ${slides.length + 1}`,
      lines: paragraphs.slice(1),
    });
  }
  return slides;
}

function XlsxPreview({ sheets, name, onSelect }: { sheets: SheetData[]; name: string; onSelect?: (text: string, label: string) => void }) {
  const [active, setActive] = useState(0);
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  if (!sheet) return <div className="wb-note">This workbook has no sheets with data.</div>;
  const width = Math.min(100, Math.max(1, ...sheet.rows.map((row) => row.length)));
  const shown = sheet.rows.slice(0, 1000);
  return (
    <Pickable source={name} onSelect={onSelect}>
      {sheets.length > 1 && (
        <div className="pe-sheet-tabs" role="tablist" aria-label="Sheets">
          {sheets.map((entry, index) => (
            <button
              key={`${entry.name}-${index}`}
              type="button"
              role="tab"
              aria-selected={index === active}
              className={cx("pe-sheet-tab", index === active && "is-active")}
              onClick={() => setActive(index)}
            >
              {entry.name}
            </button>
          ))}
        </div>
      )}
      {sheet.rows.length === 0 ? (
        <div className="wb-note">This sheet is empty.</div>
      ) : (
        <div className="wb-table-wrap">
          <table className="wb-table pe-table">
            <tbody>
              {shown.map((row, r) => (
                <tr key={r}>
                  {Array.from({ length: width }).map((_, c) => (
                    <td key={c}>{row[c] ?? ""}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {sheet.rows.length > shown.length && (
            <p className="wb-fine-print">
              Showing {shown.length} of {sheet.rows.length} rows. Save the file to open it in a spreadsheet app.
            </p>
          )}
        </div>
      )}
    </Pickable>
  );
}

function PptxPreview({ slides, name, onSelect }: { slides: SlideData[]; name: string; onSelect?: (text: string, label: string) => void }) {
  return (
    <Pickable source={name} onSelect={onSelect}>
      <div className="wb-slides pe-deck">
        {slides.map((slide, index) => (
          <article className="wb-slide" key={index}>
            <span className="wb-slide-num">{index + 1}</span>
            <strong>{slide.title || "Slide"}</strong>
            {slide.lines.length > 0 && (
              <ul>
                {slide.lines.slice(0, 10).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>
    </Pickable>
  );
}

export function OfficePreview({
  kind,
  bytes,
  name,
  onSelect,
}: {
  kind: "docx" | "xlsx" | "pptx";
  bytes: Uint8Array | null;
  name: string;
  onSelect?: (text: string, label: string) => void;
}) {
  const parsed = useMemo(() => {
    if (!bytes) return { error: null as string | null };
    try {
      const files = unzipSync(bytes) as Record<string, Uint8Array>;
      if (kind === "docx") return { markdown: readDocxMarkdown(files), error: null };
      if (kind === "xlsx") return { sheets: readXlsxSheets(files), error: null };
      return { slides: readPptxSlides(files), error: null };
    } catch (error) {
      return { error: error instanceof Error ? error.message : `Could not read this .${kind} file.` };
    }
  }, [bytes, kind]);

  if (!bytes) return <div className="wb-note">Reading {name}…</div>;
  if (parsed.error) {
    return (
      <div className="wb-binary">
        <div className="wb-binary-card">
          <span className="wb-binary-icon">
            <Icon name="doc" size={22} />
          </span>
          <strong>{name}</strong>
          <span className="wb-muted">{parsed.error}</span>
          <p className="wb-fine-print">Lantas could not unpack this file. It may be password protected or an older format.</p>
        </div>
      </div>
    );
  }
  if (parsed.sheets) return <XlsxPreview sheets={parsed.sheets} name={name} onSelect={onSelect} />;
  if (parsed.slides) return <PptxPreview slides={parsed.slides} name={name} onSelect={onSelect} />;
  return (
    <Pickable source={name} onSelect={onSelect}>
      {parsed.markdown && parsed.markdown.trim() ? (
        <Markdown text={parsed.markdown} />
      ) : (
        <div className="wb-note">This document has no text to show.</div>
      )}
    </Pickable>
  );
}

/* ───────────────────────────── archives ───────────────────────────── */

interface ZipEntry {
  name: string;
  size: number;
}

export function ZipPreview({ bytes, name, onSelect }: { bytes: Uint8Array | null; name: string; onSelect?: (text: string, label: string) => void }) {
  const parsed = useMemo(() => {
    if (!bytes) return { entries: [] as ZipEntry[], error: null as string | null, text: null as string | null, textName: "" };
    try {
      const files = unzipSync(bytes) as Record<string, Uint8Array>;
      const entries = Object.entries(files)
        .filter(([path]) => !path.endsWith("/"))
        .map(([path, data]) => ({ name: path, size: data.length }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { entries, error: null, text: null as string | null, textName: "" };
    } catch (error) {
      return {
        entries: [] as ZipEntry[],
        error: error instanceof Error ? error.message : "Could not read this archive.",
        text: null as string | null,
        textName: "",
      };
    }
  }, [bytes]);
  const [openName, setOpenName] = useState<string | null>(null);
  const openText = useMemo(() => {
    if (!bytes || !openName) return null;
    if (!/\.(txt|md|json|csv|tsv|xml|html|htm|css|js|ts|yml|yaml|log|srt|vtt|ics|svg|py|sh)$/i.test(openName)) return null;
    try {
      const files = unzipSync(bytes) as Record<string, Uint8Array>;
      const data = files[openName];
      if (!data || data.length > 400_000) return null;
      return strFromU8(data);
    } catch {
      return null;
    }
  }, [bytes, openName]);
  if (!bytes) return <div className="wb-note">Reading {name}…</div>;
  if (parsed.error) return <div className="wb-error">{parsed.error}</div>;
  return (
    <Pickable source={name} onSelect={onSelect}>
      <p className="pe-caption">
        {parsed.entries.length} file{parsed.entries.length === 1 ? "" : "s"} ·{" "}
        {formatSize(parsed.entries.reduce((total, entry) => total + entry.size, 0))} unpacked
      </p>
      <div className="pe-zip-list">
        {parsed.entries.slice(0, 400).map((entry) => (
          <button
            key={entry.name}
            type="button"
            className={cx("pe-zip-row", openName === entry.name && "is-active")}
            onClick={() => setOpenName((current) => (current === entry.name ? null : entry.name))}
          >
            <Icon name="file" size={12} />
            <span className="pe-zip-name">{entry.name}</span>
            <span className="pe-zip-size">{formatSize(entry.size)}</span>
          </button>
        ))}
        {parsed.entries.length > 400 && <p className="wb-fine-print">+{parsed.entries.length - 400} more files.</p>}
      </div>
      {openName && openText !== null && (
        <div className="pe-zip-preview">
          <p className="pe-caption">{openName}</p>
          <pre className="wb-pre">{openText.slice(0, 40_000)}</pre>
        </div>
      )}
      {openName && openText === null && (
        <p className="wb-fine-print">This file is binary or too large to show as text. Unzip it to open it.</p>
      )}
    </Pickable>
  );
}

/* ───────────────────────────── notebooks, captions, calendars ───────────────────────────── */

interface NotebookCell {
  kind: "markdown" | "code" | "raw";
  source: string;
  output: string;
}

export function NotebookPreview({ text, name, onSelect }: { text: string; name: string; onSelect?: (text: string, label: string) => void }) {
  const parsed = useMemo(() => {
    try {
      const data = JSON.parse(text) as {
        cells?: Array<{
          cell_type?: string;
          source?: string | string[];
          outputs?: Array<{ text?: string | string[]; data?: Record<string, unknown> }>;
        }>;
      };
      const cells: NotebookCell[] = (data.cells ?? []).map((cell) => {
        const source = Array.isArray(cell.source) ? cell.source.join("") : String(cell.source ?? "");
        const outputs: string[] = [];
        for (const output of cell.outputs ?? []) {
          const raw = output.text ?? output.data?.["text/plain"];
          if (Array.isArray(raw)) outputs.push(raw.join(""));
          else if (typeof raw === "string") outputs.push(raw);
        }
        return {
          kind: cell.cell_type === "markdown" ? "markdown" : cell.cell_type === "code" ? "code" : "raw",
          source,
          output: outputs.join("\n").trim(),
        };
      });
      return { cells, error: null as string | null };
    } catch {
      return { cells: [] as NotebookCell[], error: "This notebook is not valid JSON." };
    }
  }, [text]);
  if (parsed.error) return <div className="wb-error">{parsed.error}</div>;
  if (parsed.cells.length === 0) return <div className="wb-note">This notebook has no cells.</div>;
  return (
    <Pickable source={name} onSelect={onSelect} className="pe-notebook">
      {parsed.cells.map((cell, index) => (
        <section key={index} className={cx("pe-nb-cell", `is-${cell.kind}`)}>
          <span className="pe-nb-tag">{cell.kind === "markdown" ? "Markdown" : cell.kind === "code" ? `In [${index + 1}]` : "Raw"}</span>
          {cell.kind === "markdown" ? (
            <Markdown text={cell.source} />
          ) : (
            <pre className="wb-pre">{cell.source}</pre>
          )}
          {cell.output && (
            <div className="pe-nb-output">
              <span className="pe-nb-tag">Out</span>
              <pre className="wb-pre">{cell.output}</pre>
            </div>
          )}
        </section>
      ))}
    </Pickable>
  );
}

interface Cue {
  time: string;
  text: string;
}

function parseTime(value: string): string {
  const clean = value.trim().replace(",", ".");
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(clean);
  if (!match) return value.trim();
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const base = hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
  return match[4] ? `${base}.${match[4].slice(0, 2).padEnd(2, "0")}` : base;
}

function parseCues(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (/^WEBVTT/i.test(lines[0])) lines.shift();
    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endRaw] = lines[timingIndex].split("-->");
    const end = (endRaw ?? "").trim().split(/\s+/)[0] ?? "";
    const textLines = lines.slice(timingIndex + 1).filter((line) => !/^(NOTE|STYLE|REGION)\b/.test(line));
    if (!textLines.length) continue;
    cues.push({ time: `${parseTime(startRaw ?? "")} – ${parseTime(end)}`, text: textLines.join(" ") });
  }
  return cues;
}

export function SubtitlesPreview({ text, name, onSelect }: { text: string; name: string; onSelect?: (text: string, label: string) => void }) {
  const cues = useMemo(() => parseCues(text), [text]);
  if (!cues.length) return <div className="wb-note">No caption cues were found in this file.</div>;
  return (
    <Pickable source={name} onSelect={onSelect}>
      <p className="pe-caption">{cues.length} caption{cues.length === 1 ? "" : "s"}</p>
      <ol className="pe-cues">
        {cues.map((cue, index) => (
          <li key={index} className="pe-cue">
            <span className="pe-cue-time">{cue.time}</span>
            <span className="pe-cue-text">{cue.text}</span>
          </li>
        ))}
      </ol>
    </Pickable>
  );
}

interface CalendarEvent {
  summary: string;
  start: string;
  end: string;
  location: string;
  description: string;
}

function formatIcsDate(raw: string): string {
  const value = raw.trim();
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value);
  if (!match) return value;
  const [, year, month, day, hour, minute, , utc] = match;
  if (!hour) return `${year}-${month}-${day}`;
  return `${year}-${month}-${day} ${hour}:${minute}${utc ? " UTC" : ""}`;
}

function parseIcs(text: string): CalendarEvent[] {
  const unfolded = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "");
  const events: CalendarEvent[] = [];
  const blocks = unfolded.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [];
  for (const block of blocks) {
    const fields: Record<string, string> = {};
    for (const line of block.split("\n")) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const rawKey = line.slice(0, colon);
      const key = rawKey.split(";")[0].toUpperCase();
      const value = line.slice(colon + 1).replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";");
      fields[key] = value;
    }
    events.push({
      summary: fields.SUMMARY || "(No title)",
      start: fields.DTSTART ? formatIcsDate(fields.DTSTART) : "",
      end: fields.DTEND ? formatIcsDate(fields.DTEND) : "",
      location: fields.LOCATION ?? "",
      description: fields.DESCRIPTION ?? "",
    });
  }
  return events;
}

export function IcsPreview({ text, name, onSelect }: { text: string; name: string; onSelect?: (text: string, label: string) => void }) {
  const events = useMemo(() => parseIcs(text), [text]);
  if (!events.length) return <div className="wb-note">No events were found in this calendar file.</div>;
  return (
    <Pickable source={name} onSelect={onSelect}>
      <p className="pe-caption">{events.length} event{events.length === 1 ? "" : "s"}</p>
      <ul className="pe-events">
        {events.map((event, index) => (
          <li key={index} className="pe-event">
            <strong>{event.summary}</strong>
            {(event.start || event.end) && (
              <span className="pe-event-time">
                {event.start}
                {event.end ? ` → ${event.end}` : ""}
              </span>
            )}
            {event.location && <span className="pe-event-meta">{event.location}</span>}
            {event.description && <span className="pe-event-meta">{event.description}</span>}
          </li>
        ))}
      </ul>
    </Pickable>
  );
}

/* ───────────────────────────── extensions manager ───────────────────────────── */

function groupExtensions(items: PreviewExtensionState[]): Array<{ category: PreviewCategory; items: PreviewExtensionState[] }> {
  const order: PreviewCategory[] = ["image", "document", "data", "media", "code", "model", "archive", "other"];
  return order
    .map((category) => ({ category, items: items.filter((item) => item.category === category) }))
    .filter((group) => group.items.length > 0);
}

export function PreviewExtensionsPanel({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<PreviewExtensionState[]>(() => listPreviewExtensions());
  const refresh = useCallback(() => setItems(listPreviewExtensions()), []);
  useEffect(() => subscribePreviewExtensions(refresh), [refresh]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const enabled = items.filter((item) => item.enabled).length;
  const groups = useMemo(() => groupExtensions(items), [items]);
  return (
    <div className="pe-overlay" role="presentation" onClick={onClose}>
      <div
        className="pe-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Preview extensions"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="pe-head">
          <div>
            <strong>Preview extensions</strong>
            <p>
              {enabled} of {items.length} on. Each extension adds a viewer for one family of files in this panel.
            </p>
          </div>
          <button type="button" className="wb-icon-btn" onClick={onClose} aria-label="Close preview extensions">
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="pe-body">
          {groups.map((group) => (
            <section key={group.category} className="pe-group">
              <h4>{PREVIEW_CATEGORY_LABELS[group.category]}</h4>
              {group.items.map((item) => (
                <label key={item.id} className={cx("pe-row", item.enabled && "is-on")}>
                  <input
                    type="checkbox"
                    checked={item.enabled}
                    onChange={(event) => setPreviewExtensionEnabled(item.id, event.target.checked)}
                  />
                  <span className="pe-row-main">
                    <span className="pe-row-name">{item.name}</span>
                    <span className="pe-row-desc">{item.description}</span>
                    <span className="pe-row-ext">
                      {item.extensions.slice(0, 10).map((ext) => (
                        <span key={ext} className="pe-ext-chip">
                          {ext}
                        </span>
                      ))}
                      {item.extensions.length > 10 && <span className="pe-ext-more">+{item.extensions.length - 10}</span>}
                    </span>
                  </span>
                </label>
              ))}
            </section>
          ))}
        </div>
        <footer className="pe-foot">
          <span className="wb-muted">{PREVIEW_EXTENSIONS.length} built-in previewers</span>
          <button type="button" className="wb-btn" onClick={() => resetPreviewExtensions()}>
            <Icon name="refresh" size={12} /> Turn all on
          </button>
        </footer>
      </div>
    </div>
  );
}
