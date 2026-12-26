import { useState } from "react";
import { editPdf } from "../lib/pdfEdit";
import { Icon } from "./Icons";

const FONTS = [
  { id: "lato", label: "Lato" },
  { id: "helvetica", label: "Helvetica" },
  { id: "times", label: "Times" },
  { id: "courier", label: "Courier" },
] as const;

/**
 * Quick edits for any PDF already on disk: change the font of every piece of
 * text while keeping the words in place, or find and replace text. Both go
 * through the same `editPdf` operations the assistant's pdf tool uses.
 */
export function PdfQuickEdit({
  bytes,
  onApply,
}: {
  bytes: Uint8Array;
  onApply: (next: Uint8Array, summary: string) => void;
}) {
  const [font, setFont] = useState<string>("lato");
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [color, setColor] = useState("#1b1e23");
  const [background, setBackground] = useState("#ffffff");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [busy, setBusy] = useState<"font" | "replace" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: "font" | "replace", operations: unknown[]) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    setNote(null);
    try {
      const result = await editPdf(bytes, operations);
      onApply(result.bytes, result.summary);
      setNote(result.summary);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The PDF could not be changed.");
    } finally {
      setBusy(null);
    }
  };

  const changeFont = () => {
    void run("font", [
      {
        op: "restyle",
        font,
        bold,
        italic,
        color,
        background,
        pages: "all",
      },
    ]);
  };

  const replaceText = () => {
    if (!find) return;
    void run("replace", [
      {
        op: "replace_text",
        find,
        text: replace,
        font,
        color,
        background,
        pages: "all",
      },
    ]);
  };

  return (
    <details className="pe-pdf-edit">
      <summary>
        <Icon name="pencil" size={12} /> Edit this PDF: change its font or replace text
      </summary>
      <div className="pe-pdf-edit-body">
        <div className="pe-pdf-row">
          <span className="pe-pdf-row-label">Font for all text</span>
          <select
            className="pdf-select"
            value={font}
            onChange={(event) => setFont(event.target.value)}
            aria-label="New font for all PDF text"
          >
            {FONTS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          <label className="pe-pdf-check">
            <input type="checkbox" checked={bold} onChange={(event) => setBold(event.target.checked)} /> Bold
          </label>
          <label className="pe-pdf-check">
            <input type="checkbox" checked={italic} onChange={(event) => setItalic(event.target.checked)} /> Italic
          </label>
          <label className="pe-pdf-color" title="Text colour">
            <input type="color" value={color} onChange={(event) => setColor(event.target.value)} aria-label="Text colour" />
          </label>
          <label className="pe-pdf-color" title="Background behind the old text">
            <input
              type="color"
              value={background}
              onChange={(event) => setBackground(event.target.value)}
              aria-label="Background colour"
            />
          </label>
          <button type="button" className="wb-btn is-primary" onClick={changeFont} disabled={busy !== null}>
            {busy === "font" ? "Changing…" : "Change font"}
          </button>
        </div>
        <p className="wb-fine-print">
          Every word stays where it is and keeps its text. Set the background to the page colour when the page is not white.
        </p>
        <div className="pe-pdf-row">
          <span className="pe-pdf-row-label">Replace text</span>
          <input
            className="pe-pdf-input"
            value={find}
            onChange={(event) => setFind(event.target.value)}
            placeholder="Find in PDF"
            aria-label="Find text in PDF"
          />
          <input
            className="pe-pdf-input"
            value={replace}
            onChange={(event) => setReplace(event.target.value)}
            placeholder="Replace with (empty removes it)"
            aria-label="Replace with"
          />
          <button type="button" className="wb-btn" onClick={replaceText} disabled={busy !== null || !find}>
            {busy === "replace" ? "Replacing…" : "Replace all"}
          </button>
        </div>
        {note && <p className="pe-pdf-result">{note}</p>}
        {error && <p className="pe-pdf-result is-error">{error}</p>}
      </div>
    </details>
  );
}
