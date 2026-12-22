import { useMemo, useRef, useState } from "react";
import {
  artifactFromBytes,
  buildArtifact,
  formatBytes,
  pptxSlides,
  saveArtifact,
  stashArtifact,
  type BuiltArtifact,
  type Slide,
} from "../lib/artifacts";
import { parseStl, type StlMesh } from "../lib/stl";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { openWorkbenchArtifact } from "../lib/workbenchBus";
import { Icon, type IconName } from "./Icons";
import { PdfPreview } from "./PdfPreview";
import { StlViewer } from "./StlViewer";
import { Markdown } from "./Transcript";
import "../styles-create.css";

/**
 * Create: build a PDF, Word file, slide deck or 3D model without a chat.
 *
 * The builders are the same ones the assistant uses (artifacts.ts and the
 * OpenSCAD compiler), so the preview and the downloaded file match, and the
 * result can be opened in the Workbench for deeper edits.
 */

type Format = "pdf" | "docx" | "pptx" | "stl";

const FORMATS: Array<{
  id: Format;
  label: string;
  mark: string;
  icon: IconName;
  hint: string;
  action: string;
}> = [
  {
    id: "pdf",
    label: "PDF",
    mark: "PDF",
    icon: "doc",
    hint: "A typeset document with real pages, headings, lists and tables.",
    action: "Create PDF",
  },
  {
    id: "docx",
    label: "Word",
    mark: "DOCX",
    icon: "doc",
    hint: "A Word document (.docx) with headings, lists, tables and page numbers.",
    action: "Create Word file",
  },
  {
    id: "pptx",
    label: "Slides",
    mark: "PPTX",
    icon: "screen",
    hint: "A PowerPoint deck (.pptx). The first line of each slide is its title; put --- between slides.",
    action: "Create slides",
  },
  {
    id: "stl",
    label: "3D model",
    mark: "STL",
    icon: "layers",
    hint: "OpenSCAD code compiled in the app into a printable STL model.",
    action: "Create STL",
  },
];

const SAMPLES: Record<Format, { title: string; content: string }> = {
  pdf: {
    title: "Untitled document",
    content:
      "# Untitled document\n\nStart writing here. Use headings, lists, **bold** text and tables.\n\n## Section\n\n- First point\n- Second point\n- Third point\n",
  },
  docx: {
    title: "Untitled document",
    content:
      "# Untitled document\n\nStart writing here. Use headings, lists, **bold** text and tables.\n\n## Section\n\n- First point\n- Second point\n- Third point\n",
  },
  pptx: {
    title: "Untitled deck",
    content:
      "## First slide\n- Point one\n- Point two\n- Point three\n\n---\n\n## Second slide\n- Another idea\n- And one more\n",
  },
  stl: {
    title: "model",
    content:
      "// A simple printable box in millimetres.\n// Change the numbers or replace the shape.\ncube([24, 24, 12], center = true);\n",
  },
};

const DRAFT_KEY = "lantas.create.draft.v1";

function loadDrafts(): Record<Format, { title: string; content: string }> {
  const base: Record<Format, { title: string; content: string }> = {
    pdf: { ...SAMPLES.pdf },
    docx: { ...SAMPLES.docx },
    pptx: { ...SAMPLES.pptx },
    stl: { ...SAMPLES.stl },
  };
  if (typeof window === "undefined") return base;
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Partial<
      Record<Format, { title?: string; content?: string }>
    > | null;
    if (!saved || typeof saved !== "object") return base;
    for (const key of Object.keys(base) as Format[]) {
      const entry = saved[key];
      if (entry && typeof entry.title === "string" && typeof entry.content === "string") {
        base[key] = { title: entry.title, content: entry.content };
      }
    }
  } catch {
    /* a broken draft falls back to the samples */
  }
  return base;
}

interface Result {
  id: string;
  built: BuiltArtifact;
  source: string;
  title: string;
  format: Format;
  mesh: StlMesh | null;
}

