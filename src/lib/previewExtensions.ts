/**
 * Preview extensions: every file type Lantas can show in the Workbench.
 *
 * Each entry is a small "extension" that teaches the Workbench how to render
 * one family of files. Built-in extensions are on by default and can be turned
 * off or on in the Workbench's Preview extensions panel; the choice is saved
 * in localStorage. Adding a new previewer means adding one entry here with a
 * renderer the Workbench knows, then rendering that renderer in
 * `components/PreviewExtensions.tsx`.
 */

export type PreviewRenderer =
  | "image"
  | "svg"
  | "html"
  | "markdown"
  | "code"
  | "json"
  | "csv"
  | "audio"
  | "video"
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "zip"
  | "stl"
  | "glb"
  | "scad"
  | "gcode"
  | "ipynb"
  | "subtitles"
  | "ics"
  | "font";

export type PreviewCategory =
  | "image"
  | "document"
  | "data"
  | "media"
  | "code"
  | "model"
  | "archive"
  | "other";

export interface PreviewExtension {
  id: string;
  name: string;
  description: string;
  /** Lowercase extensions without the dot. */
  extensions: string[];
  category: PreviewCategory;
  builtIn: boolean;
  renderer: PreviewRenderer;
}

export interface PreviewExtensionState extends PreviewExtension {
  enabled: boolean;
}

export const PREVIEW_CATEGORY_LABELS: Record<PreviewCategory, string> = {
  image: "Images and graphics",
  document: "Documents",
  data: "Data and tables",
  media: "Audio and video",
  code: "Code and notebooks",
  model: "3D models and printing",
  archive: "Archives",
  other: "More",
};

const CODE_EXTENSIONS = [
  "txt", "text", "log", "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "pyw", "rb", "go",
  "rs", "java", "kt", "kts", "swift", "m", "mm", "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "php",
  "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql", "gql", "prisma", "vue", "svelte",
  "astro", "lua", "ex", "exs", "erl", "hs", "clj", "scala", "dart", "r", "jl", "pl", "xml", "yml",
  "yaml", "toml", "ini", "cfg", "conf", "env", "css", "scss", "sass", "less", "tex", "bib", "rst",
  "diff", "patch", "dockerfile", "gitignore", "makefile", "proto",
];

export const PREVIEW_EXTENSIONS: PreviewExtension[] = [
  {
    id: "image",
    name: "Image viewer",
    description: "Shows PNG, JPEG, GIF, WebP, AVIF, BMP and ICO pictures with zoom to fit.",
    extensions: ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"],
    category: "image",
    builtIn: true,
    renderer: "image",
  },
  {
    id: "svg",
    name: "SVG vector preview",
    description: "Renders scalable vector graphics live, with the source beside the picture.",
    extensions: ["svg"],
    category: "image",
    builtIn: true,
    renderer: "svg",
  },
  {
    id: "font",
    name: "Font specimen",
    description: "Loads a font file and shows sample text in the typeface.",
    extensions: ["ttf", "otf", "woff", "woff2"],
    category: "image",
    builtIn: true,
    renderer: "font",
  },
  {
    id: "html",
    name: "HTML live preview",
    description: "Shows web pages and web apps in a sandboxed frame, and updates as you edit.",
    extensions: ["html", "htm", "xhtml"],
    category: "document",
    builtIn: true,
    renderer: "html",
  },
  {
    id: "markdown",
    name: "Markdown reader",
    description: "Renders Markdown headings, lists, tables, code and math.",
    extensions: ["md", "mdx", "markdown", "mdown", "mkd"],
    category: "document",
    builtIn: true,
    renderer: "markdown",
  },
  {
    id: "pdf",
    name: "PDF reader",
    description: "Shows every page of a PDF with search, zoom, text selection and editing.",
    extensions: ["pdf"],
    category: "document",
    builtIn: true,
    renderer: "pdf",
  },
  {
    id: "docx",
    name: "Word document preview",
    description: "Reads .docx files and shows their headings, paragraphs and lists.",
    extensions: ["docx"],
    category: "document",
    builtIn: true,
    renderer: "docx",
  },
  {
    id: "pptx",
    name: "Slides preview",
    description: "Reads .pptx decks and shows each slide as a card with its title and bullets.",
    extensions: ["pptx"],
    category: "document",
    builtIn: true,
    renderer: "pptx",
  },
  {
    id: "json",
    name: "JSON viewer",
    description: "Formats JSON with indentation and reports when it is not valid JSON.",
    extensions: ["json", "jsonc", "geojson", "webmanifest", "jsonl", "ndjson"],
    category: "data",
    builtIn: true,
    renderer: "json",
  },
  {
    id: "csv",
    name: "CSV and TSV tables",
    description: "Shows comma- and tab-separated tables as a real grid.",
    extensions: ["csv", "tsv"],
    category: "data",
    builtIn: true,
    renderer: "csv",
  },
  {
    id: "xlsx",
    name: "Spreadsheet preview",
    description: "Reads .xlsx workbooks and shows each sheet as a table with tabs.",
    extensions: ["xlsx", "xlsm"],
    category: "data",
    builtIn: true,
    renderer: "xlsx",
  },
  {
    id: "audio",
    name: "Audio player",
    description: "Plays MP3, WAV, M4A, AAC, OGG, FLAC, OPUS and AIFF files in place.",
    extensions: ["mp3", "wav", "m4a", "aac", "ogg", "oga", "flac", "opus", "aiff", "aif"],
    category: "media",
    builtIn: true,
    renderer: "audio",
  },
  {
    id: "video",
    name: "Video player",
    description: "Plays MP4, WebM, MOV, M4V and OGV videos with standard controls.",
    extensions: ["mp4", "webm", "mov", "m4v", "ogv"],
    category: "media",
    builtIn: true,
    renderer: "video",
  },
  {
    id: "code",
    name: "Code and text viewer",
    description: "Shows source code, logs, configs and plain text with line numbers and editing.",
    extensions: CODE_EXTENSIONS,
    category: "code",
    builtIn: true,
    renderer: "code",
  },
  {
    id: "ipynb",
    name: "Jupyter notebook preview",
    description: "Renders notebook Markdown cells and code cells in order.",
    extensions: ["ipynb"],
    category: "code",
    builtIn: true,
    renderer: "ipynb",
  },
  {
    id: "stl",
    name: "STL 3D viewer",
    description: "Draws printable STL models in 3D with size and triangle details.",
    extensions: ["stl"],
    category: "model",
    builtIn: true,
    renderer: "stl",
  },
  {
    id: "glb",
    name: "GLB model card",
    description: "Shows GLB model details and offers the file for download or an STL copy.",
    extensions: ["glb"],
    category: "model",
    builtIn: true,
    renderer: "glb",
  },
  {
    id: "scad",
    name: "OpenSCAD editor",
    description: "Edits OpenSCAD source and renders it to a 3D STL model inside Lantas.",
    extensions: ["scad"],
    category: "model",
    builtIn: true,
    renderer: "scad",
  },
  {
    id: "gcode",
    name: "G-code viewer",
    description: "Opens printer G-code as editable text with a note about saving it to the printer.",
    extensions: ["gcode", "gco", "nc"],
    category: "model",
    builtIn: true,
    renderer: "gcode",
  },
  {
    id: "zip",
    name: "Archive browser",
    description: "Lists the files inside a .zip archive with their sizes.",
    extensions: ["zip"],
    category: "archive",
    builtIn: true,
    renderer: "zip",
  },
  {
    id: "subtitles",
    name: "Subtitle preview",
    description: "Shows SRT and VTT captions with their time ranges.",
    extensions: ["srt", "vtt"],
    category: "other",
    builtIn: true,
    renderer: "subtitles",
  },
  {
    id: "ics",
    name: "Calendar preview",
    description: "Reads an .ics calendar file and lists its events with dates and places.",
    extensions: ["ics"],
    category: "other",
    builtIn: true,
    renderer: "ics",
  },
];

