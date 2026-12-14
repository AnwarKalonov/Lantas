import { useState } from "react";
import {
  EMPTY_WIDGET,
  WIDGET_ICONS,
  WIDGET_KINDS,
  WIDGET_TEMPLATES,
  WIDGET_TINTS,
  parseWidget,
  persistWidget,
  removeWidget,
  widgetJson,
  widgetSlug,
  type NotchWidget,
  type NotchWidgetKind,
  type NotchWidgetTint,
} from "../lib/notchWidgets";
import type { NotchAgenda, NotchMedia, NotchStats, NotchSystemInfo } from "../lib/native";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";

interface NotchWidgetsProps {
  widgets: NotchWidget[];
  native: boolean;
  loading: boolean;
  error: string | null;
  stats: NotchStats | null;
  system: NotchSystemInfo | null;
  media: NotchMedia | null;
  agenda: NotchAgenda | null;
  onRefresh: () => void | Promise<void>;
  onOpenFolder: () => void;
}

export function NotchWidgets({
  widgets,
  native,
  loading,
  error,
  stats,
  system,
  media,
  agenda,
  onRefresh,
  onOpenFolder,
}: NotchWidgetsProps) {
  const [editing, setEditing] = useState<NotchWidget | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const startNew = () => {
    setEditing({
      ...EMPTY_WIDGET,
      id: widgetSlug(""),
      value: "1",
      source: "local",
    });
    setMessage(null);
    setImportOpen(false);
  };

  const importJson = () => {
    try {
      const parsed = JSON.parse(importText) as unknown;
      const widget = parseWidget(parsed, "imported-widget", "local");
      if (!widget) throw new Error("The JSON needs a title and an object at the top level.");
      setEditing(widget);
      setImportOpen(false);
      setImportText("");
      setMessage(null);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "That JSON could not be read.");
    }
  };

  if (templatesOpen) {
    return (
      <div className="nn-widgets-pane">
        <header className="nn-pane-bar">
          <span className="nn-pane-title">
            <Icon name="grid" size={12} /> Templates
          </span>
          <div className="nn-pane-actions">
            <button
              type="button"
              className="nn-round is-small"
              onClick={() => setTemplatesOpen(false)}
              aria-label="Back to widgets"
              title="Back"
            >
              <Icon name="chevronRight" size={12} className="is-back" />
            </button>
          </div>
        </header>
        <div className="nn-template-grid">
          {WIDGET_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className="nn-widget-template"
              onClick={() => {
                setEditing({ ...template, id: widgetSlug(template.id), source: "local" });
                setTemplatesOpen(false);
                setMessage(null);
              }}
            >
              <Icon name={template.icon as IconName} size={12} />
              <span>{template.title}</span>
              <Icon name="plus" size={10} />
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (editing) {
    return (
      <WidgetEditor
        widget={editing}
        native={native}
        busy={busy}
        onChange={setEditing}
        onCancel={() => setEditing(null)}
        onSave={async () => {
          setBusy(true);
          const result = await persistWidget(editing, native);
          setBusy(false);
          if (result.error) {
            setMessage(result.error);
            return;
          }
          setEditing(null);
          setMessage(native ? "Saved to the widgets folder" : "Widget saved");
          await onRefresh();
        }}
        onDelete={async () => {
          setBusy(true);
          const failure = await removeWidget(editing, native);
          setBusy(false);
          if (failure) {
            setMessage(failure);
            return;
          }
          setEditing(null);
          await onRefresh();
        }}
        onCopy={async () => {
          try {
            await navigator.clipboard.writeText(widgetJson(editing));
            setMessage("JSON copied");
          } catch {
            setMessage("Could not copy the JSON");
          }
        }}
        message={message}
      />
    );
  }

  return (
    <div className="nn-widgets-pane">
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="grid" size={12} /> Widgets
        </span>
        <div className="nn-pane-actions">
          {native && (
            <button
              type="button"
              className="nn-round is-small"
              onClick={onOpenFolder}
              aria-label="Open widgets folder"
              title="Open ~/.lantas/notch/widgets"
            >
              <Icon name="folder" size={12} />
            </button>
          )}
          <button type="button" className="nn-round is-small" onClick={startNew} aria-label="New widget" title="New widget">
            <Icon name="plus" size={12} />
          </button>
        </div>
      </header>

      <LiveWidgets stats={stats} system={system} media={media} agenda={agenda} />

      <div className="nn-widget-toolbar">
        <span>
          {widgets.length} custom {widgets.length === 1 ? "widget" : "widgets"}
          {native ? " · file-backed" : " · saved in this preview"}
        </span>
        <div className="nn-widget-tools">
          <button
            type="button"
            className="nn-text-btn"
            onClick={() => setTemplatesOpen(true)}
          >
            Templates
          </button>
          <button
            type="button"
            className={cx("nn-text-btn", importOpen && "is-active")}
            onClick={() => setImportOpen((value) => !value)}
          >
            Import JSON
          </button>
          <button
            type="button"
            className="nn-icon-btn"
            onClick={() => void onRefresh()}
            aria-label="Refresh widgets"
            title="Refresh"
          >
            <Icon name="refresh" size={12} className={loading ? "is-spinning" : undefined} />
          </button>
        </div>
      </div>

      {importOpen && (
        <div className="nn-import">
          <textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder={'{\n  "title": "Deploys today",\n  "kind": "metric",\n  "value": "3"\n}'}
            spellCheck={false}
            aria-label="Widget JSON"
          />
          <div className="nn-import-actions">
            <span>Paste a widget somebody sent you.</span>
            <button
              type="button"
              className="nn-btn is-primary"
              onClick={importJson}
              disabled={!importText.trim()}
            >
              Preview
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="nn-widget-error">
          <Icon name="alert" size={13} />
          <span>{error}</span>
        </div>
      )}
      {message && <p className="nn-widget-message">{message}</p>}

      {widgets.length === 0 ? (
        <div className="nn-widgets-empty">
          <span className="nn-widgets-glyph">
            <Icon name="grid" size={24} />
          </span>
          <strong>No custom widgets yet</strong>
          <p>The live cards above are real. Add a custom card for a note or your own number.</p>
          <div className="nn-widget-templates">
            {WIDGET_TEMPLATES.slice(0, 4).map((template) => (
              <button
                key={template.id}
                type="button"
                className="nn-widget-template"
                onClick={() => {
                  setEditing({ ...template, id: widgetSlug(template.id), source: "local" });
                  setMessage(null);
                }}
              >
                <Icon name={template.icon as IconName} size={13} />
                <span>{template.title}</span>
                <Icon name="plus" size={10} />
              </button>
            ))}
            <button
              type="button"
              className="nn-widget-template"
              onClick={() => setTemplatesOpen(true)}
            >
              <Icon name="grid" size={13} />
              <span>All templates</span>
              <Icon name="chevronRight" size={10} />
            </button>
          </div>
          {native && (
            <button type="button" className="nn-text-btn" onClick={onOpenFolder}>
              Open the widgets folder <Icon name="external" size={9} />
            </button>
          )}
        </div>
      ) : (
        <div className="nn-widget-grid">
          {widgets.map((widget) => (
            <WidgetCard
              key={widget.id}
              widget={widget}
              onEdit={() => {
                setEditing(widget);
                setMessage(null);
              }}
            />
          ))}
        </div>
      )}

    </div>
  );
}

function formatBytes(value: number): string {
  if (!value) return "—";
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * The default row of widgets is the Mac itself, not sample numbers. Every
 * value here comes from a live command, so the tab is useful before the user
 * writes a single JSON file.
 */
function LiveWidgets({
  stats,
  system,
  media,
  agenda,
}: {
  stats: NotchStats | null;
  system: NotchSystemInfo | null;
  media: NotchMedia | null;
  agenda: NotchAgenda | null;
}) {
  const battery = stats?.battery ?? null;
  const memoryPercent = stats?.memoryTotal
    ? Math.min(100, (stats.memoryUsed / stats.memoryTotal) * 100)
    : 0;
  const diskFree = stats?.diskTotal ? Math.max(0, stats.diskTotal - stats.diskUsed) : 0;
  const now = Date.now();
  const nextEvent = (agenda?.items ?? [])
    .filter(
      (item) =>
        item.kind === "event" &&
        item.start &&
        // The agenda starts a day back so Today can show what just ended.
        // "Next event" must not point at yesterday.
        new Date(item.start).getTime() >= now - 60_000,
    )
    .sort((left, right) => left.start.localeCompare(right.start))[0];
  const eventTime = nextEvent
    ? new Date(nextEvent.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "";

  const cards = [
    {
      id: "live-battery",
      icon: "battery" as IconName,
      title: "Battery",
      value: battery == null ? "—" : `${battery}%`,
      detail: battery == null ? "Desktop Mac" : stats?.charging ? "Charging" : "On battery",
    },
    {
      id: "live-memory",
      icon: "cpu" as IconName,
      title: "Memory",
      value: stats ? `${Math.round(memoryPercent)}%` : "—",
      detail: stats ? `${formatBytes(stats.memoryUsed)} of ${formatBytes(stats.memoryTotal)}` : "Reading…",
    },
    {
      id: "live-disk",
      icon: "archive" as IconName,
      title: "Storage free",
      value: diskFree ? formatBytes(diskFree) : "—",
      detail: stats?.diskTotal ? `of ${formatBytes(stats.diskTotal)}` : "Reading…",
    },
    {
      id: "live-cpu",
      icon: "chart" as IconName,
      title: "CPU",
      value: stats ? `${stats.cpu.toFixed(0)}%` : "—",
      detail: stats ? `${stats.cores} cores` : "Reading…",
    },
    {
      id: "live-media",
      icon: "music" as IconName,
      title: "Now playing",
      value: media?.title || "Nothing",
      detail: media ? `${media.artist || media.app}${media.playing ? " · playing" : " · paused"}` : "Start a track anywhere",
    },
    {
      id: "live-event",
      icon: "calendar" as IconName,
      title: "Next event",
      value: nextEvent?.title || "Clear",
      detail: nextEvent ? `${eventTime} · ${nextEvent.calendar || "Calendar"}` : "Nothing upcoming",
    },
  ];

  return (
    <section className="nn-widget-live">
      <div className="nn-widget-live-head">
        <span>Live from this Mac</span>
        <span>{system?.name || "On device"} · updates itself</span>
      </div>
      <div className="nn-widget-grid">
        {cards.map((card) => (
          <div key={card.id} className="nn-widget-card is-neutral is-live">
            <div className="nn-widget-card-head">
              <span className="nn-widget-icon">
                <Icon name={card.icon} size={13} />
              </span>
              <span className="nn-widget-kind">Live</span>
            </div>
            <span className="nn-widget-title">{card.title}</span>
            <div className="nn-widget-value">
              <strong>{card.value}</strong>
            </div>
            <span className="nn-widget-detail">{card.detail}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function WidgetCard({ widget, onEdit }: { widget: NotchWidget; onEdit: () => void }) {
  return (
    <button
      type="button"
      className={cx("nn-widget-card", `is-${widget.tint}`)}
      onClick={onEdit}
      title="Edit widget"
    >
      <div className="nn-widget-card-head">
        <span className="nn-widget-icon">
          <Icon name={widget.icon as IconName} size={13} />
        </span>
        <span className="nn-widget-kind">{widget.source === "file" ? "File" : "Widget"}</span>
        <Icon name="pencil" size={10} className="nn-widget-edit" />
      </div>
      <span className="nn-widget-title">{widget.title}</span>
      {widget.kind === "list" ? (
        <div className="nn-widget-list">
          {widget.items.slice(0, 3).map((item) => (
            <span key={item.label}>
              <em>{item.label}</em>
              <strong>{item.value}</strong>
            </span>
          ))}
        </div>
      ) : widget.kind === "text" ? (
        <p className="nn-widget-body">{widget.body || widget.detail}</p>
      ) : (
        <div className="nn-widget-value">
          <strong>{widget.value || "—"}</strong>
          {widget.unit && <small>{widget.unit}</small>}
        </div>
      )}
      {widget.detail && <span className="nn-widget-detail">{widget.detail}</span>}
    </button>
  );
}

function WidgetEditor({
  widget,
  native,
  busy,
  message,
  onChange,
  onCancel,
  onSave,
  onDelete,
  onCopy,
}: {
  widget: NotchWidget;
  native: boolean;
  busy: boolean;
  message: string | null;
  onChange: (widget: NotchWidget) => void;
  onCancel: () => void;
  onSave: () => void;
  onDelete: () => void;
  onCopy: () => void;
}) {
  const update = <K extends keyof NotchWidget>(key: K, value: NotchWidget[K]) =>
    onChange({ ...widget, [key]: value });

  const setKind = (kind: NotchWidgetKind) => {
    if (kind === "list" && widget.items.length === 0) {
      onChange({ ...widget, kind, items: [{ label: "First row", value: "" }] });
    } else {
      update("kind", kind);
    }
  };

  return (
    <div className="nn-widget-editor">
      <header className="nn-editor-head">
        <button type="button" className="nn-round is-small" onClick={onCancel} aria-label="Back">
          <Icon name="chevronRight" size={13} className="is-back" />
        </button>
        <span className="nn-pane-title">
          {widget.source === "file" ? "File widget" : "Widget"} · {widget.title || "New"}
        </span>
        <button type="button" className="nn-btn is-primary" onClick={onSave} disabled={busy || !widget.title.trim()}>
          {busy ? "Saving…" : "Save"}
        </button>
      </header>

      <div className="nn-editor-preview">
        <WidgetCard widget={widget} onEdit={() => undefined} />
      </div>

      <div className="nn-editor-form">
        <label className="nn-field">
          <span>Title</span>
          <input
            value={widget.title}
            onChange={(event) => update("title", event.target.value)}
            placeholder="Deploys today"
            maxLength={48}
          />
        </label>

        <div className="nn-field">
          <span>Kind</span>
          <div className="nn-segment">
            {WIDGET_KINDS.map((kind) => (
              <button
                key={kind.id}
                type="button"
                className={cx(widget.kind === kind.id && "is-active")}
                onClick={() => setKind(kind.id)}
                title={kind.hint}
              >
                {kind.label}
              </button>
            ))}
          </div>
        </div>

        {(widget.kind === "metric" || widget.kind === "status") && (
          <div className="nn-field-row">
            <label className="nn-field">
              <span>Value</span>
              <input
                value={widget.value}
                onChange={(event) => update("value", event.target.value)}
                maxLength={24}
                placeholder="3"
              />
            </label>
            <label className="nn-field">
              <span>Unit</span>
              <input
                value={widget.unit}
                onChange={(event) => update("unit", event.target.value)}
                maxLength={12}
                placeholder="today"
              />
            </label>
          </div>
        )}

        {widget.kind === "text" && (
          <label className="nn-field">
            <span>Note</span>
            <textarea
              value={widget.body}
              onChange={(event) => update("body", event.target.value)}
              maxLength={280}
              placeholder="Keep it to one sentence."
            />
          </label>
        )}

        {widget.kind === "list" && (
          <div className="nn-field">
            <span>Rows</span>
            <div className="nn-editor-rows">
              {widget.items.map((item, index) => (
                <div key={index} className="nn-editor-row">
                  <input
                    value={item.label}
                    onChange={(event) =>
                      update(
                        "items",
                        widget.items.map((entry, entryIndex) =>
                          entryIndex === index ? { ...entry, label: event.target.value } : entry,
                        ),
                      )
                    }
                    placeholder="Label"
                    maxLength={42}
                  />
                  <input
                    value={item.value ?? ""}
                    onChange={(event) =>
                      update(
                        "items",
                        widget.items.map((entry, entryIndex) =>
                          entryIndex === index ? { ...entry, value: event.target.value } : entry,
                        ),
                      )
                    }
                    placeholder="Value"
                    maxLength={18}
                  />
                  <button
                    type="button"
                    className="nn-icon-btn is-quiet"
                    onClick={() =>
                      update(
                        "items",
                        widget.items.filter((_entry, entryIndex) => entryIndex !== index),
                      )
                    }
                    aria-label="Remove row"
                  >
                    <Icon name="close" size={10} />
                  </button>
                </div>
              ))}
              {widget.items.length < 6 && (
                <button
                  type="button"
                  className="nn-text-btn"
                  onClick={() =>
                    update("items", [...widget.items, { label: "New row", value: "" }])
                  }
                >
                  <Icon name="plus" size={10} /> Add row
                </button>
              )}
            </div>
          </div>
        )}

        <label className="nn-field">
          <span>Detail</span>
          <input
            value={widget.detail}
            onChange={(event) => update("detail", event.target.value)}
            maxLength={80}
            placeholder="Last one 12m ago"
          />
        </label>

        <div className="nn-field">
          <span>Icon</span>
          <div className="nn-icon-grid">
            {WIDGET_ICONS.map((icon) => (
              <button
                key={icon}
                type="button"
                className={cx(widget.icon === icon && "is-active")}
                onClick={() => update("icon", icon)}
                aria-label={icon}
                title={icon}
              >
                <Icon name={icon as IconName} size={14} />
              </button>
            ))}
          </div>
        </div>

        <div className="nn-field">
          <span>Tint</span>
          <div className="nn-tint-row">
            {WIDGET_TINTS.map((tint) => (
              <button
                key={tint.id}
                type="button"
                className={cx("nn-tint", `is-${tint.id}`, widget.tint === tint.id && "is-active")}
                onClick={() => update("tint", tint.id as NotchWidgetTint)}
                title={tint.label}
                aria-label={tint.label}
              />
            ))}
          </div>
        </div>
      </div>

      <footer className="nn-editor-foot">
        <div>
          <button type="button" className="nn-text-btn is-danger" onClick={onDelete}>
            <Icon name="trash" size={10} /> Delete
          </button>
          <button type="button" className="nn-text-btn" onClick={onCopy}>
            Copy JSON
          </button>
        </div>
        <span>
          {native ? "Saved as a .json in the widgets folder" : "Saved in this browser preview"}
        </span>
      </footer>
      {message && <p className="nn-widget-message">{message}</p>}
    </div>
  );
}
