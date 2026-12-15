import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { notchDragOut, notchShelfPreview } from "../lib/native";
import type { NotchShelfItem } from "../lib/notch";
import { timeAgo } from "../lib/notch";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";

interface NotchShelfProps {
  items: NotchShelfItem[];
  native: boolean;
  onDropFiles: (files: File[]) => void;
  /** A file drag entered the shelf: keep the panel and the drop area open. */
  onDragStart: () => void;
  /** The drag left or landed: the panel may close again. */
  onDragEnd: () => void;
  /** Native file picker: a 34px bar is a hard drag target. */
  onAddFiles: () => void;
  onAirDrop: () => void;
  onOpen: (item: NotchShelfItem) => void;
  onReveal: (item: NotchShelfItem) => void;
  onQuickLook: (item: NotchShelfItem) => void;
  onRemove: (item: NotchShelfItem) => void;
  onClear: () => void;
}

export function NotchShelf({
  items,
  native,
  onDropFiles,
  onDragStart,
  onDragEnd,
  onAddFiles,
  onAirDrop,
  onOpen,
  onReveal,
  onQuickLook,
  onRemove,
  onClear,
}: NotchShelfProps) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    depth.current = 0;
    setDragging(false);
    onDragEnd();
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) onDropFiles(files);
  };

  // The panel never closes while a file is in flight, so a drag that crosses
  // the shell cannot leave the file with nothing to land on.
  const enter = () => {
    onDragStart();
    setDragging(true);
  };

  return (
    <div className="nn-shelf">
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="tray" size={12} /> Shelf
          {items.length > 0 && <span className="nn-count">{items.length}</span>}
        </span>
        <div className="nn-shelf-head-actions">
          <button type="button" className="nn-text-btn" onClick={onAddFiles}>
            <Icon name="plus" size={10} /> Add files
          </button>
          <button type="button" className="nn-text-btn" onClick={onAirDrop}>
            <Icon name="airdrop" size={10} /> AirDrop
          </button>
          {items.length > 0 && (
            <button type="button" className="nn-text-btn" onClick={onClear}>
              Clear
            </button>
          )}
        </div>
      </header>

      <div
        className={cx("nn-dropzone", dragging && "is-dragging", items.length === 0 && "is-empty")}
        onDragEnter={(event) => {
          event.preventDefault();
          depth.current += 1;
          enter();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          // A native drop area that lost its first enter still recovers here.
          if (!dragging) enter();
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) {
            setDragging(false);
            onDragEnd();
          }
        }}
        onDrop={drop}
      >
        {items.length === 0 ? (
          <div className="nn-shelf-empty">
            <span className="nn-shelf-glyph">
              <Icon name="tray" size={28} />
            </span>
            <strong>{dragging ? "Let go" : "Drop files here"}</strong>
            <p>A temporary landing pad. File paths stay on this Mac.</p>
            <button type="button" className="nn-btn is-primary" onClick={onAddFiles}>
              <Icon name="plus" size={11} /> Add files
            </button>
            {!native && (
              <span className="nn-preview-hint">
                In the browser preview, dropping a file only fills the shelf.
              </span>
            )}
          </div>
        ) : (
          <>
            <div className="nn-shelf-grid">
              {items.map((item) => (
                <ShelfTile
                  key={item.id}
                  item={item}
                  native={native}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onOpen={onOpen}
                  onReveal={onReveal}
                  onQuickLook={onQuickLook}
                  onRemove={onRemove}
                />
              ))}
              <div className="nn-shelf-add" aria-hidden="true">
                <Icon name="plus" size={18} />
                <span>Drop more</span>
              </div>
            </div>
          </>
        )}
      </div>

      {items.length > 0 && (
        <p className="nn-pane-note">
          {items.length} {items.length === 1 ? "item" : "items"} · Drag a tile out to another app,
          or double-click to open. Removing only clears the shelf.
        </p>
      )}
    </div>
  );
}

