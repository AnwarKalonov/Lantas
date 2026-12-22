import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inTauri } from "../lib/native";
import { useStore } from "../lib/store";
import { timeAgo } from "../lib/util";
import { Icon } from "./Icons";
import "../styles-clipboard.css";

/**
 * Clipboard history.
 *
 * The desktop app watches the system clipboard and keeps the last text items
 * in `~/.lantas/clipboard-history.json`. This page reads that list through
 * Tauri commands, so a copied link or code snippet is still here after a
 * restart. The native side owns the capture; this view only searches, copies
 * back, deletes and clears.
 */
interface ClipboardEntry {
  id: string;
  text: string;
  at: number;
  source?: string;
}

const REFRESH_MS = 2000;

export function ClipboardView() {
  const { notify } = useStore();
  const native = inTauri();
  const [items, setItems] = useState<ClipboardEntry[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const invokeClipboard = useCallback(async <T,>(command: string, args?: Record<string, unknown>) => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(command, args);
  }, []);

  const refresh = useCallback(async () => {
    if (!native) {
      setLoading(false);
      return;
    }
    try {
      const list = await invokeClipboard<ClipboardEntry[]>("clipboard_history");
      if (!alive.current) return;
      setItems(Array.isArray(list) ? list : []);
      setError("");
    } catch (cause) {
      if (!alive.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [invokeClipboard, native]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    if (!native) return () => {
      alive.current = false;
    };
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [native, refresh]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (item) =>
        item.text.toLowerCase().includes(needle) ||
        (item.source ?? "").toLowerCase().includes(needle),
    );
  }, [items, query]);

  const copy = async (item: ClipboardEntry) => {
    try {
      await invokeClipboard("clipboard_copy", { text: item.text });
      setCopiedId(item.id);
      notify("Copied to the clipboard");
      window.setTimeout(() => {
        setCopiedId((current) => (current === item.id ? null : current));
      }, 1400);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not copy", "error");
    }
  };

  const remove = async (item: ClipboardEntry) => {
    try {
      await invokeClipboard("clipboard_delete", { id: item.id });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not remove the item", "error");
    }
  };

  const clearAll = async () => {
    if (!window.confirm("Clear all clipboard history?")) return;
    setBusy(true);
    try {
      await invokeClipboard("clipboard_clear");
      setItems([]);
      notify("Clipboard history cleared");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not clear history", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="clipboard-page">
      <header className="clipboard-head">
        <div className="clipboard-head-copy">
          <h1>Clipboard</h1>
          <p className="clipboard-lede">
            Text you copy on this Mac, newest first. Copy an item back or remove it. A compact copy
            of this list is in the notch Clipboard tab. Nothing leaves this computer.
          </p>
        </div>
        <div className="clipboard-head-actions">
          <button
            type="button"
            className="button-quiet"
            onClick={() => void refresh()}
            disabled={!native}
          >
            <Icon name="refresh" size={13} />
            Refresh
          </button>
          <button
            type="button"
            className="button-quiet clipboard-clear"
            onClick={() => void clearAll()}
            disabled={!native || busy || items.length === 0}
          >
            <Icon name="trash" size={13} />
            Clear all
          </button>
        </div>
      </header>

      {!native ? (
        <div className="clipboard-empty">
          <p>Clipboard history is watched by the Lantas desktop app on a Mac.</p>
        </div>
      ) : (
        <>
          <div className="clipboard-toolbar">
            <label className="clipboard-search">
              <Icon name="search" size={13} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search copied text"
                spellCheck={false}
                aria-label="Search clipboard history"
              />
            </label>
            <span className="clipboard-count">
              {items.length === 1 ? "1 item" : `${items.length} items`}
            </span>
          </div>

          {error && <p className="clipboard-error">{error}</p>}

          {loading ? (
            <div className="clipboard-empty">
              <p>Reading clipboard history…</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="clipboard-empty">
              <Icon name="copy" size={22} />
              <p>
                {items.length === 0
                  ? "Nothing copied yet. Copy text in any app and it appears here."
                  : "No copied text matches that search."}
              </p>
            </div>
          ) : (
            <ul className="clipboard-list">
              {filtered.map((item) => (
                <li className="clipboard-item" key={item.id}>
                  <pre className="clipboard-text">{item.text}</pre>
                  <div className="clipboard-meta">
                    <span className="clipboard-time">
                      {timeAgo(item.at)}
                      {item.source ? ` · ${item.source}` : ""}
                    </span>
                    <span className="clipboard-item-actions">
                      <button
                        type="button"
                        className="clipboard-action"
                        onClick={() => void copy(item)}
                      >
                        <Icon name={copiedId === item.id ? "check" : "copy"} size={12} />
                        {copiedId === item.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        className="clipboard-action is-danger"
                        onClick={() => void remove(item)}
                        aria-label="Delete this item"
                        title="Delete"
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
