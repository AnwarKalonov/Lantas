import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "../lib/util";
import {
  PDF_FONT_FAMILIES,
  PDF_BLOCK_KINDS,
  addPdfBlock,
  movePdfBlock,
  parseInlineHtml,
  type PdfAlign,
  type PdfBlock,
  type PdfBlockKind,
  type PdfDoc,
  type PdfFontFamily,
} from "../lib/pdfDoc";
import { PdfPreview } from "./PdfPreview";
import { Icon } from "./Icons";

const DEFAULT_BODY = 10.9;
const DEFAULT_TITLE = 26;

function defaultSize(block: PdfBlock): number {
  if (block.kind === "heading") {
    const level = block.level ?? 2;
    return level === 1 ? 20 : level === 2 ? 15.5 : 12.5;
  }
  if (block.kind === "code") return 9.2;
  if (block.kind === "table") return 8.9;
  return DEFAULT_BODY;
}

function defaultColor(block: PdfBlock): string {
  if (block.kind === "heading") return "#1b1e23";
  if (block.kind === "quote") return "#636b76";
  return "#2e3239";
}

function fontCss(family: PdfFontFamily | undefined): string {
  return PDF_FONT_FAMILIES.find((entry) => entry.id === (family ?? "lato"))?.css ?? "Lato, sans-serif";
}

function editableText(block: PdfBlock): string {
  return block.text;
}

function EditableBlock({
  block,
  selected,
  onSelect,
  onInput,
}: {
  block: PdfBlock;
  selected: boolean;
  onSelect: () => void;
  onInput: (text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastText = useRef(block.text);
  const isRich = block.kind !== "code" && block.kind !== "table" && block.kind !== "rule";

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const source = editableText(block);
    lastText.current = source;
    if (isRich) {
      const html = parseInlineHtml(source);
      if (el.innerHTML !== html) el.innerHTML = html;
    } else if (el.textContent !== source) {
      el.textContent = source;
    }
  }, [block, isRich]);

  const family = block.fontFamily ?? (block.kind === "code" ? "courier" : "lato");
  const size = block.fontSize ?? defaultSize(block);
  const color = block.color ?? defaultColor(block);
  const align: PdfAlign = block.align ?? "left";
  const lineHeight = block.kind === "heading" ? 1.28 : block.kind === "code" ? 1.42 : 1.55;

  const style: CSSProperties = {
    fontFamily: fontCss(family),
    fontSize: `${Math.round(size * 1.34 * 10) / 10}px`,
    color,
    textAlign: align,
    lineHeight,
    fontWeight: block.bold ?? (block.kind === "heading" ? true : false) ? 700 : 400,
    fontStyle: block.italic ? "italic" : "normal",
  };

  if (block.kind === "rule") {
    return (
      <div
        className={cx("pdf-block pdf-block-rule", selected && "is-selected")}
        onClick={onSelect}
        role="separator"
      />
    );
  }

  return (
    <div
      className={cx(
        "pdf-block",
        `pdf-block-${block.kind}`,
        selected && "is-selected",
        block.kind === "list" && "pdf-block-list",
        block.kind === "list" && block.ordered && "is-ordered",
      )}
      onClick={onSelect}
      onFocus={onSelect}
    >
      {block.kind === "list" && (
        <span className="pdf-list-marker" aria-hidden="true">
          {block.ordered ? "1." : "•"}
        </span>
      )}
      <div
        ref={ref}
        className="pdf-block-text"
        contentEditable
        suppressContentEditableWarning
        spellCheck
        data-placeholder={
          block.kind === "heading"
            ? "Heading"
            : block.kind === "quote"
              ? "Quote"
              : block.kind === "code"
                ? "Code"
                : "Type here…"
        }
        onInput={(event) => {
          const next = event.currentTarget.innerText.replace(/\u00a0/g, " ");
          lastText.current = next;
          onInput(next);
        }}
        onBlur={() => {
          if (!isRich || !ref.current) return;
          ref.current.innerHTML = parseInlineHtml(block.text);
        }}
        style={style}
      />
    </div>
  );
}

