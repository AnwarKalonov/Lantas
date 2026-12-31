import {
  notchWidgetsDelete,
  notchWidgetsLoad,
  notchWidgetsSave,
  type NotchWidgetFile,
} from "./native";

export const NOTCH_WIDGETS_KEY = "lantas.notch.widgets.v1";

export type NotchWidgetKind = "metric" | "list" | "text" | "status";
export type NotchWidgetTint = "neutral" | "green" | "orange" | "red" | "blue";

export interface NotchWidgetItem {
  label: string;
  value?: string;
  detail?: string;
}

export interface NotchWidget {
  id: string;
  title: string;
  kind: NotchWidgetKind;
  icon: string;
  /** Big value for metric/status widgets. */
  value: string;
  unit: string;
  detail: string;
  body: string;
  items: NotchWidgetItem[];
  tint: NotchWidgetTint;
  source: "local" | "file";
  file?: string;
}

export const WIDGET_KINDS: { id: NotchWidgetKind; label: string; hint: string }[] = [
  { id: "metric", label: "Metric", hint: "A number with a label, like deploys or open PRs." },
  { id: "status", label: "Status", hint: "A short state, like “CI green” or “On track”." },
  { id: "list", label: "List", hint: "Up to six short rows with an optional value." },
  { id: "text", label: "Note", hint: "A sentence or two, like a pinned reminder." },
];

