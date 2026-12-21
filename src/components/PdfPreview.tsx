import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import {
  ZOOM_STEPS,
  composeTransform,
  findAllMatches,
  fitToWidth,
  pageAt,
  pageTops,
  pagesInView,
  usablePageSize,
  type PageSize,
  type PdfMatch,
} from "../lib/pdfView";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "../styles-pdf.css";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type LoadingTask = ReturnType<PdfJs["getDocument"]>;
type PdfDoc = Awaited<LoadingTask["promise"]>;
type PdfPageProxy = Awaited<ReturnType<PdfDoc["getPage"]>>;
type PdfViewport = ReturnType<PdfPageProxy["getViewport"]>;
type PdfRenderTask = ReturnType<PdfPageProxy["render"]>;

interface PdfTextItem {
  str?: string;
  transform?: number[];
}

interface PageLink {
  url: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

const PAD_TOP = 12;
const PAD_X = 12;
const PAGE_GAP = 14;
const MAX_MATCHES = 500;
const NO_MATCHES: PdfMatch[] = [];

let pdfjsPromise: Promise<PdfJs> | null = null;

/** Loads pdf.js once and points it at the bundled worker. */
function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return mod;
    });
  }
  return pdfjsPromise;
}

function isRenderable(item: PdfTextItem): boolean {
  return (
    typeof item.str === "string" &&
    item.str.trim().length > 0 &&
    Array.isArray(item.transform)
  );
}

/** The exact text the text layer draws, in reading order, for search. */
function pageTextOf(items: PdfTextItem[]): string {
  return items.filter(isRenderable).map((item) => item.str ?? "").join("");
}

function Chevron({ dir }: { dir: "left" | "right" | "up" | "down" }) {
  const rotate = dir === "left" ? 180 : dir === "up" ? -90 : dir === "down" ? 90 : 0;
  return (
    <span className="pdfv-chevron" style={{ transform: `rotate(${rotate}deg)` }}>
      <Icon name="chevronRight" size={14} />
    </span>
  );
}