export function PdfEditor({
  doc,
  name,
  bytes,
  busy,
  dirty,
  savedAt,
  onChange,
  onSelect,
}: {
  doc: PdfDoc;
  name: string;
  bytes: Uint8Array | null;
  busy: boolean;
  dirty: boolean;
  savedAt: number | null;
  onChange: (next: PdfDoc) => void;
  onSelect?: (text: string, label: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // PDFs open as a finished preview; edits go through the chat or the PDF
  // tool, so the old Live editor / PDF preview tabs are gone.
  const [view, setView] = useState<"edit" | "pdf">("pdf");
  const [addKind, setAddKind] = useState<PdfBlockKind>("paragraph");
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findNote, setFindNote] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selectedId && selectedId !== "__title__" && !doc.blocks.some((block) => block.id === selectedId)) {
      setSelectedId(null);
    }
  }, [doc.blocks, selectedId]);

  const selectedBlock = selectedId && selectedId !== "__title__"
    ? doc.blocks.find((block) => block.id === selectedId) ?? null
    : null;
  const titleSelected = selectedId === "__title__";

  const patchBlock = (patch: Partial<PdfBlock>) => {
    if (!selectedBlock) return;
    onChange({
      ...doc,
      blocks: doc.blocks.map((block) =>
        block.id === selectedBlock.id ? { ...block, ...patch, id: block.id } : block,
      ),
    });
  };

  const patchTitle = (patch: Partial<PdfDoc>) => onChange({ ...doc, ...patch });

  /** The font the document uses most, for the whole-document font picker. */
  const documentFont: PdfFontFamily =
    doc.titleFont ?? doc.blocks.find((block) => block.fontFamily)?.fontFamily ?? "lato";

  const setDocumentFont = (family: PdfFontFamily) => {
    onChange({
      ...doc,
      titleFont: family,
      blocks: doc.blocks.map((block) => ({ ...block, fontFamily: family })),
    });
    setFindNote(`Whole document now uses ${PDF_FONT_FAMILIES.find((font) => font.id === family)?.label ?? family}.`);
  };

  const replaceAllText = () => {
    const find = findText;
    if (!find) return;
    let total = 0;
    const swap = (value: string) => {
      const hits = value.split(find).length - 1;
      total += hits;
      return hits ? value.split(find).join(replaceText) : value;
    };
    onChange({
      ...doc,
      title: swap(doc.title),
      blocks: doc.blocks.map((block) => (block.text.includes(find) ? { ...block, text: swap(block.text) } : block)),
    });
    setFindNote(total ? `Replaced ${total} match${total === 1 ? "" : "es"} of “${find}”.` : `“${find}” was not found in this document.`);
  };

  const addBlock = (kind: PdfBlockKind) => {
    const result = addPdfBlock(doc, kind, selectedBlock?.id);
    onChange(result.doc);
    setSelectedId(result.added.id);
    setView("edit");
  };

  const removeSelected = () => {
    if (!selectedBlock) return;
    onChange({ ...doc, blocks: doc.blocks.filter((block) => block.id !== selectedBlock.id) });
    setSelectedId(null);
  };

  const moveSelected = (delta: number) => {
    if (!selectedBlock) return;
    onChange(movePdfBlock(doc, selectedBlock.id, delta));
  };

  const sizeValue = selectedBlock ? selectedBlock.fontSize ?? defaultSize(selectedBlock) : DEFAULT_TITLE;
  const familyValue: PdfFontFamily = titleSelected
    ? doc.titleFont ?? "lato"
    : selectedBlock?.fontFamily ?? (selectedBlock?.kind === "code" ? "courier" : "lato");
  const alignValue: PdfAlign = selectedBlock?.align ?? "left";

  return (
    <div className="pdf-editor">
      <div className="pdf-editor-head">
        <span className="pdf-editor-name" title={name}>
          {name}
        </span>
        <div className="wb-pills pe-pdf-pills" role="tablist" aria-label="PDF view">
          <button
            type="button"
            role="tab"
            aria-selected={view === "pdf"}
            className={cx("wb-pill", view === "pdf" && "is-active")}
            onClick={() => setView("pdf")}
          >
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "edit"}
            className={cx("wb-pill", view === "edit" && "is-active")}
            onClick={() => setView("edit")}
          >
            Edit
          </button>
        </div>
      </div>

      {view === "edit" ? (
        <>
          <div className="pe-pdf-docbar" role="toolbar" aria-label="Document font and replace">
            <label className="pe-pdf-field">
              <span>Whole document font</span>
              <select
                className="pdf-select"
                value={documentFont}
                onChange={(event) => setDocumentFont(event.target.value as PdfFontFamily)}
                aria-label="Whole document font"
              >
                {PDF_FONT_FAMILIES.map((font) => (
                  <option key={font.id} value={font.id}>
                    {font.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="pe-pdf-sep" />
            <input
              className="pe-pdf-input"
              value={findText}
              onChange={(event) => {
                setFindText(event.target.value);
                setFindNote(null);
              }}
              placeholder="Find text"
              aria-label="Find text in PDF"
            />
            <input
              className="pe-pdf-input"
              value={replaceText}
              onChange={(event) => setReplaceText(event.target.value)}
              placeholder="Replace with"
              aria-label="Replace with"
            />
            <button type="button" className="wb-btn" onClick={replaceAllText} disabled={!findText}>
              Replace all
            </button>
          </div>
          {findNote && <div className="pe-pdf-note">{findNote}</div>}
          <div className="pdf-toolbar" role="toolbar" aria-label="Formatting">
            {titleSelected ? (
              <>
                <span className="pdf-toolbar-label">Title</span>
                <select
                  className="pdf-select"
                  value={familyValue}
                  onChange={(event) => patchTitle({ titleFont: event.target.value as PdfFontFamily })}
                  aria-label="Title font"
                >
                  {PDF_FONT_FAMILIES.map((font) => (
                    <option key={font.id} value={font.id}>
                      {font.label}
                    </option>
                  ))}
                </select>
                <input
                  className="pdf-size"
                  type="number"
                  min={12}
                  max={60}
                  step={1}
                  value={doc.titleSize ?? DEFAULT_TITLE}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isFinite(value)) patchTitle({ titleSize: Math.max(12, Math.min(60, value)) });
                  }}
                  aria-label="Title size"
                />
                <input
                  className="pdf-color"
                  type="color"
                  value={normalizeColor(doc.titleColor ?? "#1b1e23")}
                  onChange={(event) => patchTitle({ titleColor: event.target.value })}
                  aria-label="Title colour"
                />
              </>
            ) : selectedBlock ? (
              <>
                <select
                  className="pdf-select"
                  value={selectedBlock.kind}
                  onChange={(event) => patchBlock({ kind: event.target.value as PdfBlockKind })}
                  aria-label="Block type"
                >
                  {PDF_BLOCK_KINDS.map((kind) => (
                    <option key={kind.id} value={kind.id}>
                      {kind.label}
                    </option>
                  ))}
                </select>
                {selectedBlock.kind === "heading" && (
                  <select
                    className="pdf-select is-narrow"
                    value={selectedBlock.level ?? 2}
                    onChange={(event) => patchBlock({ level: Number(event.target.value) as 1 | 2 | 3 })}
                    aria-label="Heading level"
                  >
                    <option value={1}>H1</option>
                    <option value={2}>H2</option>
                    <option value={3}>H3</option>
                  </select>
                )}
                {selectedBlock.kind !== "rule" && (
                  <>
                    <select
                      className="pdf-select"
                      value={familyValue}
                      onChange={(event) => patchBlock({ fontFamily: event.target.value as PdfFontFamily })}
                      aria-label="Font"
                    >
                      {PDF_FONT_FAMILIES.map((font) => (
                        <option key={font.id} value={font.id}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                    <input
                      className="pdf-size"
                      type="number"
                      min={7}
                      max={72}
                      step={0.5}
                      value={sizeValue}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) patchBlock({ fontSize: Math.max(7, Math.min(72, value)) });
                      }}
                      aria-label="Font size"
                    />
                    <button
                      type="button"
                      className={cx("pdf-tool", selectedBlock.bold && "is-on")}
                      onClick={() => patchBlock({ bold: !selectedBlock.bold })}
                      title="Bold"
                      aria-pressed={Boolean(selectedBlock.bold)}
                    >
                      <strong>B</strong>
                    </button>
                    <button
                      type="button"
                      className={cx("pdf-tool", selectedBlock.italic && "is-on")}
                      onClick={() => patchBlock({ italic: !selectedBlock.italic })}
                      title="Italic"
                      aria-pressed={Boolean(selectedBlock.italic)}
                    >
                      <em>I</em>
                    </button>
                    <span className="pdf-toolbar-sep" />
                    {(["left", "center", "right", "justify"] as PdfAlign[]).map((align) => (
                      <button
                        key={align}
                        type="button"
                        className={cx("pdf-tool", alignValue === align && "is-on")}
                        onClick={() => patchBlock({ align })}
                        title={`Align ${align}`}
                        aria-pressed={alignValue === align}
                      >
                        <span className="pdf-tool-glyph">
                          {align === "left" ? "L" : align === "center" ? "C" : align === "right" ? "R" : "J"}
                        </span>
                      </button>
                    ))}
                    <input
                      className="pdf-color"
                      type="color"
                      value={normalizeColor(selectedBlock.color ?? defaultColor(selectedBlock))}
                      onChange={(event) => patchBlock({ color: event.target.value })}
                      aria-label="Text colour"
                    />
                  </>
                )}
                <span className="pdf-toolbar-sep" />
                <button
                  type="button"
                  className="pdf-tool"
                  onClick={() => moveSelected(-1)}
                  title="Move block up"
                  disabled={doc.blocks[0]?.id === selectedBlock.id}
                >
                  <span className="pdf-tool-glyph">↑</span>
                </button>
                <button
                  type="button"
                  className="pdf-tool"
                  onClick={() => moveSelected(1)}
                  title="Move block down"
                  disabled={doc.blocks[doc.blocks.length - 1]?.id === selectedBlock.id}
                >
                  <span className="pdf-tool-glyph">↓</span>
                </button>
                <button
                  type="button"
                  className="pdf-tool is-danger"
                  onClick={removeSelected}
                  title="Delete block"
                >
                  <Icon name="trash" size={12} />
                </button>
              </>
            ) : (
              <span className="pdf-toolbar-hint">
                Click any text to edit it. Select a block to change its font, size, colour and alignment.
              </span>
            )}
          </div>

          <div className="pdf-editor-body">
            <div className="pdf-sheet">
              <div
                className={cx("pdf-title-wrap", titleSelected && "is-selected")}
                onClick={() => setSelectedId("__title__")}
              >
                <div className="pdf-sheet-accent" />
                <input
                  ref={titleRef}
                  className="pdf-title-input"
                  value={doc.title}
                  placeholder="Document title"
                  aria-label="Document title"
                  style={{
                    fontFamily: fontCss(doc.titleFont),
                    fontSize: `${Math.round((doc.titleSize ?? DEFAULT_TITLE) * 1.34)}px`,
                    color: doc.titleColor ?? "#1b1e23",
                  }}
                  onFocus={() => setSelectedId("__title__")}
                  onChange={(event) => patchTitle({ title: event.target.value })}
                />
              </div>
              <div className="pdf-sheet-rule" />
              {doc.blocks.length === 0 && (
                <div className="pdf-empty-note">No blocks yet. Add text, a heading or a table below.</div>
              )}
              {doc.blocks.map((block) => (
                <EditableBlock
                  key={block.id}
                  block={block}
                  selected={selectedId === block.id}
                  onSelect={() => setSelectedId(block.id)}
                  onInput={(text) => {
                    onChange({
                      ...doc,
                      blocks: doc.blocks.map((item) => (item.id === block.id ? { ...item, text } : item)),
                    });
                  }}
                />
              ))}
            </div>
          </div>

          <div className="pdf-add-bar">
            <span className="pdf-add-label">Add</span>
            <select
              className="pdf-select"
              value={addKind}
              onChange={(event) => setAddKind(event.target.value as PdfBlockKind)}
              aria-label="Block to add"
            >
              {PDF_BLOCK_KINDS.map((kind) => (
                <option key={kind.id} value={kind.id}>
                  {kind.label}
                </option>
              ))}
            </select>
            <button type="button" className="wb-btn" onClick={() => addBlock(addKind)}>
              <Icon name="plus" size={12} /> Insert block
            </button>
            <span className="pdf-add-hint">Inserts after the selected block</span>
          </div>
        </>
      ) : (
        <div className="pdf-editor-preview">
          {bytes ? (
            <PdfPreview bytes={bytes} sourceName={name} onSelect={onSelect} />
          ) : (
            <div className="wb-note">Rendering PDF…</div>
          )}
        </div>
      )}

      <div className="wb-sync-line">
        {busy ? (
          <span className="wb-status is-dirty">
            <Icon name="loader" size={10} className="spin" /> Rebuilding live…
          </span>
        ) : dirty ? (
          <span className="wb-status is-dirty">Changes pending…</span>
        ) : savedAt ? (
          <span className="wb-status is-saved">
            <Icon name="check" size={10} /> Updated · save or download gets the new PDF
          </span>
        ) : (
          <span className="wb-status">
            <Icon name="pencil" size={10} /> Ask Lantas in chat to change this PDF
          </span>
        )}
      </div>
    </div>
  );
}

function normalizeColor(value: string): string {
  const clean = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean : "#2e3239";
}