export const WIDGET_TINTS: { id: NotchWidgetTint; label: string }[] = [
  { id: "neutral", label: "Ink" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
  { id: "orange", label: "Orange" },
  { id: "red", label: "Red" },
];

export const WIDGET_ICONS = [
  "grid",
  "chart",
  "calendar",
  "clock",
  "bolt",
  "cpu",
  "server",
  "terminal",
  "bot",
  "star",
  "music",
  "file",
  "folder",
  "home",
  "tray",
  "camera",
];

const KINDS = new Set<NotchWidgetKind>(["metric", "list", "text", "status"]);
const TINTS = new Set<NotchWidgetTint>(["neutral", "green", "orange", "red", "blue"]);

export const DEMO_WIDGETS: NotchWidget[] = [
  {
    id: "demo-deploys",
    title: "Deploys today",
    kind: "metric",
    icon: "bolt",
    value: "3",
    unit: "shipped",
    detail: "Last one 12m ago",
    body: "",
    items: [],
    tint: "green",
    source: "local",
  },
  {
    id: "demo-disk",
    title: "Disk free",
    kind: "metric",
    icon: "server",
    value: "280",
    unit: "GB",
    detail: "57% available",
    body: "",
    items: [],
    tint: "blue",
    source: "local",
  },
  {
    id: "demo-prs",
    title: "Waiting on you",
    kind: "list",
    icon: "branch",
    value: "",
    unit: "",
    detail: "",
    body: "",
    items: [
      { label: "notch / motion pass", value: "Review" },
      { label: "widgets / schema", value: "1 comment" },
    ],
    tint: "neutral",
    source: "local",
  },
];

/** One click in the notch turns any of these into an editable widget. */
export const WIDGET_TEMPLATES: Omit<NotchWidget, "source">[] = [
  {
    id: "deploys-today",
    title: "Deploys today",
    kind: "metric",
    icon: "bolt",
    value: "3",
    unit: "shipped",
    detail: "Last one 12m ago",
    body: "",
    items: [],
    tint: "neutral",
  },
  {
    id: "ci-status",
    title: "CI status",
    kind: "status",
    icon: "check",
    value: "Passing",
    unit: "",
    detail: "main · 4m ago",
    body: "",
    items: [],
    tint: "neutral",
  },
  {
    id: "open-prs",
    title: "Open PRs",
    kind: "metric",
    icon: "branch",
    value: "4",
    unit: "waiting",
    detail: "2 need review",
    body: "",
    items: [],
    tint: "blue",
  },
  {
    id: "disk-free",
    title: "Disk free",
    kind: "metric",
    icon: "server",
    value: "280",
    unit: "GB",
    detail: "57% available",
    body: "",
    items: [],
    tint: "blue",
  },
  {
    id: "focus-timer",
    title: "Focus",
    kind: "status",
    icon: "clock",
    value: "25:00",
    unit: "",
    detail: "Pomodoro running",
    body: "",
    items: [],
    tint: "orange",
  },
  {
    id: "build-time",
    title: "Build time",
    kind: "metric",
    icon: "terminal",
    value: "42",
    unit: "s",
    detail: "p95 this week",
    body: "",
    items: [],
    tint: "neutral",
  },
  {
    id: "pinned-note",
    title: "Pinned note",
    kind: "text",
    icon: "doc",
    value: "",
    unit: "",
    detail: "",
    body: "Ship the notch motion pass before Friday.",
    items: [],
    tint: "neutral",
  },
  {
    id: "on-call",
    title: "On call",
    kind: "list",
    icon: "calendar",
    value: "",
    unit: "",
    detail: "",
    body: "",
    items: [
      { label: "Today", value: "You" },
      { label: "Tomorrow", value: "Mira" },
    ],
    tint: "neutral",
  },
  {
    id: "battery",
    title: "Battery",
    kind: "metric",
    icon: "battery",
    value: "86",
    unit: "%",
    detail: "3h 40m left",
    body: "",
    items: [],
    tint: "neutral",
  },
  {
    id: "tokens-today",
    title: "Tokens",
    kind: "metric",
    icon: "cpu",
    value: "18.4k",
    unit: "today",
    detail: "Across 6 threads",
    body: "",
    items: [],
    tint: "orange",
  },
  {
    id: "weather",
    title: "Weather",
    kind: "metric",
    icon: "sun",
    value: "18°",
    unit: "",
    detail: "Clear · Berlin",
    body: "",
    items: [],
    tint: "blue",
  },
  {
    id: "uptime",
    title: "Uptime",
    kind: "status",
    icon: "shield",
    value: "99.98",
    unit: "%",
    detail: "Last 30 days",
    body: "",
    items: [],
    tint: "neutral",
  },
];

export const EMPTY_WIDGET: Omit<NotchWidget, "source"> = {
  id: "",
  title: "New widget",
  kind: "metric",
  icon: "grid",
  value: "1",
  unit: "",
  detail: "",
  body: "",
  items: [],
  tint: "neutral",
};

function text(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function widgetSlug(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (slug) return slug;
  try {
    return `widget-${crypto.randomUUID().slice(0, 8)}`;
  } catch {
    return `widget-${Date.now().toString(36)}`;
  }
}

export function parseWidget(
  raw: unknown,
  fallbackId: string,
  source: NotchWidget["source"] = "local",
  file?: string,
): NotchWidget | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const title = text(item.title, 48);
  if (!title) return null;
  const kind = KINDS.has(item.kind as NotchWidgetKind)
    ? (item.kind as NotchWidgetKind)
    : "metric";
  const tint = TINTS.has(item.tint as NotchWidgetTint)
    ? (item.tint as NotchWidgetTint)
    : "neutral";
  const items: NotchWidgetItem[] = (Array.isArray(item.items) ? item.items : [])
    .slice(0, 6)
    .flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const row = entry as Record<string, unknown>;
      const label = text(row.label, 42);
      if (!label) return [];
      return [
        {
          label,
          value: text(row.value, 18),
          detail: text(row.detail, 40),
        },
      ];
    });
  return {
    id: widgetSlug(text(item.id, 48) || fallbackId),
    title,
    kind,
    icon: text(item.icon, 24) || "grid",
    value: text(item.value, 24) || (typeof item.value === "number" ? String(item.value) : ""),
    unit: text(item.unit, 12),
    detail: text(item.detail, 80),
    body: text(item.body, 280),
    items,
    tint,
    source,
    file,
  };
}

