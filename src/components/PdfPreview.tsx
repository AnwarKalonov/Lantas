import { useEffect, useRef, useState } from "react";
import { cx } from "../lib/util";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

interface PdfTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

/**
 * Renders PDF pages to canvases with a real selectable text layer.
 * The user can drag across words and send that quote to the composer.
 */
export function PdfPreview({
  bytes,
  onSelect,
  className,
  sourceName = "PDF",
}: {
  bytes: Uint8Array;
  onSelect?: (text: string, label: string) => void;
  className?: string;
  sourceName?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [pages, setPages] = useState(0);
  const [widthTick, setWidthTick] = useState(0);
  const widthRef = useRef(0);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let timer = 0;
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect.width ?? 0);
      if (width > 80 && Math.abs(width - widthRef.current) > 12) {
        widthRef.current = width;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setWidthTick((n) => n + 1), 220);
      }
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let doc: { destroy?: () => Promise<void> } | null = null;

    const run = async () => {
      setStatus("loading");
      setMessage("");
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        // Copy the bytes: PDF.js transfers the buffer to its worker.
        const copy = new Uint8Array(bytes);
        const loading = pdfjs.getDocument({ data: copy });
        const pdf = await loading.promise;
        doc = pdf as unknown as { destroy?: () => Promise<void> };
        if (cancelled) {
          void doc.destroy?.();
          return;
        }
        setPages(pdf.numPages);
        const host = rootRef.current;
        if (!host) return;
        host.querySelectorAll(".wb-pdf-page").forEach((node) => node.remove());
        const containerWidth = Math.max(280, Math.min(760, widthRef.current || host.clientWidth || 420));
        const base = (containerWidth / 612) * 1.0;
        const fragment = document.createDocumentFragment();

        for (let number = 1; number <= pdf.numPages; number++) {
          if (cancelled) break;
          const page = await pdf.getPage(number);
          const natural = page.getViewport({ scale: 1 });
          const scale = Math.max(0.5, Math.min(3, (containerWidth - 2) / natural.width));
          const viewport = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
          const cssViewport = page.getViewport({ scale });
          const wrapper = document.createElement("div");
          wrapper.className = "wb-pdf-page";
          wrapper.dataset.page = String(number);
          wrapper.style.width = `${Math.floor(cssViewport.width)}px`;
          wrapper.style.height = `${Math.floor(cssViewport.height)}px`;

          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          canvas.style.width = `${Math.floor(cssViewport.width)}px`;
          canvas.style.height = `${Math.floor(cssViewport.height)}px`;
          wrapper.appendChild(canvas);
          const context = canvas.getContext("2d");
          if (context) {
            await page.render({ canvas, canvasContext: context, viewport }).promise;
          }
          if (cancelled) break;

          const textLayer = document.createElement("div");
          textLayer.className = "wb-pdf-text";
          try {
            const text = await page.getTextContent();
            for (const raw of text.items as PdfTextItem[]) {
              const str = raw.str ?? "";
              if (!str.trim() || !raw.transform) continue;
              const tx = pdfjs.Util.transform(cssViewport.transform, raw.transform);
              const fontHeight = Math.hypot(tx[2], tx[3]);
              if (!Number.isFinite(fontHeight) || fontHeight <= 0) continue;
              const span = document.createElement("span");
              span.textContent = str;
              span.style.left = `${tx[4]}px`;
              span.style.top = `${tx[5] - fontHeight}px`;
              span.style.fontSize = `${fontHeight}px`;
              textLayer.appendChild(span);
            }
          } catch {
            /* A scanned PDF may have no text layer; the canvas is still visible. */
          }
          wrapper.appendChild(textLayer);

          const pageLabel = document.createElement("span");
          pageLabel.className = "wb-pdf-number";
          pageLabel.textContent = `${number} / ${pdf.numPages}`;
          wrapper.appendChild(pageLabel);

          wrapper.addEventListener("mouseup", () => {
            const selection = window.getSelection()?.toString().replace(/\s+/g, " ").trim() ?? "";
            if (selection.length >= 2) onSelect?.(selection, `${sourceName} · page ${number}`);
          });
          fragment.appendChild(wrapper);
        }
        host.appendChild(fragment);
        if (!cancelled) setStatus("ready");
      } catch (error) {
        if (cancelled) return;
        setStatus("error");
        setMessage(error instanceof Error ? error.message : "The PDF could not be opened.");
      }
    };
    void run();
    return () => {
      cancelled = true;
      void doc?.destroy?.().catch(() => undefined);
    };
  }, [bytes, onSelect, sourceName, widthTick]);

  return (
    <div className={cx("wb-pdf", className)} ref={rootRef}>
      {status === "loading" && (
        <div className="wb-note">
          <span>Rendering {pages ? `${pages} pages` : "PDF"}…</span>
        </div>
      )}
      {status === "error" && (
        <div className="wb-error">
          <strong>Could not preview this PDF</strong>
          <span>{message}</span>
        </div>
      )}
      <div className="wb-pdf-status">
        {status === "ready" ? `Select text on a page to use it as context · ${pages} page${pages === 1 ? "" : "s"}` : ""}
      </div>
    </div>
  );
}