function SlidesPreview({ slides }: { slides: Slide[] }) {
  return (
    <div className="create-slides">
      {slides.map((slide, index) => (
        <article className="create-slide" key={`${index}-${slide.title}`}>
          <span className="create-slide-no">{index + 1}</span>
          <h3>{slide.title.replace(/^#+\s*/, "").replace(/\*\*|__|`/g, "") || `Slide ${index + 1}`}</h3>
          {slide.bullets.length > 0 && (
            <ul>
              {slide.bullets.map((point, i) => (
                <li key={i}>{point.replace(/\*\*|__|`/g, "")}</li>
              ))}
            </ul>
          )}
        </article>
      ))}
    </div>
  );
}

export function StudioView() {
  const { notify, setView, togglePanel, state } = useStore();
  const [drafts, setDrafts] = useState<Record<Format, { title: string; content: string }>>(loadDrafts);
  const [format, setFormat] = useState<Format>("pdf");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [saving, setSaving] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);

  const draft = drafts[format];
  const meta = FORMATS.find((item) => item.id === format) ?? FORMATS[0];
  const dirty = !result || result.format !== format || result.title !== draft.title.trim() || result.source !== draft.content;
  const slides = useMemo(
    () =>
      result?.format === "pptx"
        ? pptxSlides(result.built.filename.replace(/\.[a-z0-9]+$/i, ""), result.source)
        : [],
    [result],
  );

  const updateDraft = (patch: Partial<{ title: string; content: string }>) => {
    setDrafts((previous) => {
      const next = { ...previous, [format]: { ...previous[format], ...patch } };
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
      } catch {
        /* drafts still live in memory */
      }
      return next;
    });
    setStatus("");
  };

  const build = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const cleanTitle = (draft.title.trim() || SAMPLES[format].title).replace(/[\\/:*?"<>|]/g, "-");
      let next: Result;
      if (format === "stl") {
        const { compileScadToStl } = await import("../lib/openScad");
        const stl = await compileScadToStl(draft.content);
        const mesh = parseStl(stl);
        const name = /\.stl$/i.test(cleanTitle) ? cleanTitle : `${cleanTitle}.stl`;
        const built = artifactFromBytes(name, stl, "stl");
        const id = stashArtifact(built);
        next = { id, built, source: draft.content, title: draft.title.trim(), format, mesh };
      } else {
        const built = await buildArtifact({ name: cleanTitle, format, content: draft.content });
        const id = stashArtifact(built);
        next = { id, built, source: draft.content, title: draft.title.trim(), format, mesh: null };
      }
      setResult(next);
      setStatus(`${next.built.filename} is ready.`);
      requestAnimationFrame(() => previewRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!result || saving) return;
    setSaving(true);
    setError("");
    try {
      const outcome = await saveArtifact(result.id);
      if (outcome === "saved") {
        setStatus(`Saved ${result.built.filename}.`);
        notify(`Saved ${result.built.filename}`);
      } else if (outcome === "missing") {
        setError("The preview expired. Press Create again.");
      } else {
        setStatus("Save cancelled.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const editInWorkbench = () => {
    if (!result) return;
    setView("chats");
    if (!state.panelOpen) togglePanel();
    window.setTimeout(() => {
      openWorkbenchArtifact(result.id, result.built.filename, result.built.format);
    }, 120);
  };

  return (
    <section className="create-page">
      <header className="create-head">
        <div>
          <h1>Create</h1>
          <p className="create-lede">
            Make a PDF, Word document, slide deck or 3D model here. Write or paste, make a preview
            that you can check, then download the file. Nothing leaves this computer.
          </p>
        </div>
      </header>

      <div className="create-formats" role="tablist" aria-label="File type">
        {FORMATS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={format === item.id}
            className={cx("create-format", format === item.id && "is-active")}
            onClick={() => {
              setFormat(item.id);
              setResult(null);
              setError("");
              setStatus("");
            }}
          >
            <span className="create-format-mark">
              <Icon name={item.icon} size={15} />
              {item.mark}
            </span>
            <span className="create-format-label">{item.label}</span>
            <span className="create-format-hint">{item.hint}</span>
          </button>
        ))}
      </div>

      <div className="create-work">
        <section className="create-editor" aria-label={`${meta.label} content`}>
          <label className="create-field">
            <span>{format === "stl" ? "File name" : "Title"}</span>
            <input
              type="text"
              value={draft.title}
              spellCheck={false}
              placeholder={SAMPLES[format].title}
              onChange={(event) => updateDraft({ title: event.target.value })}
            />
          </label>
          <label className="create-field create-field-body">
            <span>
              {format === "stl"
                ? "OpenSCAD code"
                : format === "pptx"
                  ? "Slides (Markdown, --- between slides)"
                  : "Content (Markdown)"}
            </span>
            <textarea
              value={draft.content}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(event) => updateDraft({ content: event.target.value })}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  void build();
                }
                if (event.key === "Tab" && !event.shiftKey) {
                  event.preventDefault();
                  const target = event.currentTarget;
                  const start = target.selectionStart;
                  const end = target.selectionEnd;
                  const next = `${target.value.slice(0, start)}  ${target.value.slice(end)}`;
                  updateDraft({ content: next });
                  requestAnimationFrame(() => {
                    target.selectionStart = target.selectionEnd = start + 2;
                  });
                }
              }}
            />
          </label>
          <div className="create-actions">
            <button type="button" className="create-primary" onClick={() => void build()} disabled={busy}>
              <Icon name={busy ? "loader" : "sparkle"} size={14} className={busy ? "spin" : undefined} />
              {busy ? "Building…" : dirty && result ? `Rebuild ${meta.label}` : meta.action}
            </button>
            <span className="create-shortcut">⌘↵</span>
            <span className="create-hint">
              {FORMATS.find((item) => item.id === format)?.hint}
            </span>
          </div>
          {error && <div className="create-error">{error}</div>}
        </section>

        <section className="create-preview-pane" aria-label="Preview" ref={previewRef}>
          <div className="create-preview-head">
            <span className="create-preview-title">
              <Icon name="eye" size={13} />
              Preview
            </span>
            {result && (
              <span className="create-preview-meta">
                {result.built.filename} · {formatBytes(result.built.bytes.length)}
              </span>
            )}
          </div>

          {!result && (
            <div className="create-empty">
              <Icon name={meta.icon} size={20} />
              <p>
                Nothing built yet. Write the {meta.label === "3D model" ? "OpenSCAD code" : "content"} on
                the left and press <strong>{meta.action}</strong>.
              </p>
            </div>
          )}

          {result && result.format === "pdf" && (
            <div className="create-pdf">
              <PdfPreview bytes={result.built.bytes} sourceName={result.built.filename} />
            </div>
          )}

          {result && result.format === "docx" && (
            <div className="create-scroll">
              <div className="create-paper">
                <Markdown text={result.source} />
              </div>
            </div>
          )}

          {result && result.format === "pptx" && (
            <div className="create-scroll">
              {slides.length ? (
                <SlidesPreview slides={slides} />
              ) : (
                <div className="create-empty">
                  <p>No slides yet. Add text, then press Rebuild slides.</p>
                </div>
              )}
            </div>
          )}

          {result && result.format === "stl" && result.mesh && (
            <div className="create-stl">
              <StlViewer mesh={result.mesh} />
              <div className="create-stl-meta">
                <span>{result.mesh.triangleCount.toLocaleString()} triangles</span>
                <span>{result.mesh.format.toUpperCase()} STL</span>
                <span>{formatBytes(result.built.bytes.length)}</span>
              </div>
            </div>
          )}

          {result && (
            <div className="create-actions create-actions-result">
              <button
                type="button"
                className="create-primary"
                onClick={() => void download()}
                disabled={saving}
              >
                <Icon name={saving ? "loader" : "download"} size={14} className={saving ? "spin" : undefined} />
                {saving ? "Saving…" : `Download ${result.built.format === "docx" ? ".docx" : result.built.format === "pptx" ? ".pptx" : `.${result.built.format}`}`}
              </button>
              <button type="button" className="button-quiet" onClick={editInWorkbench}>
                <Icon name="pencil" size={13} />
                Edit in Workbench
              </button>
              {dirty && <span className="create-hint">Changes are not in the preview yet. Press Create again.</span>}
            </div>
          )}
          {status && <div className="create-status">{status}</div>}
        </section>
      </div>
    </section>
  );
}
