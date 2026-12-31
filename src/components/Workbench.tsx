import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import "../styles-workbench.css";
import type { WorkspaceFile } from "../lib/types";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { inTauri, openInVsCode } from "../lib/native";
import {
  readWorkspacePath,
  resolveWorkspaceTarget,
  writeWorkspacePath,
} from "../lib/workspace";
import {
  artifactBytes,
  artifactMeta,
  artifactSource,
  buildArtifact,
  formatBytes,
  saveArtifact,
  updateArtifact,
  pdfDocFromMarkdown,
  pdfDocToMarkdown,
  type PdfDoc,
} from "../lib/artifacts";
import { parseStl, type StlMesh } from "../lib/stl";
import {
  WORKBENCH_EVENT,
  openWorkbenchContext,
  openWorkbenchFile,
  sendSelectionToComposer,
  takePendingWorkbenchOpen,
  type SelectionContext,
  type WorkbenchOpenDetail,
} from "../lib/workbenchBus";
import { ContextPanelContent } from "./ContextPanel";
import { Markdown } from "./Transcript";
import { PdfPreview } from "./PdfPreview";
import { PdfEditor } from "./PdfEditor";
import { PdfQuickEdit } from "./PdfQuickEdit";
import { StlViewer } from "./StlViewer";
import {
  AudioPreview,
  CsvTable,
  FontPreview,
  IcsPreview,
  JsonPreview,
  NotebookPreview,
  OfficePreview,
  PreviewExtensionsPanel,
  SubtitlesPreview,
  VideoPreview,
  ZipPreview,
} from "./PreviewExtensions";
import {
  extensionFor,
  openPreviewExtensionsPanel,
  previewExtensionCandidate,
  setPreviewExtensionEnabled,
  subscribePreviewExtensions,
} from "../lib/previewExtensions";
import { Icon, type IconName } from "./Icons";

/* ─────────────────────────────── tabs ─────────────────────────────── */

type Tab =
  | { id: string; kind: "context"; title: string }
  | { id: string; kind: "file"; title: string; path: string; line?: number }
  | { id: string; kind: "artifact"; title: string; artifactId: string; format: string }
  | { id: string; kind: "html"; title: string; html: string }
  | { id: string; kind: "scad"; title: string; code: string };

const CONTEXT_TAB: Tab = { id: "context", kind: "context", title: "Context" };
const TAB_KEY = "lantas.workbench.tabs.v1";

function restoreTabs(): { tabs: Tab[]; activeId: string | null } {
  try {
    const raw = sessionStorage.getItem(TAB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { tabs?: Tab[]; activeId?: string | null };
      const tabs = Array.isArray(parsed.tabs)
        ? parsed.tabs.filter(
            (tab) =>
              tab &&
              typeof tab.id === "string" &&
              ["context", "file", "artifact", "html", "scad"].includes(tab.kind) &&
              (tab.kind !== "file" || typeof (tab as { path?: unknown }).path === "string") &&
              (tab.kind !== "artifact" || typeof (tab as { artifactId?: unknown }).artifactId === "string"),
          )
        : [];
      if (tabs.length === 0) return { tabs: [CONTEXT_TAB], activeId: "context" };
      const activeId = tabs.some((tab) => tab.id === parsed.activeId) ? (parsed.activeId as string) : tabs[tabs.length - 1].id;
      return { tabs, activeId };
    }
  } catch {
    /* a fresh panel is fine */
  }
  return { tabs: [CONTEXT_TAB], activeId: "context" };
}

const EXT = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

type FileKind =
  | "text"
  | "html"
  | "svg"
  | "markdown"
  | "scad"
  | "gcode"
  | "stl"
  | "glb"
  | "pdf"
  | "image"
  | "zip"
  | "audio"
  | "video"
  | "docx"
  | "xlsx"
  | "pptx"
  | "json"
  | "csv"
  | "ipynb"
  | "subtitles"
  | "ics"
  | "font";

/** The preview extension decides how a file opens; unknown files are plain text. */
function kindOf(name: string): FileKind {
  const entry = extensionFor(name);
  if (!entry) return "text";
  switch (entry.renderer) {
    case "code":
      return "text";
    case "stl":
      return "stl";
    case "glb":
      return "glb";
    case "pdf":
      return "pdf";
    case "image":
      return "image";
    case "svg":
      return "svg";
    case "html":
      return "html";
    case "markdown":
      return "markdown";
    case "scad":
      return "scad";
    case "gcode":
      return "gcode";
    case "zip":
      return "zip";
    case "audio":
      return "audio";
    case "video":
      return "video";
    case "docx":
      return "docx";
    case "xlsx":
      return "xlsx";
    case "pptx":
      return "pptx";
    case "json":
      return "json";
    case "csv":
      return "csv";
    case "ipynb":
      return "ipynb";
    case "subtitles":
      return "subtitles";
    case "ics":
      return "ics";
    case "font":
      return "font";
    default:
      return "text";
  }
}

/** Previewers that read the raw bytes instead of the file's text. */
const BYTE_KINDS: FileKind[] = [
  "stl",
  "glb",
  "pdf",
  "image",
  "docx",
  "xlsx",
  "pptx",
  "zip",
  "audio",
  "video",
  "font",
];

function needsBytes(kind: FileKind): boolean {
  return BYTE_KINDS.includes(kind);
}

/** Text-based previews that can switch between a rendered view and the code. */
function isDocPreviewKind(kind: FileKind): boolean {
  return kind === "json" || kind === "csv" || kind === "ipynb" || kind === "subtitles" || kind === "ics";
}

function fileIcon(name: string): IconName {
  const kind = kindOf(name);
  if (kind === "pdf" || kind === "docx" || kind === "pptx" || kind === "markdown") return "doc";
  if (kind === "stl" || kind === "glb" || kind === "scad") return "layers";
  if (kind === "image") return "camera";
  if (kind === "zip") return "archive";
  if (kind === "html" || kind === "svg") return "screen";
  if (kind === "gcode") return "cpu";
  if (kind === "audio") return "music";
  if (kind === "video") return "play";
  if (kind === "font") return "book";
  if (kind === "ics") return "calendar";
  if (kind === "subtitles") return "message";
  if (kind === "xlsx" || kind === "json") return "chart";
  if (kind === "csv") return "grid";
  if (kind === "ipynb") return "cpu";
  return "file";
}

function downloadBytes(bytes: Uint8Array, filename: string, mime = "application/octet-stream") {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const imageUrls = new WeakMap<Uint8Array, string>();
function imageUrlFor(bytes: Uint8Array): string {
  const existing = imageUrls.get(bytes);
  if (existing) return existing;
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart]));
  imageUrls.set(bytes, url);
  return url;
}

async function readWorkspaceBytes(root: string, path: string): Promise<Uint8Array | null> {
  if (!inTauri() || !root) return null;
  try {
    const target = resolveWorkspaceTarget(root, path);
    if (!target.root) return null;
    const fs = await import("@tauri-apps/plugin-fs");
    const raw = await fs.readFile(`${target.root.replace(/\/+$/, "")}/${target.relative}`);
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw as unknown as ArrayBuffer);
  } catch {
    return null;
  }
}

async function writeWorkspaceBytes(root: string, path: string, bytes: Uint8Array): Promise<boolean> {
  if (!inTauri() || !root) return false;
  try {
    const target = resolveWorkspaceTarget(root, path);
    if (!target.root) return false;
    const fs = await import("@tauri-apps/plugin-fs");
    await fs.writeFile(`${target.root.replace(/\/+$/, "")}/${target.relative}`, bytes);
    return true;
  } catch {
    return false;
  }
}

function fullWorkspacePath(root: string, path: string): string {
  if (!root) return path;
  const target = resolveWorkspaceTarget(root, path);
  return `${target.root.replace(/\/+$/, "")}/${target.relative}`;
}