export function widgetJson(widget: NotchWidget): string {
  return JSON.stringify(
    {
      id: widget.id,
      title: widget.title,
      kind: widget.kind,
      icon: widget.icon,
      value: widget.value,
      unit: widget.unit,
      detail: widget.detail,
      body: widget.body,
      items: widget.items,
      tint: widget.tint,
    },
    null,
    2,
  );
}

export function readLocalWidgets(): NotchWidget[] {
  try {
    const raw = localStorage.getItem(NOTCH_WIDGETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry, index) => parseWidget(entry, `local-${index}`, "local"))
      .filter((entry): entry is NotchWidget => Boolean(entry));
  } catch {
    return [];
  }
}

export function writeLocalWidgets(widgets: NotchWidget[]): void {
  try {
    localStorage.setItem(
      NOTCH_WIDGETS_KEY,
      JSON.stringify(widgets.map((widget) => ({ ...widget, source: "local", file: undefined }))),
    );
  } catch {
    /* A full store never breaks the notch. */
  }
}

function parseFileWidget(file: NotchWidgetFile): NotchWidget | null {
  try {
    const parsed = JSON.parse(file.content) as unknown;
    const fallback = file.name.replace(/\.json$/i, "");
    const widget = parseWidget(parsed, fallback, "file", file.name);
    if (widget) widget.id = widgetSlug(widget.id || fallback);
    return widget;
  } catch {
    return null;
  }
}

/**
 * The main window writes local widgets; native file widgets come from
 * `~/.lantas/notch/widgets`. A file with the same id wins, so a person can
 * hand-edit a widget and see it replace the copy kept in the browser store.
 */
export async function loadAllWidgets(native: boolean): Promise<{
  widgets: NotchWidget[];
  fileCount: number;
  error: string | null;
}> {
  const local = readLocalWidgets();
  if (!native) return { widgets: local, fileCount: 0, error: null };
  try {
    const files = await notchWidgetsLoad();
    const fromFiles = files
      .map(parseFileWidget)
      .filter((entry): entry is NotchWidget => Boolean(entry));
    const fileIds = new Set(fromFiles.map((widget) => widget.id));
    return {
      widgets: [...fromFiles, ...local.filter((widget) => !fileIds.has(widget.id))],
      fileCount: fromFiles.length,
      error: null,
    };
  } catch (error) {
    return {
      widgets: local,
      fileCount: 0,
      error: error instanceof Error ? error.message : "Could not read the widgets folder.",
    };
  }
}

export async function persistWidget(
  widget: NotchWidget,
  native: boolean,
): Promise<{ widget: NotchWidget; error: string | null }> {
  const clean = parseWidget(widget, widget.id || widget.title, widget.source, widget.file);
  if (!clean) return { widget, error: "Give the widget a title." };

  const local = readLocalWidgets().filter((entry) => entry.id !== clean.id);
  writeLocalWidgets([...local, { ...clean, source: "local", file: undefined }]);

  if (!native) return { widget: { ...clean, source: "local" }, error: null };
  try {
    const saved = await notchWidgetsSave(clean.id, widgetJson(clean));
    if (!saved) {
      return {
        widget: { ...clean, source: "local" },
        error: "Saved in the browser store, but the widgets folder could not be written.",
      };
    }
    return {
      widget: { ...clean, source: "file", file: saved },
      error: null,
    };
  } catch (error) {
    return {
      widget: { ...clean, source: "local" },
      error:
        error instanceof Error
          ? error.message
          : "Could not write to ~/.lantas/notch/widgets.",
    };
  }
}

export async function removeWidget(widget: NotchWidget, native: boolean): Promise<string | null> {
  writeLocalWidgets(readLocalWidgets().filter((entry) => entry.id !== widget.id));
  if (!native || widget.source !== "file") return null;
  try {
    await notchWidgetsDelete(widget.file ?? `${widget.id}.json`);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Could not delete that widget file.";
  }
}

export function formatWidgetsFolder(path = "~/.lantas/notch/widgets"): string {
  return path;
}