const STORE_KEY = "lantas.previewExtensions.v1";
const listeners = new Set<() => void>();
let cached: Record<string, boolean> | null = null;

function readToggles(): Record<string, boolean> {
  if (cached) return cached;
  const next: Record<string, boolean> = {};
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const entry of PREVIEW_EXTENSIONS) {
      next[entry.id] = typeof parsed[entry.id] === "boolean" ? (parsed[entry.id] as boolean) : true;
    }
  } catch {
    for (const entry of PREVIEW_EXTENSIONS) next[entry.id] = true;
  }
  cached = next;
  return next;
}

function persist(toggles: Record<string, boolean>) {
  cached = toggles;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(toggles));
  } catch {
    /* storage can be full or disabled; toggles still work this session */
  }
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      /* a broken listener must not stop the others */
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("lantas:preview-extensions-changed"));
  }
}

/** Every preview extension with its current on/off state. */
export function listPreviewExtensions(): PreviewExtensionState[] {
  const toggles = readToggles();
  return PREVIEW_EXTENSIONS.map((entry) => ({ ...entry, enabled: toggles[entry.id] !== false }));
}

export function isPreviewExtensionEnabled(id: string): boolean {
  return readToggles()[id] !== false;
}

export function setPreviewExtensionEnabled(id: string, on: boolean): void {
  if (!PREVIEW_EXTENSIONS.some((entry) => entry.id === id)) return;
  const toggles = { ...readToggles(), [id]: on };
  persist(toggles);
}

export function resetPreviewExtensions(): void {
  const toggles: Record<string, boolean> = {};
  for (const entry of PREVIEW_EXTENSIONS) toggles[entry.id] = true;
  persist(toggles);
}

/** Subscribe to toggle changes; returns an unsubscribe function. */
export function subscribePreviewExtensions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Lowercase extension of a path or file name, without the dot. */
export function extensionOfPath(path: string): string {
  const name = path.replace(/\\/g, "/").split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

/** Any extension that handles this file, whether it is on or off. */
export function previewExtensionCandidate(path: string): PreviewExtensionState | null {
  const ext = extensionOfPath(path);
  if (!ext) return null;
  const hit = listPreviewExtensions().find((entry) => entry.extensions.includes(ext));
  return hit ?? null;
}

/** The enabled preview extension for this file, or null when none is on. */
export function extensionFor(path: string): PreviewExtensionState | null {
  const hit = previewExtensionCandidate(path);
  return hit && hit.enabled ? hit : null;
}

/** Every extension entry that lists this file extension (useful for hints). */
export function previewExtensionsForExtension(ext: string): PreviewExtensionState[] {
  const clean = ext.replace(/^\./, "").toLowerCase();
  return listPreviewExtensions().filter((entry) => entry.extensions.includes(clean));
}

/** Previewers that need the raw file bytes instead of its text. */
export function rendererNeedsBytes(renderer: PreviewRenderer): boolean {
  return [
    "image",
    "pdf",
    "docx",
    "xlsx",
    "pptx",
    "zip",
    "audio",
    "video",
    "font",
    "glb",
    "stl",
  ].includes(renderer);
}

/** Opens the Workbench Preview extensions panel from anywhere in the app. */
export function openPreviewExtensionsPanel(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("lantas:preview-extensions-open"));
}