/* ─────────────────────── HTML preview + selection hook ─────────────────────── */

const SELECTION_HOOK =
  "<script>(function(){var last='';function send(){var s='';try{s=(window.getSelection()||'').toString();}catch(e){}s=s.replace(/\\s+/g,' ').trim();if(s.length>=2&&s!==last){last=s;try{parent.postMessage({type:'lantas-wb-selection',text:s},'*');}catch(e){}}}document.addEventListener('mouseup',send);document.addEventListener('keyup',send);})();<\/script>";

function withSelectionHook(html: string): string {
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${SELECTION_HOOK}</body>`);
  return `${html}${SELECTION_HOOK}`;
}

function LiveFrame({
  html,
  title,
  className,
  onSelect,
}: {
  html: string;
  title: string;
  className?: string;
  onSelect?: (text: string, label: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== ref.current?.contentWindow) return;
      const data = event.data as { type?: string; text?: string } | null;
      if (data?.type === "lantas-wb-selection" && typeof data.text === "string") {
        onSelect?.(data.text, `${title} · preview`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelect, title]);
  return (
    <iframe
      ref={ref}
      className={cx("wb-frame", className)}
      sandbox="allow-scripts allow-forms allow-modals allow-popups"
      srcDoc={withSelectionHook(html)}
      title={title}
    />
  );
}

/* ───────────────────────────── shared pieces ───────────────────────────── */

function LineEditor({
  value,
  onChange,
  onSave,
  onSelection,
  name,
  className,
  readOnly,
  placeholder,
  focusLine,
}: {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  onSelection?: (text: string, label: string) => void;
  name: string;
  className?: string;
  readOnly?: boolean;
  placeholder?: string;
  focusLine?: number;
}) {
  const gutterRef = useRef<HTMLPreElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const lines = useMemo(() => {
    const count = value.split("\n").length;
    let out = "";
    for (let i = 1; i <= count; i++) out += `${i}\n`;
    return out;
  }, [value]);

  // A file reference can ask for a line (for example from a tool step). Move
  // the caret there once; typing must not pull the caret back to that line.
  useEffect(() => {
    if (!focusLine || focusLine < 1) return;
    const field = areaRef.current;
    if (!field) return;
    const rows = field.value.split("\n");
    const index = Math.min(focusLine, rows.length) - 1;
    let offset = 0;
    for (let i = 0; i < index; i += 1) offset += rows[i].length + 1;
    const frame = requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(offset, offset);
      const lineHeight = Number.parseFloat(window.getComputedStyle(field).lineHeight) || 18;
      field.scrollTop = Math.max(0, (index - 2) * lineHeight);
      if (gutterRef.current) gutterRef.current.scrollTop = field.scrollTop;
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusLine]);

  const capture = (event: ReactMouseEvent<HTMLTextAreaElement> | React.KeyboardEvent<HTMLTextAreaElement>) => {
    const area = event.currentTarget;
    const selected = area.value.slice(area.selectionStart, area.selectionEnd).replace(/\s+/g, " ").trim();
    if (selected.length < 2) return;
    const startLine = area.value.slice(0, area.selectionStart).split("\n").length;
    const endLine = area.value.slice(0, area.selectionEnd).split("\n").length;
    onSelection?.(selected, `${name} · line${startLine === endLine ? ` ${startLine}` : `s ${startLine}–${endLine}`}`);
  };

  return (
    <div className={cx("wb-editor", className)}>
      <pre className="wb-gutter" ref={gutterRef} aria-hidden="true">
        {lines}
      </pre>
      <textarea
        ref={areaRef}
        className="wb-code"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onScroll={(event) => {
          if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
        }}
        onMouseUp={capture}
        onKeyUp={(event) => {
          if (event.shiftKey) capture(event);
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            onSave?.();
            return;
          }
          if (event.key === "Tab" && !event.shiftKey && !readOnly) {
            event.preventDefault();
            const area = event.currentTarget;
            const start = area.selectionStart;
            const end = area.selectionEnd;
            const next = `${value.slice(0, start)}  ${value.slice(end)}`;
            onChange(next);
            requestAnimationFrame(() => {
              area.selectionStart = area.selectionEnd = start + 2;
            });
          }
        }}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        wrap="off"
        readOnly={readOnly}
        placeholder={placeholder}
        aria-label={`${name} editor`}
      />
    </div>
  );
}

function SelectablePreview({
  children,
  source,
  label,
  onSelect,
  className,
}: {
  children: ReactNode;
  source: string;
  label?: string;
  onSelect?: (text: string, label: string) => void;
  className?: string;
}) {
  return (
    <div
      className={cx("wb-selectable", className)}
      onMouseUp={() => {
        const selected = window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "";
        if (selected.length >= 2) onSelect?.(selected, `${source}${label ? ` · ${label}` : ""}`);
      }}
    >
      {children}
    </div>
  );
}

/* ─────────────────────────── previews for docs ─────────────────────────── */

function SlidePreview({ text }: { text: string }) {
  const slides = text.split(/\n\s*---\s*\n/).filter((slide) => slide.trim());
  if (slides.length === 0) return <div className="wb-note">No slides yet. Separate slides with a line of ---.</div>;
  return (
    <div className="wb-slides">
      {slides.map((slide, index) => {
        const lines = slide.split("\n").map((line) => line.trim()).filter(Boolean);
        const title = (lines[0] ?? "").replace(/^#+\s*/, "");
        const bullets = lines.slice(1).filter((line) => !line.startsWith("---"));
        return (
          <article className="wb-slide" key={index}>
            <span className="wb-slide-num">{index + 1}</span>
            <strong>{title || "Slide"}</strong>
            {bullets.length > 0 && (
              <ul>
                {bullets.slice(0, 8).map((line, i) => (
                  <li key={i}>{line.replace(/^[-*]\s*/, "")}</li>
                ))}
              </ul>
            )}
          </article>
        );
      })}
    </div>
  );
}

function DocPreview({
  format,
  content,
  source,
  onSelect,
  bytes,
}: {
  format: string;
  content?: string;
  source: string;
  onSelect?: (text: string, label: string) => void;
  bytes?: Uint8Array | null;
}) {
  if (format === "csv" || format === "tsv") {
    return (
      <SelectablePreview source={source} label="preview" onSelect={onSelect} className="wb-doc">
        <CsvTable text={content ?? ""} delimiter={format === "tsv" ? "\t" : ","} />
      </SelectablePreview>
    );
  }
  if (format === "json" && content !== undefined) {
    return <JsonPreview text={content} name={source} onSelect={onSelect} />;
  }
  if (format === "ipynb" && content !== undefined) {
    return <NotebookPreview text={content} name={source} onSelect={onSelect} />;
  }
  if ((format === "srt" || format === "vtt" || format === "subtitles") && content !== undefined) {
    return <SubtitlesPreview text={content} name={source} onSelect={onSelect} />;
  }
  if (format === "ics" && content !== undefined) {
    return <IcsPreview text={content} name={source} onSelect={onSelect} />;
  }
  if ((format === "docx" || format === "xlsx" || format === "pptx") && content === undefined) {
    if (bytes) return <OfficePreview kind={format} bytes={bytes} name={source} onSelect={onSelect} />;
    return <div className="wb-note">Reading {source}…</div>;
  }
  if (format === "xlsx") {
    return (
      <SelectablePreview source={source} label="preview" onSelect={onSelect} className="wb-doc">
        <CsvTable text={content ?? ""} />
      </SelectablePreview>
    );
  }
  if (format === "pptx") {
    return (
      <SelectablePreview source={source} label="preview" onSelect={onSelect} className="wb-doc">
        <SlidePreview text={content ?? ""} />
      </SelectablePreview>
    );
  }
  // Any other extension (.py, .sql, .yaml, .txt …) is plain source, not Markdown.
  if (format === "file" || format === "txt") {
    if (content !== undefined) {
      return (
        <SelectablePreview source={source} label="preview" onSelect={onSelect} className="wb-doc">
          <pre className="wb-pre">{content}</pre>
        </SelectablePreview>
      );
    }
    return (
      <div className="wb-note">
        Binary file ready. Use Save to download {source}.
      </div>
    );
  }
  if (content !== undefined) {
    return (
      <SelectablePreview source={source} label="preview" onSelect={onSelect} className="wb-doc">
        <Markdown text={content} />
      </SelectablePreview>
    );
  }
  if (bytes) return <PdfPreview bytes={bytes} sourceName={source} onSelect={onSelect} />;
  return <div className="wb-note">No preview is available for this file yet. Download it to open it.</div>;
}

/* ─────────────────────────────── STL view ─────────────────────────────── */

function StlPanel({
  bytes,
  name,
  error,
  loading,
  onDownload,
}: {
  bytes: Uint8Array | null;
  name: string;
  error?: string | null;
  loading?: boolean;
  onDownload?: () => void;
}) {
  const parsed = useMemo(() => {
    if (!bytes) return { mesh: null as StlMesh | null, error: null as string | null };
    try {
      return { mesh: parseStl(bytes), error: null };
    } catch (err) {
      return { mesh: null, error: err instanceof Error ? err.message : "Could not read the STL." };
    }
  }, [bytes]);

  if (loading) return <div className="wb-note">Loading model…</div>;
  if (error) return <div className="wb-error">{error}</div>;
  if (!bytes) {
    return (
      <div className="wb-note">
        Binary preview needs the desktop app. This file is in your workspace, so you can still open it in your slicer.
      </div>
    );
  }
  if (parsed.error || !parsed.mesh) return <div className="wb-error">{parsed.error ?? "Could not read this STL."}</div>;
  const mesh = parsed.mesh;
  const size = mesh.bounds.size;
  const shown = Math.min(mesh.drawnTriangles, 24000);
  return (
    <div className="wb-stl-wrap">
      <StlViewer mesh={mesh} />
      <div className="wb-stl-meta">
        <span>
          {mesh.triangleCount.toLocaleString()} triangles · {mesh.format.toUpperCase()}
        </span>
        <span className="wb-stl-dims">
          {size.map((n) => Math.round(n * 100) / 100).join(" × ")} mm
        </span>
      </div>
      {mesh.truncated && (
        <p className="wb-fine-print">
          Large model: the viewer draws {shown.toLocaleString()} triangles of {mesh.triangleCount.toLocaleString()}. The
          file itself is complete.
        </p>
      )}
      <div className="wb-actions">
        {onDownload && (
          <button type="button" className="wb-btn" onClick={onDownload}>
            <Icon name="download" size={12} /> Download {name}
          </button>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── SCAD editor ───────────────────────────── */

function ScadView({
  initialCode,
  name,
  onSelect,
  onChange,
}: {
  initialCode: string;
  name: string;
  onSelect?: (text: string, label: string) => void;
  onChange?: (code: string) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const previousInitial = useRef(initialCode);
  const [stlBytes, setStlBytes] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Follow edits made outside Lantas (VS Code) in the local editor.
  useEffect(() => {
    if (previousInitial.current === initialCode) return;
    previousInitial.current = initialCode;
    setCode(initialCode);
  }, [initialCode]);

  const render = async () => {
    setBusy(true);
    setError(null);
    try {
      const { compileScadToStl } = await import("../lib/openScad");
      const stl = await compileScadToStl(code);
      setStlBytes(stl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OpenSCAD could not compile this model.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wb-scad">
      <div className="wb-toolbar">
        <span className="wb-toolbar-title">OpenSCAD source</span>
        <button type="button" className="wb-btn is-primary" onClick={() => void render()} disabled={busy}>
          <Icon name={busy ? "loader" : "play"} size={12} className={busy ? "spin" : undefined} />
          {busy ? "Rendering…" : stlBytes ? "Render again" : "Render 3D"}
        </button>
      </div>
      <LineEditor
        value={code}
        onChange={(next) => {
          setCode(next);
          onChange?.(next);
        }}
        onSelection={onSelect}
        name={`${name}`}
        placeholder="cube([20, 20, 10], center = true);"
      />
      {error && <div className="wb-error">{error}</div>}
      {stlBytes && !error && (
        <StlPanel
          bytes={stlBytes}
          name={name.replace(/\.scad$/i, "") + ".stl"}
          onDownload={() => downloadBytes(stlBytes, name.replace(/\.scad$/i, "") + ".stl", "model/stl")}
        />
      )}
      {!stlBytes && !busy && !error && (
        <p className="wb-fine-print">
          Lantas compiles OpenSCAD in the app with OpenSCAD WASM. Render to see the printable model and download its STL.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────────── workspace file tab ───────────────────────────── */

function FileTabView({
  tab,
  onSelect,
}: {
  tab: Extract<Tab, { kind: "file" }>;
  onSelect: (text: string, label: string) => void;
}) {
  const { state, patchWorkspaceFile, notify } = useStore();
  const root = state.workspaceRoot;
  const file: WorkspaceFile | undefined = state.workspace.find((entry) => entry.path === tab.path);
  const name = tab.path.split("/").pop() ?? tab.path;
  const candidate = previewExtensionCandidate(name);
  const disabledExt = candidate && !candidate.enabled ? candidate : null;
  const [, setExtVersion] = useState(0);
  const [plainFallback, setPlainFallback] = useState(false);
  const kind = disabledExt && !plainFallback ? "text" : kindOf(name);

  // Turning an extension on or off in the panel re-renders the open file.
  useEffect(() => subscribePreviewExtensions(() => setExtVersion((n) => n + 1)), []);

  const [draft, setDraft] = useState(file?.text ?? "");
  const [baseline, setBaseline] = useState(file?.text ?? "");
  const [loaded, setLoaded] = useState(Boolean(file && !file.binary));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [diskChanged, setDiskChanged] = useState(false);
  const [mode, setMode] = useState<"preview" | "code">(
    kind === "html" || kind === "svg" || kind === "markdown" || isDocPreviewKind(kind) ? "preview" : "code",
  );
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loadingBytes, setLoadingBytes] = useState(needsBytes(kind));
  const [bytesError, setBytesError] = useState<string | null>(null);
  const [pdfDirty, setPdfDirty] = useState(false);
  const [resolvedText, setResolvedText] = useState<string | null>(null);

  // Text files: pick up external edits (VS Code, a tool, the watcher) while clean.
  useEffect(() => {
    if (!file) return;
    if (file.binary && kind !== "stl" && kind !== "pdf" && kind !== "image") return;
    if (file.binary) return;
    setResolvedText(file.text);
    if (!dirty) {
      setDraft(file.text);
      setBaseline(file.text);
      setLoaded(true);
    }
  }, [file, file?.text, file?.binary, dirty, kind]);

  // A path that is in the workspace tree but was not loaded (for example a binary).
  useEffect(() => {
    let cancelled = false;
    const needsLoad = !file || (file.binary && !file.text);
    if (!needsLoad && loaded) return;
    if (!needsLoad) return;
    if (!file && loaded) return;
    if (needsBytes(kind)) {
      setLoadingBytes(true);
      setBytesError(null);
      void readWorkspaceBytes(root, tab.path).then((data) => {
        if (cancelled) return;
        setLoadingBytes(false);
        if (!data) {
          setBytesError("Open the workspace folder in the desktop app to preview this file.");
          return;
        }
        setBytes(data);
      });
      return () => {
        cancelled = true;
      };
    }
    if (!file && root) {
      setLoaded(false);
      void readWorkspacePath(root, tab.path).then((text) => {
        if (cancelled) return;
        if (text !== null) {
          setResolvedText(text);
          setDraft(text);
          setBaseline(text);
          setLoaded(true);
        } else {
          setLoaded(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }
    setLoaded(true);
  }, [tab.path, root, file, loaded, kind]);

  // Line numbers and external edits can conflict when the file is already open.
  useEffect(() => {
    if (resolvedText !== null && !dirty && !loaded) {
      setDraft(resolvedText);
      setBaseline(resolvedText);
      setLoaded(true);
    }
  }, [resolvedText, dirty, loaded]);

  // An external edit while this tab has unsaved changes keeps the draft and
  // raises a conflict strip, so an edit in VS Code is not silently lost.
  useEffect(() => {
    if (!file || file.binary) {
      setDiskChanged(false);
      return;
    }
    setDiskChanged(dirty && file.text !== baseline);
  }, [file, file?.text, file?.binary, dirty, baseline]);

  const reloadFromDisk = () => {
    if (!file || file.binary) return;
    setDraft(file.text);
    setBaseline(file.text);
    setDirty(false);
    setDiskChanged(false);
    notify(`Reloaded ${name} from disk`);
  };

  const save = useCallback(async () => {
    if (saving || !dirty) return;
    setSaving(true);
    try {
      const ok = await writeWorkspacePath(root, tab.path, draft).catch(() => false);
      if (!ok) {
        notify(`Could not save ${name}: no writable folder is open`, "error");
        return;
      }
      patchWorkspaceFile(tab.path, draft);
      setBaseline(draft);
      setDirty(false);
      setSavedAt(Date.now());
      notify(`${name} saved`);
    } finally {
      setSaving(false);
    }
  }, [draft, dirty, name, notify, patchWorkspaceFile, root, saving, tab.path]);

  const savePdf = useCallback(async () => {
    if (!bytes) return;
    const ok = await writeWorkspaceBytes(root, tab.path, bytes);
    if (!ok) {
      notify(`Could not save ${name}: open the project folder in the desktop app`, "error");
      return;
    }
    setPdfDirty(false);
    setSavedAt(Date.now());
    notify(`${name} saved`);
  }, [bytes, name, notify, root, tab.path]);

  const openVsCode = async () => {
    const full = fullWorkspacePath(root, tab.path);
    if (!inTauri()) {
      notify("VS Code opens from the desktop app");
      return;
    }
    const ok = await openInVsCode(full);
    if (!ok) notify("VS Code was not found", "error");
  };

  if (disabledExt && !plainFallback) {
    return (
      <div className="wb-binary pe-disabled">
        <div className="wb-binary-card">
          <span className="wb-binary-icon">
            <Icon name={fileIcon(name)} size={22} />
          </span>
          <strong>{name}</strong>
          <span className="wb-muted">The {disabledExt.name} extension is turned off</span>
          <p className="wb-fine-print">Turn it on to preview .{EXT(name)} files inside Lantas.</p>
          <div className="pe-disabled-actions">
            <button
              type="button"
              className="wb-btn is-primary"
              onClick={() => setPreviewExtensionEnabled(disabledExt.id, true)}
            >
              <Icon name="grid" size={12} /> Turn on {disabledExt.name}
            </button>
            {file && !file.binary && (
              <button type="button" className="wb-btn" onClick={() => setPlainFallback(true)}>
                View as plain text
              </button>
            )}
            <button type="button" className="wb-btn" onClick={openPreviewExtensionsPanel}>
              Preview extensions
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!loaded && !needsBytes(kind)) {
    return <div className="wb-note">Loading {name}…</div>;
  }

  if (needsBytes(kind) && loadingBytes && kind !== "stl" && kind !== "pdf" && kind !== "image") {
    return <div className="wb-note">Reading {name}…</div>;
  }

  if (needsBytes(kind) && !loadingBytes && bytesError && kind !== "pdf") {
    return (
      <div className="wb-binary">
        <div className="wb-binary-card">
          <span className="wb-binary-icon">
            <Icon name={fileIcon(name)} size={22} />
          </span>
          <strong>{name}</strong>
          <span className="wb-muted">{bytesError}</span>
          <p className="wb-fine-print">The file is still in your folder; Lantas can preview it in the desktop app.</p>
        </div>
      </div>
    );
  }

  if (kind === "stl") {
    return (
      <StlPanel
        bytes={bytes}
        name={name}
        loading={loadingBytes}
        error={bytesError}
        onDownload={bytes ? () => downloadBytes(bytes, name, "model/stl") : undefined}
      />
    );
  }

  if (kind === "glb") {
    return (
      <div className="wb-binary">
        <div className="wb-binary-card">
          <span className="wb-binary-icon">
            <Icon name="layers" size={22} />
          </span>
          <strong>{name}</strong>
          <span className="wb-muted">{bytes ? `${formatBytes(bytes.length)} · GLB` : "3D model · GLB"}</span>
          <p className="wb-fine-print">
            GLB keeps the texture. Ask Lantas for an STL copy to print, or open this file in a 3D app.
          </p>
          {bytes && (
            <button type="button" className="wb-btn is-primary" onClick={() => downloadBytes(bytes, name, "model/gltf-binary")}>
              <Icon name="download" size={12} /> Download GLB
            </button>
          )}
        </div>
      </div>
    );
  }

  if (kind === "pdf") {
    return (
      <div className="wb-file-pdf">
        {loadingBytes && <div className="wb-note">Reading {name}…</div>}
        {!loadingBytes && bytesError && (
          <div className="wb-note">{bytesError} A PDF that Lantas makes opens here on its own.</div>
        )}
        {bytes && <PdfPreview bytes={bytes} sourceName={name} onSelect={onSelect} />}
        {bytes && (
          <PdfQuickEdit
            bytes={bytes}
            onApply={(next) => {
              setBytes(next);
              setPdfDirty(true);
            }}
          />
        )}
        {bytes && (
          <div className="wb-actions">
            <button type="button" className="wb-btn" onClick={() => downloadBytes(bytes, name, "application/pdf")}>
              <Icon name="download" size={12} /> Download PDF
            </button>
            {pdfDirty && (
              <button type="button" className="wb-btn is-primary" onClick={() => void savePdf()}>
                <Icon name="check" size={12} /> Save PDF to folder
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (kind === "image") {
    const url = bytes ? imageUrlFor(bytes) : null;
    return (
      <div className="wb-image">
        {url ? <img src={url} alt={name} /> : loadingBytes ? (
          <div className="wb-note">Reading {name}…</div>
        ) : (
          <div className="wb-note">{bytesError ?? "Image preview needs the desktop app for workspace files."}</div>
        )}
      </div>
    );
  }

  if (kind === "audio" || kind === "video" || kind === "font") {
    if (!bytes) return <div className="wb-note">Reading {name}…</div>;
    return (
      <div className={cx("wb-file-body", "pe-single")}>
        {kind === "audio" && <AudioPreview bytes={bytes} name={name} />}
        {kind === "video" && <VideoPreview bytes={bytes} name={name} />}
        {kind === "font" && <FontPreview bytes={bytes} name={name} onSelect={onSelect} />}
        <div className="wb-actions">
          <button type="button" className="wb-btn" onClick={() => downloadBytes(bytes, name)}>
            <Icon name="download" size={12} /> Download {name}
          </button>
        </div>
      </div>
    );
  }

  if (kind === "docx" || kind === "xlsx" || kind === "pptx") {
    if (!bytes) return <div className="wb-note">Reading {name}…</div>;
    return (
      <div className="wb-file-body pe-single">
        <OfficePreview kind={kind} bytes={bytes} name={name} onSelect={onSelect} />
        <div className="wb-actions pe-actions">
          <button type="button" className="wb-btn" onClick={() => downloadBytes(bytes, name)}>
            <Icon name="download" size={12} /> Download {name}
          </button>
        </div>
      </div>
    );
  }

  if (kind === "zip") {
    if (!bytes) return <div className="wb-note">Reading {name}…</div>;
    return (
      <div className="wb-file-body pe-single">
        <ZipPreview bytes={bytes} name={name} onSelect={onSelect} />
        <div className="wb-actions pe-actions">
          <button type="button" className="wb-btn" onClick={() => downloadBytes(bytes, name, "application/zip")}>
            <Icon name="download" size={12} /> Download {name}
          </button>
        </div>
      </div>
    );
  }

  if (kind === "scad") {
    return (
      <div className="wb-file-scad">
        <ScadView
          initialCode={draft}
          name={name}
          onSelect={onSelect}
          onChange={(code) => {
            setDraft(code);
            setDirty(code !== baseline);
          }}
        />
        {dirty && (
          <div className="wb-actions">
            <button type="button" className="wb-btn is-primary" onClick={() => void save()} disabled={saving}>
              <Icon name="check" size={12} /> {saving ? "Saving…" : `Save ${name}`}
            </button>
          </div>
        )}
      </div>
    );
  }

  const isHtmlLike = kind === "html" || kind === "svg";
  const isDocKind = isDocPreviewKind(kind);
  const canPreview = isHtmlLike || kind === "markdown" || isDocKind;
  const isCodeFile = !["markdown", "gcode"].includes(kind);

  return (
    <div className="wb-file">
      <div className="wb-toolbar">
        <div className="wb-pills" role="tablist" aria-label="File view">
          {canPreview && (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "preview"}
                className={cx("wb-pill", mode === "preview" && "is-active")}
                onClick={() => setMode("preview")}
              >
                Preview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "code"}
                className={cx("wb-pill", mode === "code" && "is-active")}
                onClick={() => setMode("code")}
              >
                Code
              </button>
            </>
          )}
        </div>
        <div className="wb-toolbar-actions">
          {dirty && (
            <button type="button" className="wb-btn is-primary" onClick={() => void save()} disabled={saving}>
              <Icon name="check" size={12} /> {saving ? "Saving…" : "Save"}
            </button>
          )}
          {isCodeFile && (
            <button type="button" className="wb-icon-btn" onClick={() => void openVsCode()} title="Open in VS Code">
              <Icon name="external" size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="wb-sync-line">
        {dirty && diskChanged ? (
          <span className="wb-status is-dirty">
            Changed on disk · your draft is kept
            <button type="button" className="wb-link-btn" onClick={reloadFromDisk}>
              Reload from disk
            </button>
          </span>
        ) : dirty ? (
          <span className="wb-status is-dirty">Unsaved changes · ⌘S to save</span>
        ) : savedAt ? (
          <span className="wb-status is-saved">
            <Icon name="check" size={10} /> Saved · synced with disk
          </span>
        ) : (
          <span className="wb-status">
            <Icon name="refresh" size={10} /> Live from workspace · edits in VS Code appear here
          </span>
        )}
      </div>
      <div className="wb-file-body">
        {canPreview && mode === "preview" ? (
          kind === "markdown" ? (
            <SelectablePreview source={name} label="preview" onSelect={onSelect} className="wb-doc wb-doc-pad">
              <Markdown text={draft} />
            </SelectablePreview>
          ) : isHtmlLike ? (
            <LiveFrame html={draft} title={name} onSelect={onSelect} className="wb-frame-full" />
          ) : kind === "json" ? (
            <JsonPreview text={draft} name={name} onSelect={onSelect} />
          ) : kind === "csv" ? (
            <SelectablePreview source={name} label="preview" onSelect={onSelect} className="wb-doc">
              <CsvTable text={draft} delimiter={EXT(name) === "tsv" ? "\t" : ","} />
            </SelectablePreview>
          ) : kind === "ipynb" ? (
            <NotebookPreview text={draft} name={name} onSelect={onSelect} />
          ) : kind === "subtitles" ? (
            <SubtitlesPreview text={draft} name={name} onSelect={onSelect} />
          ) : (
            <IcsPreview text={draft} name={name} onSelect={onSelect} />
          )
        ) : (
          <>
            {kind === "gcode" && (
              <div className="wb-note is-slim">
                G-code for your printer. Edit it here, save, then copy it to the SD card or open it in your slicer.
              </div>
            )}
            <LineEditor
              value={draft}
              focusLine={tab.line}
              onChange={(next) => {
                setDraft(next);
                setDirty(next !== baseline);
              }}
              onSave={() => void save()}
              onSelection={onSelect}
              name={name}
            />
            {isHtmlLike && (
              <div className="wb-live-strip">
                <div className="wb-live-strip-head">
                  <Icon name="eye" size={11} /> Live preview
                </div>
                <LiveFrame html={draft} title={name} onSelect={onSelect} className="wb-frame-strip" />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── artifact tab ───────────────────────────── */

function ArtifactTabView({
  tab,
  onSelect,
}: {
  tab: Extract<Tab, { kind: "artifact" }>;
  onSelect: (text: string, label: string) => void;
}) {
  const { notify } = useStore();
  const meta = artifactMeta(tab.artifactId);
  const initialSource = useMemo(() => artifactSource(tab.artifactId), [tab.artifactId]);
  const [source, setSource] = useState(initialSource?.content);
  const [pdfDoc, setPdfDocState] = useState<PdfDoc | null>(() => {
    if (initialSource?.pdfDoc) return initialSource.pdfDoc;
    const metaFormat = (artifactMeta(tab.artifactId)?.format ?? tab.format ?? "").toLowerCase();
    if (metaFormat === "pdf") {
      return pdfDocFromMarkdown(artifactMeta(tab.artifactId)?.filename ?? tab.title, initialSource?.content ?? "");
    }
    return null;
  });
  const [hasSource] = useState(initialSource?.content !== undefined);
  const [entries, setEntries] = useState(initialSource?.entries ?? []);
  const [entryIndex, setEntryIndex] = useState(0);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [version, setVersion] = useState(0);
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const rebuildTimer = useRef<number | null>(null);
  const name = meta?.filename ?? tab.title;
  const format = (meta?.format ?? tab.format ?? "file").toLowerCase();
  const kind = kindOf(name);
  const imageMime = /\.gif$/i.test(name)
    ? "image/gif"
    : /\.webp$/i.test(name)
      ? "image/webp"
      : /\.svg$/i.test(name)
        ? "image/svg+xml"
        : format === "png" || /\.png$/i.test(name)
          ? "image/png"
          : "image/jpeg";
  const imageUrl = useMemo(() => {
    if (format !== "png" && format !== "jpeg" && kind !== "image") return null;
    return bytes ? URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: imageMime })) : null;
  }, [bytes, format, kind, imageMime]);

  useEffect(() => {
    if (!imageUrl) return;
    return () => URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  useEffect(() => {
    let cancelled = false;
    void artifactBytes(tab.artifactId).then((data) => {
      if (!cancelled) setBytes(data);
    });
    return () => {
      cancelled = true;
    };
  }, [tab.artifactId, version]);

  useEffect(
    () => () => {
      if (rebuildTimer.current) window.clearTimeout(rebuildTimer.current);
    },
    [],
  );

  const rebuild = useCallback(
    async (nextSource: string, nextEntries?: typeof entries, nextPdfDoc?: PdfDoc | null) => {
      if (!meta) return;
      setBusy(true);
      setError(null);
      try {
        const docForBuild = meta.format === "pdf" ? nextPdfDoc ?? pdfDoc : undefined;
        const built = await buildArtifact({
          name: meta.filename,
          format: meta.format,
          content: nextSource,
          files: meta.format === "zip" ? nextEntries ?? entries : undefined,
          pdfDoc: docForBuild ?? undefined,
        });
        const updated = updateArtifact(
          tab.artifactId,
          built,
          {
            content: nextSource,
            entries: meta.format === "zip" ? nextEntries ?? entries : undefined,
            pdfDoc: docForBuild ?? undefined,
          },
        );
        if (!updated) {
          setError("This file is no longer held in memory.");
          return;
        }
        setBytes(built.bytes);
        setDirty(false);
        setSavedAt(Date.now());
        setVersion((n) => n + 1);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not rebuild this file.");
      } finally {
        setBusy(false);
      }
    },
    [entries, meta, pdfDoc, tab.artifactId],
  );

  const queueRebuild = (nextSource: string, nextEntries?: typeof entries, nextPdfDoc?: PdfDoc | null) => {
    setDirty(true);
    if (rebuildTimer.current) window.clearTimeout(rebuildTimer.current);
    rebuildTimer.current = window.setTimeout(() => {
      void rebuild(nextSource, nextEntries, nextPdfDoc);
    }, 600);
  };

  const handlePdfChange = (nextDoc: PdfDoc) => {
    setPdfDocState(nextDoc);
    const markdown = pdfDocToMarkdown(nextDoc);
    setSource(markdown);
    queueRebuild(markdown, undefined, nextDoc);
  };

  const editable = hasSource || initialSource?.entries !== undefined;
  const isBinaryModel = format === "stl" || kind === "stl";

  if (!meta) {
    return (
      <div className="wb-note">
        This download was built earlier in the session and is no longer in memory. Ask Lantas to build it again.
      </div>
    );
  }

  if (kind === "glb") {
    return (
      <div className="wb-binary">
        <div className="wb-binary-card">
          <span className="wb-binary-icon">
            <Icon name="layers" size={22} />
          </span>
          <strong>{name}</strong>
          <span className="wb-muted">{bytes ? formatBytes(bytes.length) : "3D model"} · GLB</span>
          <p className="wb-fine-print">
            GLB keeps the texture. Ask Lantas for an STL copy to print, or open this file in a 3D app.
          </p>
          {bytes && (
            <button
              type="button"
              className="wb-btn is-primary"
              onClick={() => downloadBytes(bytes, name, "model/gltf-binary")}
            >
              <Icon name="download" size={12} /> Download GLB
            </button>
          )}
        </div>
      </div>
    );
  }

  if (isBinaryModel) {
    return (
      <div className="wb-artifact">
        <StlPanel
          bytes={bytes}
          name={name}
          onDownload={bytes ? () => downloadBytes(bytes, name, "model/stl") : undefined}
        />
      </div>
    );
  }

  if (format === "zip" || initialSource?.entries) {
    const entry = entries[entryIndex];
    return (
      <div className="wb-artifact wb-zip">
        <div className="wb-zip-head">
          <span className="wb-toolbar-title">Zip contents</span>
          <button
            type="button"
            className="wb-btn"
            onClick={() => void saveArtifact(tab.artifactId)}
            title={`Save ${name}`}
          >
            <Icon name="download" size={12} /> Download zip
          </button>
        </div>
        <div className="wb-zip-list">
          {entries.length === 0 && <div className="wb-note">Entries were not kept for this zip.</div>}
          {entries.map((item, index) => (
            <button
              type="button"
              key={item.name}
              className={cx("wb-zip-row", index === entryIndex && "is-active")}
              onClick={() => setEntryIndex(index)}
            >
              <Icon name="file" size={12} /> <span>{item.name}</span>
            </button>
          ))}
        </div>
        {entry && (
          <>
            <LineEditor
              value={entry.content}
              onChange={(next) => {
                const updated = entries.map((item, index) => (index === entryIndex ? { ...item, content: next } : item));
                setEntries(updated);
                queueRebuild(source ?? "", updated);
              }}
              onSelection={onSelect}
              name={entry.name}
            />
            <div className="wb-sync-line">
              <span className={cx("wb-status", dirty && "is-dirty")}>
                {busy ? "Rebuilding zip…" : dirty ? "Unsaved changes" : savedAt ? "Zip updated" : "Edit a file, then save"}
              </span>
            </div>
            {dirty && !busy && (
              <button type="button" className="wb-btn is-primary" onClick={() => entry && void rebuild(source ?? "", entries)}>
                <Icon name="check" size={12} /> Rebuild zip
              </button>
            )}
          </>
        )}
        {error && <div className="wb-error">{error}</div>}
      </div>
    );
  }

  if (format === "scad" || kind === "scad") {
    return (
      <div className="wb-artifact wb-artifact-scad">
        <ScadView
          initialCode={source ?? ""}
          name={name}
          onSelect={onSelect}
          onChange={(next) => {
            setSource(next);
            queueRebuild(next);
          }}
        />
        <div className="wb-actions">
          <button type="button" className="wb-btn" onClick={() => void saveArtifact(tab.artifactId)}>
            <Icon name="download" size={12} /> Download .scad
          </button>
        </div>
        {error && <div className="wb-error">{error}</div>}
      </div>
    );
  }

  if (format === "png" || format === "jpeg" || kind === "image") {
    return (
      <div className="wb-artifact wb-image">
        {imageUrl ? <img src={imageUrl} alt={name} /> : <div className="wb-note">Loading image…</div>}
        {hasSource && (
          <>
            <button type="button" className="wb-btn" onClick={() => setSourceOpen((open) => !open)}>
              <Icon name="pencil" size={12} /> {sourceOpen ? "Hide SVG source" : "Edit source"}
            </button>
            {sourceOpen && (
              <>
                <LineEditor
                  value={source ?? ""}
                  onChange={(next) => {
                    setSource(next);
                    queueRebuild(next);
                  }}
                  onSelection={onSelect}
                  name={name}
                />
                <div className="wb-sync-line">
                  <span className={cx("wb-status", dirty && "is-dirty")}>
                    {busy ? "Rasterising…" : dirty ? "Rebuilding…" : savedAt ? "Image updated" : ""}
                  </span>
                </div>
              </>
            )}
          </>
        )}
        <div className="wb-actions">
          <button type="button" className="wb-btn" onClick={() => void saveArtifact(tab.artifactId)}>
            <Icon name="download" size={12} /> Download
          </button>
        </div>
        {error && <div className="wb-error">{error}</div>}
      </div>
    );
  }

  if (format === "pdf" || kind === "pdf") {
    const activeDoc = pdfDoc ?? pdfDocFromMarkdown(name, source ?? "");
    return (
      <div className="wb-artifact wb-pdf-editor-wrap">
        <PdfEditor
          doc={activeDoc}
          name={name}
          bytes={bytes}
          busy={busy}
          dirty={dirty}
          savedAt={savedAt}
          onChange={handlePdfChange}
          onSelect={onSelect}
        />
        <div className="wb-actions">
          <button
            type="button"
            className="wb-btn"
            disabled={busy}
            onClick={async () => {
              if (rebuildTimer.current) {
                window.clearTimeout(rebuildTimer.current);
                rebuildTimer.current = null;
              }
              if (dirty) await rebuild(source ?? "", undefined, activeDoc);
              await saveArtifact(tab.artifactId);
            }}
          >
            <Icon name="download" size={12} /> {dirty || busy ? "Building…" : "Save PDF"}
          </button>
        </div>
        {error && <div className="wb-error">{error}</div>}
      </div>
    );
  }

  const isHtml = format === "html" || kind === "html" || format === "svg" || kind === "svg";
  const canEdit = editable;
  const editing = mode === "edit" && canEdit;

  return (
    <div className="wb-artifact">
      <div className="wb-toolbar">
        <div className="wb-pills" role="tablist" aria-label="File view">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "preview"}
            className={cx("wb-pill", mode === "preview" && "is-active")}
            onClick={() => setMode("preview")}
          >
            Preview
          </button>
          {canEdit && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === "edit"}
              className={cx("wb-pill", mode === "edit" && "is-active")}
              onClick={() => setMode("edit")}
            >
              Edit source
            </button>
          )}
        </div>
        <div className="wb-toolbar-actions">
          <button
            type="button"
            className="wb-btn"
            onClick={() => void saveArtifact(tab.artifactId)}
            title={`Save ${name}`}
          >
            <Icon name="download" size={12} /> Save
          </button>
        </div>
      </div>
      {canEdit && (
        <div className="wb-sync-line">
          {busy ? (
            <span className="wb-status is-dirty">
              <Icon name="loader" size={10} className="spin" /> Rebuilding live…
            </span>
          ) : dirty ? (
            <span className="wb-status is-dirty">Changes pending…</span>
          ) : savedAt ? (
            <span className="wb-status is-saved">
              <Icon name="check" size={10} /> Updated · download gets the new version
            </span>
          ) : (
            <span className="wb-status">
              <Icon name="pencil" size={10} /> Editable · changes rebuild the file live
            </span>
          )}
        </div>
      )}
      <div className="wb-artifact-body">
        {editing ? (
          <>
            <LineEditor
              value={source ?? ""}
              onChange={(next) => {
                setSource(next);
                queueRebuild(next);
              }}
              onSelection={onSelect}
              name={name}
              placeholder="Edit the document source here…"
            />
            {isHtml && (
              <div className="wb-live-strip">
                <div className="wb-live-strip-head">
                  <Icon name="eye" size={11} /> Live preview
                </div>
                <LiveFrame html={source ?? ""} title={name} onSelect={onSelect} className="wb-frame-strip" />
              </div>
            )}
          </>
        ) : isHtml ? (
          <LiveFrame html={source ?? ""} title={name} onSelect={onSelect} className="wb-frame-full" />
        ) : (
          <DocPreview
            format={format}
            content={hasSource ? source ?? "" : undefined}
            source={name}
            onSelect={onSelect}
            bytes={bytes}
          />
        )}
      </div>
      {error && <div className="wb-error">{error}</div>}
    </div>
  );
}

/* ───────────────────────────── inline tabs ───────────────────────────── */

function InlineHtmlTab({
  tab,
  onSelect,
}: {
  tab: Extract<Tab, { kind: "html" }>;
  onSelect: (text: string, label: string) => void;
}) {
  const [html, setHtml] = useState(tab.html);
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  return (
    <div className="wb-file">
      <div className="wb-toolbar">
        <div className="wb-pills">
          <button type="button" className={cx("wb-pill", mode === "preview" && "is-active")} onClick={() => setMode("preview")}>
            Preview
          </button>
          <button type="button" className={cx("wb-pill", mode === "edit" && "is-active")} onClick={() => setMode("edit")}>
            Code
          </button>
        </div>
      </div>
      <div className="wb-file-body">
        {mode === "preview" ? (
          <LiveFrame html={html} title={tab.title} onSelect={onSelect} className="wb-frame-full" />
        ) : (
          <>
            <LineEditor value={html} onChange={setHtml} onSelection={onSelect} name={tab.title} />
            <div className="wb-live-strip">
              <div className="wb-live-strip-head">
                <Icon name="eye" size={11} /> Live preview
              </div>
              <LiveFrame html={html} title={tab.title} onSelect={onSelect} className="wb-frame-strip" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── main Workbench ───────────────────────────── */

export function Workbench({
  onOpenSettings,
  onOpenFile,
}: {
  onOpenSettings: () => void;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const { state, togglePanel, notify } = useStore();
  void onOpenFile;
  const session = state.sessions.find((item) => item.id === state.activeId) ?? null;
  const initially = useMemo(restoreTabs, []);
  const [tabs, setTabs] = useState<Tab[]>(initially.tabs);
  const [activeId, setActiveId] = useState<string | null>(initially.activeId);
  const [selection, setSelection] = useState<SelectionContext | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filter, setFilter] = useState("");
  // The side view resizes by dragging its left edge and can fill the window.
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("lantas.workbench.width"));
      if (Number.isFinite(saved) && saved >= 320) return Math.min(1280, saved);
    } catch {
      /* storage can be disabled; the default width still works */
    }
    return 388;
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [extOpen, setExtOpen] = useState(false);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  // Any file or empty state can open the Preview extensions panel.
  useEffect(() => {
    const onOpen = () => setExtOpen(true);
    window.addEventListener("lantas:preview-extensions-open", onOpen);
    return () => window.removeEventListener("lantas:preview-extensions-open", onOpen);
  }, []);

  const clampWidth = useCallback((next: number) => {
    const viewport = typeof window === "undefined" ? 1440 : window.innerWidth;
    const max = Math.max(360, viewport - 340);
    return Math.round(Math.min(max, Math.max(320, next)));
  }, []);

  useEffect(() => {
    if (resizing) return;
    try {
      localStorage.setItem("lantas.workbench.width", String(width));
    } catch {
      /* ignore a full store */
    }
  }, [width, resizing]);

  useEffect(() => {
    const onResize = () => setWidth((current) => clampWidth(current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampWidth]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (fullscreen) return;
      event.preventDefault();
      const handle = event.currentTarget;
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        /* capture is a nicety; the window listeners still work */
      }
      setResizing(true);
      const previousCursor = document.body.style.cursor;
      const previousSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const onMove = (move: PointerEvent) => setWidth(clampWidth(window.innerWidth - move.clientX));
      const onUp = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousSelect;
        setResizing(false);
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    },
    [clampWidth, fullscreen],
  );

  // Remember open tabs while the panel is hidden and shown again.
  useEffect(() => {
    try {
      const persist = tabs.filter((tab) => tab.kind !== "html" && tab.kind !== "scad" || tab.id.length < 80);
      sessionStorage.setItem(TAB_KEY, JSON.stringify({ tabs: persist, activeId }));
    } catch {
      /* storage can be full or disabled; tabs still work in memory */
    }
  }, [tabs, activeId]);

  const activateTab = useCallback((tab: Tab) => {
    setTabs((current) => {
      if (current.some((item) => item.id === tab.id)) return current;
      return [...current, tab];
    });
    setActiveId(tab.id);
    setPickerOpen(false);
  }, []);

  const closeTab = useCallback((id: string) => {
    const current = tabsRef.current;
    const index = current.findIndex((tab) => tab.id === id);
    const next = current.filter((tab) => tab.id !== id);
    setTabs(next);
    setActiveId((active) => {
      if (active !== id) return active;
      return next[Math.min(Math.max(0, index), next.length - 1)]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    const apply = (detail: WorkbenchOpenDetail | null | undefined) => {
      if (!detail) return;
      if (detail.kind === "context") {
        activateTab(CONTEXT_TAB);
      } else if (detail.kind === "file") {
        activateTab({
          id: `file:${detail.path}`,
          kind: "file",
          title: detail.path.split("/").pop() ?? detail.path,
          path: detail.path,
          line: detail.line,
        });
      } else if (detail.kind === "artifact") {
        const title = detail.name ?? detail.artifactId;
        activateTab({
          id: `artifact:${detail.artifactId}`,
          kind: "artifact",
          title,
          artifactId: detail.artifactId,
          format: detail.format ?? "file",
        });
      } else if (detail.kind === "html") {
        activateTab({
          id: `html:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`,
          kind: "html",
          title: detail.title ?? "preview.html",
          html: detail.html,
        });
      } else if (detail.kind === "scad") {
        activateTab({
          id: `scad:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`,
          kind: "scad",
          title: detail.title ?? "model.scad",
          code: detail.code,
        });
      }
    };
    const onOpen = (event: Event) => {
      event.preventDefault();
      apply((event as CustomEvent<WorkbenchOpenDetail>).detail);
    };
    window.addEventListener(WORKBENCH_EVENT, onOpen);
    // A file or artifact clicked while the panel was hidden opens now.
    apply(takePendingWorkbenchOpen());
    return () => window.removeEventListener(WORKBENCH_EVENT, onOpen);
  }, [activateTab]);

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;

  const handleSelect = useCallback((text: string, label: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length < 2) return;
    setSelection({ text: clean, source: label, label });
  }, []);

  const useSelection = () => {
    if (!selection) return;
    sendSelectionToComposer(selection);
  };

  const openContextRow = useCallback((path: string, line?: number) => {
    openWorkbenchFile(path, { line });
  }, []);

  const workspaceFiles = state.workspace.filter((file) => !file.dir);
  const filteredFiles = workspaceFiles.filter((file) =>
    file.path.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  const tabStrip = (
    <div className="wb-tabs" role="tablist" aria-label="Open files">
      {tabs.map((tab) => {
        const icon: IconName =
          tab.kind === "context"
            ? "compass"
            : tab.kind === "file"
              ? fileIcon(tab.path)
              : tab.kind === "html"
                ? "screen"
                : tab.kind === "scad"
                  ? "layers"
                  : fileIcon(tab.title);
        return (
          <div
            key={tab.id}
            className={cx("wb-tab", tab.id === activeId && "is-active")}
            role="tab"
            aria-selected={tab.id === activeId}
            onClick={() => setActiveId(tab.id)}
            onAuxClick={(event) => {
              if (event.button === 1) closeTab(tab.id);
            }}
            title={tab.kind === "file" ? tab.path : tab.title}
          >
            <Icon name={icon} size={12} />
            <span className="wb-tab-title">{tab.title}</span>
            <button
              type="button"
              className="wb-tab-close"
              aria-label={`Close ${tab.title}`}
              onClick={(event) => {
                event.stopPropagation();
                closeTab(tab.id);
              }}
            >
              <Icon name="close" size={10} />
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <aside
      className={cx("context-panel workbench", fullscreen && "is-fullscreen", resizing && "is-resizing")}
      style={{ "--wb-width": `${width}px` } as CSSProperties}
      aria-label="Workbench"
    >
      {!fullscreen && (
        <div
          className="wb-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          title="Drag to resize · double-click to reset"
          onPointerDown={startResize}
          onDoubleClick={() => setWidth(388)}
        />
      )}
      <div className="wb-head">
        {tabStrip}
        <div className="wb-head-actions">
          <button
            type="button"
            className={cx("wb-icon-btn", pickerOpen && "is-active")}
            onClick={() => setPickerOpen((open) => !open)}
            aria-label="Open a file"
            title="Open a workspace file"
          >
            <Icon name="plus" size={14} />
          </button>
          <button
            type="button"
            className={cx("wb-icon-btn", extOpen && "is-active")}
            onClick={() => setExtOpen(true)}
            aria-label="Preview extensions"
            title="Preview extensions"
          >
            <Icon name="grid" size={14} />
          </button>
          <button
            type="button"
            className={cx("wb-icon-btn", fullscreen && "is-active")}
            onClick={() => setFullscreen((open) => !open)}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            title={fullscreen ? "Exit full screen (Esc)" : "Full screen panel"}
          >
            <Icon name="frame" size={14} />
          </button>
          <button
            type="button"
            className="wb-icon-btn"
            onClick={togglePanel}
            aria-label="Hide workbench"
            title="Hide panel (⌘⇧B)"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        {pickerOpen && (
          <div className="wb-picker">
            <div className="wb-picker-search">
              <Icon name="search" size={12} />
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Find a file in this folder"
                autoFocus
              />
            </div>
            <button
              type="button"
              className="wb-picker-row"
              onClick={() => {
                openWorkbenchContext();
                setPickerOpen(false);
              }}
            >
              <Icon name="compass" size={12} /> Context and usage
            </button>
            <button
              type="button"
              className="wb-picker-row"
              onClick={() => {
                setExtOpen(true);
                setPickerOpen(false);
              }}
            >
              <Icon name="grid" size={12} /> Preview extensions
            </button>
            {filteredFiles.length === 0 ? (
              <p className="wb-picker-empty">
                {workspaceFiles.length === 0
                  ? "No folder is open. Open a folder in the sidebar, or let Lantas create a file."
                  : "No files match that name."}
              </p>
            ) : (
              <div className="wb-picker-list">
                {filteredFiles.slice(0, 80).map((file) => (
                  <button
                    type="button"
                    key={file.id}
                    className="wb-picker-row"
                    onClick={() => {
                      activateTab({
                        id: `file:${file.path}`,
                        kind: "file",
                        title: file.name,
                        path: file.path,
                      });
                      setFilter("");
                    }}
                  >
                    <Icon name={fileIcon(file.path)} size={12} />
                    <span className="wb-picker-path">{file.path}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="wb-body">
        {!activeTab ? (
          <div className="wb-empty">
            <span className="wb-empty-icon">
              <Icon name="layers" size={22} />
            </span>
            <strong>Nothing open yet</strong>
            <p>
              Open a file, or let Lantas make something. Documents, code, HTML, PDFs, images, audio, video, spreadsheets,
              archives and STL models show here live.
            </p>
            {workspaceFiles.length > 0 ? (
              <div className="wb-empty-files">
                {workspaceFiles.slice(0, 12).map((file) => (
                  <button
                    type="button"
                    key={file.id}
                    className="wb-picker-row"
                    onClick={() =>
                      activateTab({
                        id: `file:${file.path}`,
                        kind: "file",
                        title: file.name,
                        path: file.path,
                      })
                    }
                  >
                    <Icon name={fileIcon(file.path)} size={12} />
                    <span className="wb-picker-path">{file.path}</span>
                  </button>
                ))}
              </div>
            ) : (
              <button type="button" className="wb-btn" onClick={openWorkbenchContext}>
                <Icon name="compass" size={12} /> Show context
              </button>
            )}
            <button type="button" className="wb-btn" onClick={openPreviewExtensionsPanel}>
              <Icon name="grid" size={12} /> Preview extensions
            </button>
          </div>
        ) : activeTab.kind === "context" ? (
          <div className="wb-context">
            <ContextPanelContent
              session={session}
              onOpenSettings={onOpenSettings}
              onOpenFile={openContextRow}
            />
          </div>
        ) : activeTab.kind === "file" ? (
          <FileTabView key={activeTab.id} tab={activeTab} onSelect={handleSelect} />
        ) : activeTab.kind === "artifact" ? (
          <ArtifactTabView key={activeTab.id} tab={activeTab} onSelect={handleSelect} />
        ) : activeTab.kind === "html" ? (
          <InlineHtmlTab key={activeTab.id} tab={activeTab} onSelect={handleSelect} />
        ) : (
          <div className="wb-inline-scad">
            <ScadView
              initialCode={activeTab.code}
              name={activeTab.title}
              onSelect={handleSelect}
            />
          </div>
        )}
      </div>

      {selection && (
        <div className="wb-selection">
          <div className="wb-selection-head">
            <span className="wb-selection-tag">
              <Icon name="sparkle" size={11} /> Selection
            </span>
            <span className="wb-selection-source">{selection.source}</span>
            <button
              type="button"
              className="wb-icon-btn wb-selection-clear"
              aria-label="Clear selection"
              onClick={() => setSelection(null)}
            >
              <Icon name="close" size={11} />
            </button>
          </div>
          <p className="wb-selection-text">“{selection.text.length > 240 ? `${selection.text.slice(0, 240)}…` : selection.text}”</p>
          <button type="button" className="wb-btn is-primary wb-selection-ask" onClick={useSelection}>
            <Icon name="sparkle" size={12} /> Ask Lantas about this
          </button>
        </div>
      )}
      {extOpen && <PreviewExtensionsPanel onClose={() => setExtOpen(false)} />}
    </aside>
  );
}