/**
 * A document viewer: continuous pages with selectable text, search, zoom,
 * page navigation, links, full screen and a download of the original file.
 * Selecting text asks the composer to use the quote as context.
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
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);

  const docRef = useRef<PdfDoc | null>(null);
  const numPagesRef = useRef(0);
  const topsRef = useRef<Float64Array | null>(null);
  const sizesRef = useRef<{ widths: Float64Array; heights: Float64Array } | null>(null);
  const roomWidthRef = useRef(0);
  const scaleRef = useRef(1);
  const zoomRef = useRef(1);
  const currentPageRef = useRef(1);
  const resumePageRef = useRef(0);
  const anchorRef = useRef<{ page: number; within: number } | null>(null);
  const zoomAnchorRef = useRef<{ page: number; fraction: number } | null>(null);
  const learnedRef = useRef<Map<number, PageSize>>(new Map());
  const flushRef = useRef(0);
  const scrollFrame = useRef(0);
  const textCache = useRef<Map<number, Promise<PdfTextItem[]>>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [sizes, setSizes] = useState<{ widths: Float64Array; heights: Float64Array } | null>(null);
  const [roomWidth, setRoomWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [range, setRange] = useState<[number, number]>([1, 0]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<PdfMatch[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  /* ───────────────────────────── layout math ───────────────────────────── */

  const firstWidth = sizes?.widths[0] ?? 612;
  const fitScale = sizes && roomWidth > 0 ? fitToWidth(roomWidth, firstWidth) : 1;
  const scale = fitScale * zoom;
  scaleRef.current = scale;
  zoomRef.current = zoom;
  currentPageRef.current = currentPage;
  sizesRef.current = sizes;

  const tops = useMemo(
    () => (sizes ? pageTops(sizes.heights, scale, PAGE_GAP) : null),
    [sizes, scale],
  );
  topsRef.current = tops;

  const widest = useMemo(() => {
    if (!sizes) return 0;
    let most = 0;
    for (let index = 0; index < sizes.widths.length; index += 1) {
      most = Math.max(most, sizes.widths[index]!);
    }
    return most;
  }, [sizes]);

  const updateVisible = useCallback(() => {
    const scroller = scrollerRef.current;
    const currentTops = topsRef.current;
    const count = numPagesRef.current;
    if (!scroller || !currentTops || count < 1) return;
    const top = Math.max(0, scroller.scrollTop - PAD_TOP);
    const view = pagesInView(
      top,
      scroller.clientHeight,
      currentTops,
      Math.max(360, scroller.clientHeight * 1.1),
    );
    setCurrentPage((previous) => (previous === view.current ? previous : view.current));
    setRange((previous) =>
      previous[0] === view.first && previous[1] === view.last
        ? previous
        : [view.first, view.last],
    );
  }, []);

  const anchorForPage = useCallback(() => {
    const scroller = scrollerRef.current;
    const currentTops = topsRef.current;
    const currentSizes = sizesRef.current;
    if (!scroller || !currentTops || !currentSizes || currentSizes.heights.length === 0) return null;
    const index = Math.min(Math.max(1, currentPageRef.current), currentSizes.heights.length) - 1;
    const height = Math.max(1, currentSizes.heights[index]! * scaleRef.current);
    const within = Math.max(0, scroller.scrollTop - PAD_TOP - currentTops[index]!);
    return { page: index + 1, fraction: Math.min(1, Math.max(0, within / height)) };
  }, []);

  const learnSize = useCallback((page: number, size: PageSize) => {
    learnedRef.current.set(page, size);
    if (flushRef.current) return;
    flushRef.current = requestAnimationFrame(() => {
      flushRef.current = 0;
      const pending = learnedRef.current;
      learnedRef.current = new Map();
      const old = sizesRef.current;
      if (!old) return;
      let changed = false;
      const widths = new Float64Array(old.widths);
      const heights = new Float64Array(old.heights);
      for (const [pageNumber, next] of pending) {
        if (pageNumber < 1 || pageNumber > widths.length) continue;
        const index = pageNumber - 1;
        if (
          Math.abs(widths[index]! - next.width) > 0.01 ||
          Math.abs(heights[index]! - next.height) > 0.01
        ) {
          widths[index] = next.width;
          heights[index] = next.height;
          changed = true;
        }
      }
      if (!changed) return;
      const scroller = scrollerRef.current;
      const oldTops = topsRef.current;
      if (scroller && oldTops) {
        const top = Math.max(0, scroller.scrollTop - PAD_TOP);
        const page = pageAt(oldTops, top);
        anchorRef.current = { page, within: Math.max(0, top - oldTops[page - 1]!) };
      }
      const nextSizes = { widths, heights };
      sizesRef.current = nextSizes;
      setSizes(nextSizes);
    });
  }, []);

  const scrollToPage = useCallback(
    (raw: number) => {
      const total = numPagesRef.current;
      if (total < 1) return;
      const target = Math.min(total, Math.max(1, Math.round(raw)));
      const scroller = scrollerRef.current;
      const currentTops = topsRef.current;
      if (scroller && currentTops) {
        const top = currentTops[target - 1] ?? 0;
        const limit = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        scroller.scrollTop = Math.min(limit, Math.max(0, top + PAD_TOP));
        updateVisible();
      }
      currentPageRef.current = target;
      setCurrentPage(target);
      setPageInput(String(target));
    },
    [updateVisible],
  );

  const getTextItems = useCallback((pageNumber: number): Promise<PdfTextItem[]> => {
    const cached = textCache.current.get(pageNumber);
    if (cached) return cached;
    const pdf = docRef.current;
    if (!pdf) return Promise.resolve([]);
    const pending = pdf
      .getPage(pageNumber)
      .then((page) => page.getTextContent())
      .then((content) => (content?.items ?? []) as unknown as PdfTextItem[]);
    textCache.current.set(pageNumber, pending);
    pending.catch(() => {
      textCache.current.delete(pageNumber);
    });
    return pending;
  }, []);

  const handleSelect = useCallback((text: string, label: string) => {
    onSelectRef.current?.(text, label);
  }, []);

  /* ─────────────────────────────── load PDF ─────────────────────────────── */

  useEffect(() => {
    let cancelled = false;
    let loadingTask: LoadingTask | null = null;
    let loaded: PdfDoc | null = null;

    // Rebuilding the same document (the live PDF editor does this after every
    // edit) keeps the reader's page and zoom instead of jumping back to page 1.
    const resumePage = currentPageRef.current;
    const resumeZoom = zoomRef.current;
    const hadDoc = Boolean(docRef.current) || resumePage > 1 || resumeZoom !== 1 || status === "ready";

    setStatus("loading");
    setError("");
    setDoc(null);
    docRef.current = null;
    setNumPages(0);
    numPagesRef.current = 0;
    setSizes(null);
    sizesRef.current = null;
    topsRef.current = null;
    setZoom(resumeZoom);
    zoomRef.current = resumeZoom;
    setCurrentPage(resumePage);
    currentPageRef.current = resumePage;
    setPageInput(String(resumePage));
    setRange([1, 0]);
    setSearchOpen(false);
    setQuery("");
    setMatches([]);
    setMatchIndex(0);
    setSearching(false);
    if (!hadDoc) {
      setFullscreen(false);
      setRoomWidth(0);
      roomWidthRef.current = 0;
    }
    resumePageRef.current = hadDoc && resumePage > 1 ? resumePage : 0;
    anchorRef.current = null;
    zoomAnchorRef.current = null;
    textCache.current = new Map();
    learnedRef.current = new Map();

    const run = async () => {
      try {
        const pdfjs = await loadPdfJs();
        if (cancelled) return;
        loadingTask = pdfjs.getDocument({
          data: new Uint8Array(bytes),
          enableXfa: false,
        });
        const pdf = (await loadingTask.promise) as unknown as PdfDoc;
        loaded = pdf;
        if (cancelled) return;

        const first = await pdf.getPage(1);
        const box = first.getViewport({ scale: 1 });
        const initial = usablePageSize(box.width, box.height);
        if (cancelled) return;

        const initialSizes = {
          widths: new Float64Array(pdf.numPages).fill(initial.width),
          heights: new Float64Array(pdf.numPages).fill(initial.height),
        };
        sizesRef.current = initialSizes;
        docRef.current = pdf;
        numPagesRef.current = pdf.numPages;
        setNumPages(pdf.numPages);
        setSizes(initialSizes);
        setDoc(pdf);
        setStatus("ready");

        // Learn every page's real size in the background so mixed-size PDFs
        // never overlap, while the first page is already on screen.
        for (let pageNumber = 2; pageNumber <= pdf.numPages && !cancelled; pageNumber += 1) {
          const page = await pdf.getPage(pageNumber).catch(() => null);
          if (!page || cancelled) continue;
          const pageBox = page.getViewport({ scale: 1 });
          learnSize(pageNumber, usablePageSize(pageBox.width, pageBox.height));
        }
      } catch (caught) {
        if (cancelled) return;
        setStatus("error");
        setError(caught instanceof Error ? caught.message : "The PDF could not be opened.");
      }
    };
    void run();

    return () => {
      cancelled = true;
      if (flushRef.current) {
        cancelAnimationFrame(flushRef.current);
        flushRef.current = 0;
      }
      if (docRef.current === loaded) docRef.current = null;
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
    };
  }, [bytes, retry, learnSize]);

  /* ─────────────────────────── measure and scroll ─────────────────────────── */

  useEffect(() => {
    if (status !== "ready") return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = () => {
      const next = Math.max(120, Math.floor(scroller.clientWidth) - PAD_X * 2);
      if (Math.abs(next - roomWidthRef.current) >= 1) {
        zoomAnchorRef.current = anchorForPage();
        roomWidthRef.current = next;
        setRoomWidth(next);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [status, anchorForPage]);

  useEffect(() => {
    if (status !== "ready") return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const onScroll = () => {
      if (scrollFrame.current) return;
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = 0;
        updateVisible();
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (scrollFrame.current) {
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = 0;
      }
    };
  }, [status, updateVisible]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !tops || !sizes) return;
    const zoomAnchor = zoomAnchorRef.current;
    if (zoomAnchor && zoomAnchor.page <= sizes.heights.length) {
      zoomAnchorRef.current = null;
      const index = zoomAnchor.page - 1;
      const height = sizes.heights[index]! * scale;
      scroller.scrollTop = Math.max(0, (tops[index] ?? 0) + zoomAnchor.fraction * height + PAD_TOP);
    } else if (anchorRef.current) {
      const anchor = anchorRef.current;
      anchorRef.current = null;
      if (anchor.page <= sizes.heights.length) {
        scroller.scrollTop = Math.max(0, (tops[anchor.page - 1] ?? 0) + anchor.within + PAD_TOP);
      }
    }
    updateVisible();
  }, [tops, sizes, scale, updateVisible]);

  // After a rebuilt PDF is laid out, return to the page the reader was on.
  useEffect(() => {
    const page = resumePageRef.current;
    if (!page || status !== "ready" || !tops || !sizes) return;
    resumePageRef.current = 0;
    requestAnimationFrame(() => scrollToPage(page));
  }, [status, tops, sizes, scrollToPage]);

  useEffect(() => {
    if (pageInputRef.current && document.activeElement === pageInputRef.current) return;
    setPageInput(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (!searchOpen) return;
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, [searchOpen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || searchOpen) return;
      event.preventDefault();
      event.stopPropagation();
      setFullscreen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fullscreen, searchOpen]);

  /* ──────────────────────────────── search ──────────────────────────────── */

  useEffect(() => {
    const wanted = query.trim();
    if (!doc || !wanted) {
      setMatches([]);
      setMatchIndex(0);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        const found: PdfMatch[] = [];
        for (
          let pageNumber = 1;
          pageNumber <= doc.numPages && !cancelled && found.length < MAX_MATCHES;
          pageNumber += 1
        ) {
          const items = await getTextItems(pageNumber).catch(() => [] as PdfTextItem[]);
          if (cancelled) return;
          const text = pageTextOf(items);
          if (!text) continue;
          const pageMatches = findAllMatches(text, wanted, pageNumber, MAX_MATCHES - found.length);
          if (pageMatches.length) found.push(...pageMatches);
          if (pageNumber % 15 === 0) setMatches(found.slice());
        }
        if (cancelled) return;
        setMatches(found);
        setMatchIndex(0);
        setSearching(false);
        if (found[0]) scrollToPage(found[0].page);
      })();
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc, query, getTextItems, scrollToPage]);

  const pageMatches = useMemo(() => {
    const map = new Map<number, PdfMatch[]>();
    for (const match of matches) {
      const list = map.get(match.page);
      if (list) list.push(match);
      else map.set(match.page, [match]);
    }
    return map;
  }, [matches]);

  const currentMatch = matches[matchIndex];

  const stepMatch = (direction: 1 | -1) => {
    if (!matches.length) return;
    const next = (matchIndex + direction + matches.length) % matches.length;
    const match = matches[next];
    setMatchIndex(next);
    if (match && match.page !== currentPageRef.current) scrollToPage(match.page);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    setMatches([]);
    setMatchIndex(0);
    setSearching(false);
  };

  const openSearch = () => {
    setSearchOpen(true);
  };

  /* ─────────────────────────────── controls ─────────────────────────────── */

  const changeZoom = (direction: 1 | -1) => {
    const current = zoomRef.current;
    let index = ZOOM_STEPS.findIndex((value) => value >= current - 0.001);
    if (index === -1) index = ZOOM_STEPS.length - 1;
    const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index + direction))]!;
    if (Math.abs(next - current) < 0.001) return;
    zoomAnchorRef.current = anchorForPage();
    zoomRef.current = next;
    setZoom(next);
  };

  const fitWidth = () => {
    if (Math.abs(zoomRef.current - 1) < 0.001) return;
    zoomAnchorRef.current = anchorForPage();
    zoomRef.current = 1;
    setZoom(1);
  };

  const submitPage = (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    const target = Number.isFinite(parsed)
      ? Math.min(numPages, Math.max(1, parsed))
      : currentPageRef.current;
    scrollToPage(target);
    setPageInput(String(target));
    pageInputRef.current?.blur();
  };

  const download = useCallback(() => {
    try {
      const leaf = sourceName.split(/[\\/]/).pop()?.trim() || "document.pdf";
      const filename = /\.pdf$/i.test(leaf) ? leaf : `${leaf}.pdf`;
      const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      /* the browser refused a download: nothing else to do here */
    }
  }, [bytes, sourceName]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const typing =
      Boolean(target) &&
      (target!.tagName === "INPUT" ||
        target!.tagName === "TEXTAREA" ||
        target!.tagName === "SELECT" ||
        target!.isContentEditable);
    const mod = event.metaKey || event.ctrlKey;

    if (mod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      event.stopPropagation();
      openSearch();
      return;
    }
    if (mod && (event.key === "=" || event.key === "+")) {
      event.preventDefault();
      event.stopPropagation();
      changeZoom(1);
      return;
    }
    if (mod && event.key === "-") {
      event.preventDefault();
      event.stopPropagation();
      changeZoom(-1);
      return;
    }
    if (typing) return;

    if (event.key === "Escape") {
      if (searchOpen) {
        event.stopPropagation();
        closeSearch();
        return;
      }
      if (fullscreen) {
        event.stopPropagation();
        setFullscreen(false);
      }
      return;
    }
    if (status !== "ready") return;
    if (event.key === "PageDown" || event.key === "ArrowRight") {
      event.preventDefault();
      scrollToPage(currentPageRef.current + 1);
    } else if (event.key === "PageUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      scrollToPage(currentPageRef.current - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      scrollToPage(1);
    } else if (event.key === "End") {
      event.preventDefault();
      scrollToPage(numPagesRef.current);
    }
  };

  const canZoomOut = zoom > ZOOM_STEPS[0]! + 0.001;
  const canZoomIn = zoom < ZOOM_STEPS[ZOOM_STEPS.length - 1]! - 0.001;

  const findStatus = !query.trim()
    ? ""
    : searching && matches.length === 0
      ? "Searching…"
      : matches.length === 0
        ? "No matches"
        : `${matchIndex + 1} of ${matches.length}`;

  /* ──────────────────────────────── render ──────────────────────────────── */

  const pagesHeight = tops && numPages > 0 ? Math.max(0, (tops[numPages] ?? 0) - PAGE_GAP) : 0;
  const visibleCount = range[1] >= range[0] ? range[1] - range[0] + 1 : 0;

  return (
    <div
      ref={rootRef}
      className={cx("pdfv", fullscreen && "is-fullscreen", className)}
      onKeyDown={onKeyDown}
    >
      {status === "ready" && doc && sizes && tops && (
        <>
          <div className="pdfv-bar" role="toolbar" aria-label="PDF controls">
            <div className="pdfv-group">
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Previous page"
                title="Previous page"
                disabled={currentPage <= 1}
                onClick={() => scrollToPage(currentPage - 1)}
              >
                <Chevron dir="left" />
              </button>
              <form className="pdfv-pageform" onSubmit={submitPage}>
                <input
                  ref={pageInputRef}
                  className="pdfv-pageinput"
                  aria-label="Page"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ""))}
                  onBlur={() => setPageInput(String(currentPageRef.current))}
                />
                <span className="pdfv-total">/ {numPages}</span>
              </form>
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Next page"
                title="Next page"
                disabled={currentPage >= numPages}
                onClick={() => scrollToPage(currentPage + 1)}
              >
                <Chevron dir="right" />
              </button>
            </div>

            <span className="pdfv-sep" aria-hidden="true" />

            <div className="pdfv-group">
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Zoom out"
                title="Zoom out"
                disabled={!canZoomOut}
                onClick={() => changeZoom(-1)}
              >
                <Icon name="minus" size={14} />
              </button>
              <button
                type="button"
                className="pdfv-btn pdfv-zoom"
                aria-label="Fit width"
                title="Fit width"
                onClick={fitWidth}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Zoom in"
                title="Zoom in"
                disabled={!canZoomIn}
                onClick={() => changeZoom(1)}
              >
                <Icon name="plus" size={14} />
              </button>
            </div>

            <span className="pdfv-spacer" />

            <div className="pdfv-group">
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Search in document"
                title="Search (⌘F)"
                aria-pressed={searchOpen}
                onClick={() => (searchOpen ? closeSearch() : openSearch())}
              >
                <Icon name="search" size={14} />
              </button>
              <button
                type="button"
                className="pdfv-btn"
                aria-label="Download PDF"
                title="Download PDF"
                onClick={download}
              >
                <Icon name="download" size={14} />
                <span className="pdfv-label">Download</span>
              </button>
              <button
                type="button"
                className="pdfv-btn"
                aria-label={fullscreen ? "Exit full screen" : "Full screen"}
                title={fullscreen ? "Exit full screen (Esc)" : "Full screen"}
                aria-pressed={fullscreen}
                onClick={() => setFullscreen((value) => !value)}
              >
                <Icon name="frame" size={14} />
              </button>
            </div>
          </div>

          {searchOpen && (
            <div className="pdfv-find">
              <Icon name="search" size={13} />
              <input
                ref={findInputRef}
                type="search"
                aria-label="Search in document"
                placeholder="Search in document"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    stepMatch(event.shiftKey ? -1 : 1);
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    closeSearch();
                  }
                }}
              />
              <span className="pdfv-find-count" role="status">
                {findStatus}
              </span>
              <button
                type="button"
                className="pdfv-btn pdfv-btn-small"
                aria-label="Previous match"
                title="Previous match"
                disabled={matches.length === 0}
                onClick={() => stepMatch(-1)}
              >
                <Chevron dir="up" />
              </button>
              <button
                type="button"
                className="pdfv-btn pdfv-btn-small"
                aria-label="Next match"
                title="Next match"
                disabled={matches.length === 0}
                onClick={() => stepMatch(1)}
              >
                <Chevron dir="down" />
              </button>
              <button
                type="button"
                className="pdfv-btn pdfv-btn-small"
                aria-label="Close search"
                title="Close search"
                onClick={closeSearch}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          )}

          <div
            ref={scrollerRef}
            className="pdfv-scroller"
            tabIndex={0}
            role="region"
            aria-label={`${sourceName} pages`}
            data-pdf-viewer=""
          >
            <div
              className="pdfv-pages"
              style={{ height: pagesHeight, width: Math.ceil(widest * scale) }}
            >
              {visibleCount > 0 &&
                Array.from({ length: visibleCount }, (_, offset) => {
                  const number = range[0] + offset;
                  const index = number - 1;
                  return (
                    <div
                      key={number}
                      className="pdfv-slot"
                      style={{ top: tops[index] ?? 0 }}
                    >
                      <PdfPage
                        pdf={doc}
                        number={number}
                        total={numPages}
                        scale={scale}
                        size={{ width: sizes.widths[index]!, height: sizes.heights[index]! }}
                        onSize={learnSize}
                        onSelect={handleSelect}
                        getTextItems={getTextItems}
                        matches={pageMatches.get(number) ?? NO_MATCHES}
                        currentMatch={currentMatch?.page === number ? currentMatch : undefined}
                        sourceName={sourceName}
                      />
                    </div>
                  );
                })}
            </div>
            <p className="pdfv-hint">
              Select text on a page to use it as context · {numPages}{" "}
              {numPages === 1 ? "page" : "pages"}
            </p>
          </div>
        </>
      )}

      {status === "loading" && (
        <div className="pdfv-state" role="status">
          <span className="pdfv-spinner" aria-hidden="true">
            <Icon name="loader" size={20} />
          </span>
          <strong>Opening PDF…</strong>
          <span>Preparing the pages.</span>
        </div>
      )}

      {status === "error" && (
        <div className="pdfv-state is-error" role="alert">
          <Icon name="alert" size={20} />
          <strong>Could not open this PDF</strong>
          <span>{error || "The file may be damaged or password protected."}</span>
          <button type="button" className="pdfv-retry" onClick={() => setRetry((value) => value + 1)}>
            <Icon name="refresh" size={13} />
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────── one page ─────────────────────────────── */

function PdfPage({
  pdf,
  number,
  total,
  scale,
  size,
  onSize,
  onSelect,
  getTextItems,
  matches,
  currentMatch,
  sourceName,
}: {
  pdf: PdfDoc;
  number: number;
  total: number;
  scale: number;
  size: PageSize;
  onSize: (page: number, size: PageSize) => void;
  onSelect: (text: string, label: string) => void;
  getTextItems: (page: number) => Promise<PdfTextItem[]>;
  matches: PdfMatch[];
  currentMatch?: PdfMatch;
  sourceName: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const layerRef = useRef<{ items: PdfTextItem[]; viewport: PdfViewport } | null>(null);
  const matchesRef = useRef(matches);
  matchesRef.current = matches;
  const currentKey = currentMatch
    ? `${currentMatch.page}:${currentMatch.start}:${currentMatch.end}`
    : "";
  const currentKeyRef = useRef(currentKey);
  currentKeyRef.current = currentKey;
  const scrolledKeyRef = useRef("");

  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [links, setLinks] = useState<PageLink[]>([]);
  const [textVersion, setTextVersion] = useState(0);

  const width = Math.max(1, Math.floor(size.width * scale));
  const height = Math.max(1, Math.floor(size.height * scale));

  const paintTextLayer = useCallback(() => {
    const host = textRef.current;
    if (!host) return;
    host.replaceChildren();
    const layer = layerRef.current;
    if (!layer) return;
    const { items, viewport } = layer;
    const currentMatches = matchesRef.current;
    const activeKey = currentKeyRef.current;
    const fragment = document.createDocumentFragment();
    let offset = 0;

    for (const item of items) {
      if (!isRenderable(item)) continue;
      const str = item.str ?? "";
      const start = offset;
      const end = offset + str.length;
      offset = end;
      const tx = composeTransform(
        viewport.transform as unknown as number[],
        item.transform ?? [],
      );
      const fontHeight = Math.hypot(tx[2]!, tx[3]!);
      if (!Number.isFinite(fontHeight) || fontHeight <= 0) continue;

      const span = document.createElement("span");
      span.style.left = `${tx[4]}px`;
      span.style.top = `${tx[5]! - fontHeight}px`;
      span.style.fontSize = `${fontHeight}px`;

      const inside = currentMatches.filter((match) => match.start < end && match.end > start);
      if (inside.length === 0) {
        span.textContent = str;
      } else {
        let cursor = 0;
        for (const match of inside) {
          const from = Math.max(0, match.start - start);
          const to = Math.min(str.length, match.end - start);
          if (to <= from) continue;
          if (from > cursor) span.appendChild(document.createTextNode(str.slice(cursor, from)));
          const mark = document.createElement("mark");
          if (`${match.page}:${match.start}:${match.end}` === activeKey) {
            mark.className = "is-current";
          }
          mark.textContent = str.slice(from, to);
          span.appendChild(mark);
          cursor = to;
        }
        if (cursor < str.length) span.appendChild(document.createTextNode(str.slice(cursor)));
      }
      fragment.appendChild(span);
    }
    host.appendChild(fragment);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let renderTask: PdfRenderTask | null = null;
    layerRef.current = null;
    textRef.current?.replaceChildren();
    setLinks([]);
    setBroken(false);
    setReady(false);
    const canvas = canvasRef.current;
    if (!canvas) return;

    const run = async () => {
      try {
        const page = await pdf.getPage(number);
        if (cancelled) return;

        const base = page.getViewport({ scale: 1 });
        const natural = usablePageSize(base.width, base.height);
        const expected = sizeRef.current;
        if (
          Math.abs(natural.width - expected.width) > 0.6 ||
          Math.abs(natural.height - expected.height) > 0.6
        ) {
          onSize(number, natural);
        }

        const cssViewport = page.getViewport({ scale });
        const ratio = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
        const pixelViewport = page.getViewport({ scale: scale * ratio });
        canvas.width = Math.max(1, Math.floor(pixelViewport.width));
        canvas.height = Math.max(1, Math.floor(pixelViewport.height));
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        const context = canvas.getContext("2d");
        if (context) {
          renderTask = page.render({ canvas, canvasContext: context, viewport: pixelViewport });
          await renderTask.promise;
          renderTask = null;
        }
        if (cancelled) return;
        setReady(true);

        try {
          const content = await page.getTextContent();
          if (cancelled) return;
          layerRef.current = {
            items: (content?.items ?? []) as unknown as PdfTextItem[],
            viewport: cssViewport,
          };
          setTextVersion((count) => count + 1);
        } catch {
          /* A scanned PDF has no text layer; the page picture still shows. */
        }

        try {
          const annotations = await page.getAnnotations();
          if (cancelled) return;
          const nextLinks: PageLink[] = [];
          for (const raw of annotations as Array<{
            subtype?: string;
            url?: string;
            rect?: number[];
          }>) {
            if (
              raw?.subtype !== "Link" ||
              typeof raw.url !== "string" ||
              !/^(https?:|mailto:)/i.test(raw.url)
            ) {
              continue;
            }
            const rect = raw.rect;
            if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) continue;
            const [ax, ay] = cssViewport.convertToViewportPoint(rect[0]!, rect[1]!) as number[];
            const [bx, by] = cssViewport.convertToViewportPoint(rect[2]!, rect[3]!) as number[];
            nextLinks.push({
              url: raw.url,
              left: Math.min(ax, bx),
              top: Math.min(ay, by),
              width: Math.abs(bx - ax),
              height: Math.abs(by - ay),
            });
          }
          setLinks(nextLinks);
        } catch {
          /* links are optional */
        }
      } catch {
        if (!cancelled) setBroken(true);
      }
    };
    void run();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          /* already finished */
        }
      }
    };
  }, [pdf, number, scale, attempt, onSize, getTextItems]);

  useEffect(() => {
    paintTextLayer();
    if (!currentKey) return;
    const key = `${currentKey}@${textVersion}`;
    if (scrolledKeyRef.current === key) return;
    const mark = textRef.current?.querySelector<HTMLElement>("mark.is-current");
    if (!mark) return;
    scrolledKeyRef.current = key;
    mark.scrollIntoView({ block: "center", inline: "nearest" });
  }, [matches, currentKey, textVersion, paintTextLayer]);

  const handleMouseUp = () => {
    const frame = frameRef.current;
    const selection = window.getSelection();
    if (!frame || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (!frame.contains(range.commonAncestorContainer)) return;
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (text.length >= 2) onSelect(text, `${sourceName} · page ${number}`);
  };

  return (
    <div
      ref={frameRef}
      className={cx("pdfv-page", !ready && !broken && "is-loading")}
      data-page={number}
      style={{ width, height }}
      onMouseUp={handleMouseUp}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <div ref={textRef} className="pdfv-text" />
      {links.map((link, index) => (
        <a
          key={`${link.url}-${index}`}
          className="pdfv-link"
          href={link.url}
          target="_blank"
          rel="noreferrer noopener"
          title={link.url}
          aria-label={link.url}
          style={{
            left: link.left,
            top: link.top,
            width: link.width,
            height: link.height,
          }}
        />
      ))}
      {!ready && !broken && <div className="pdfv-page-skeleton" aria-hidden="true" />}
      {broken && (
        <div className="pdfv-page-error" role="alert">
          <span>This page could not be drawn.</span>
          <button
            type="button"
            className="pdfv-retry small"
            onClick={() => setAttempt((count) => count + 1)}
          >
            Retry
          </button>
        </div>
      )}
      <span className="pdfv-page-num" aria-hidden="true">
        {number} / {total}
      </span>
    </div>
  );
}