function ShelfTile({
  item,
  native,
  onDragStart,
  onDragEnd,
  onOpen,
  onReveal,
  onQuickLook,
  onRemove,
}: {
  item: NotchShelfItem;
  native: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOpen: (item: NotchShelfItem) => void;
  onReveal: (item: NotchShelfItem) => void;
  onQuickLook: (item: NotchShelfItem) => void;
  onRemove: (item: NotchShelfItem) => void;
}) {
  const ext = item.name.split(".").pop()?.toLowerCase() ?? "";
  const icon =
    item.kind === "folder"
      ? "folder"
      : ["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext)
        ? "camera"
        : ["md", "txt", "pdf", "doc", "docx", "rtf"].includes(ext)
          ? "doc"
          : ["zip", "tar", "gz", "dmg"].includes(ext)
            ? "archive"
            : ["ts", "tsx", "js", "jsx", "json", "swift", "rs", "py", "css"].includes(ext)
              ? "terminal"
              : "file";

  const [preview, setPreview] = useState<string | null>(null);
  const tracking = useRef<(() => void) | null>(null);

  // The real Quick Look thumbnail (or Finder icon) for this file. It is read
  // once per tile and kept in memory only.
  useEffect(() => {
    let alive = true;
    if (!native || item.demo) {
      setPreview(null);
      return;
    }
    void notchShelfPreview(item.path).then((url) => {
      if (alive) setPreview(url);
    });
    return () => {
      alive = false;
    };
  }, [native, item.path, item.demo]);

  useEffect(() => () => tracking.current?.(), []);

  const beginPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!native || item.demo || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button")) return;
    tracking.current?.();
    const originX = event.clientX;
    const originY = event.clientY;
    let started = false;
    let finished = false;
    const cleanup = () => {
      finished = true;
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("blur", onUp, true);
      tracking.current = null;
    };
    const onMove = (move: PointerEvent) => {
      if (started || finished) return;
      if ((move.buttons & 1) === 0) {
        cleanup();
        onDragEnd();
        return;
      }
      const dx = move.clientX - originX;
      const dy = move.clientY - originY;
      if (dx * dx + dy * dy < 20) return;
      // The pointer moved far enough: hand over to a real macOS drag. The
      // native side keeps the drag alive after the webview loses the pointer.
      started = true;
      void notchDragOut([item.path]).then((ok) => {
        if (!ok && !finished) {
          cleanup();
          onDragEnd();
        }
      });
    };
    const onUp = () => {
      if (finished) return;
      const wasStarted = started;
      cleanup();
      if (!wasStarted) onDragEnd();
    };
    onDragStart();
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    window.addEventListener("blur", onUp, true);
    tracking.current = cleanup;
  };

  return (
    <div
      className="nn-shelf-tile"
      onPointerDown={beginPointerDrag}
      onDoubleClick={() => onOpen(item)}
      title={`${item.path} · drag out or double-click to open`}
      draggable={false}
    >
      <span className={cx("nn-shelf-icon", preview && "has-preview", `is-${icon}`)}>
        {preview ? (
          <img className="nn-shelf-thumb" src={preview} alt="" draggable={false} />
        ) : (
          <Icon name={icon as IconName} size={23} />
        )}
      </span>
      <span className="nn-shelf-name">{item.name}</span>
      <span className="nn-shelf-meta">
        {item.size ? formatBytes(item.size) : item.kind} · {timeAgo(item.added)}
      </span>
      <span className="nn-shelf-actions">
        <button
          type="button"
          onClick={() => onQuickLook(item)}
          aria-label="Quick Look"
          title="Quick Look"
          disabled={!native || item.demo}
        >
          <Icon name="eye" size={11} />
        </button>
        <button
          type="button"
          onClick={() => onReveal(item)}
          aria-label="Reveal in Finder"
          title="Reveal in Finder"
          disabled={!native || item.demo}
        >
          <Icon name="folder" size={11} />
        </button>
        <button
          type="button"
          onClick={() => onRemove(item)}
          aria-label="Remove from shelf"
          title="Remove"
        >
          <Icon name="close" size={11} />
        </button>
      </span>
    </div>
  );
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(0)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
}
