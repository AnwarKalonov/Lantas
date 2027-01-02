import { Directory, File, Paths } from "expo-file-system";
import { errorText } from "./util";

/**
 * File access for the phone. Every project is a folder in the app's document
 * folder, so the assistant can read, search and edit project files without any
 * scary full-disk permission. Files picked in the chat are copied in the same
 * way. Photos and videos are listed through the media library after the user
 * gives the Photos permission.
 */

export interface PhoneFile {
  name: string;
  path: string;
  kind: "file" | "dir";
  size?: number;
}

const MAX_READ = 60_000;
const TEXT_EXT = /\.(txt|md|markdown|json|js|jsx|ts|tsx|css|scss|html|htm|xml|yml|yaml|toml|ini|cfg|conf|csv|log|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|sh|bash|sql|env|gitignore|lantas|svg)$/i;

export function projectsRoot(): Directory {
  const root = new Directory(Paths.document, "projects");
  if (!root.exists) root.create({ intermediates: true });
  return root;
}

export function projectDir(projectId: string): Directory {
  const dir = new Directory(projectsRoot(), projectId);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Rejects paths that try to leave the project folder. */
export function safeRelPath(raw: string): string {
  const parts = String(raw ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== ".");
  if (parts.some((part) => part === ".." || part.includes("\0"))) {
    throw new Error("That path leaves the project folder. Use a relative path like notes/todo.md.");
  }
  return parts.join("/");
}

export function listDir(projectId: string, rel = ""): PhoneFile[] {
  const safe = safeRelPath(rel);
  const base = projectDir(projectId);
  const dir = safe ? new Directory(base, ...safe.split("/")) : base;
  if (!dir.exists) throw new Error(`No folder named "${safe}" in this project.`);
  const rows: PhoneFile[] = [];
  for (const entry of dir.list()) {
    const name = entry.name;
    const entryPath = safe ? `${safe}/${name}` : name;
    const isDir = typeof (entry as unknown as { list?: unknown }).list === "function";
    let size: number | undefined;
    if (!isDir) {
      try {
        size = (entry as File).size;
      } catch {
        size = undefined;
      }
    }
    rows.push({ name, path: entryPath, kind: isDir ? "dir" : "file", size });
  }
  return rows.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
}

export async function readProjectFile(projectId: string, rel: string): Promise<string> {
  const safe = safeRelPath(rel);
  if (!safe) throw new Error("Give a file path, like README.md.");
  const file = new File(projectDir(projectId), ...safe.split("/"));
  if (!file.exists) throw new Error(`"${safe}" does not exist in this project.`);
  const size = file.size ?? 0;
  const binary = /\.[a-z0-9]+$/i.test(safe) && !TEXT_EXT.test(safe);
  if (binary && !/\.(png|jpe?g|gif|webp)$/i.test(safe)) {
    throw new Error(`"${safe}" looks like a binary file. I can read text files.`);
  }
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`"${safe}" is a binary file, not text.`);
  if (text.length > MAX_READ) {
    return `${text.slice(0, MAX_READ)}\n\n(file was cut after ${MAX_READ} characters; the whole file is ${text.length})`;
  }
  return text;
}

export async function writeProjectFile(
  projectId: string,
  rel: string,
  content: string,
): Promise<{ path: string; bytes: number }> {
  const safe = safeRelPath(rel);
  if (!safe) throw new Error("Give a file path, like notes/plan.md.");
  const parts = safe.split("/");
  const name = parts.pop()!;
  const base = projectDir(projectId);
  let parent: Directory = base;
  for (const part of parts) {
    parent = new Directory(parent, part);
    if (!parent.exists) parent.create({ intermediates: true });
  }
  const file = new File(parent, name);
  if (file.exists) file.delete();
  file.create({ overwrite: true });
  await file.write(content);
  return { path: safe, bytes: content.length };
}

export function deleteProjectPath(projectId: string, rel: string): string {
  const safe = safeRelPath(rel);
  if (!safe) throw new Error("Give the path to delete.");
  const parts = safe.split("/");
  const base = projectDir(projectId);
  const target =
    parts.length === 1 ? new File(base, parts[0]) : new File(new Directory(base, ...parts.slice(0, -1)), parts[parts.length - 1]);
  if (target.exists) {
    target.delete();
    return `Deleted ${safe}.`;
  }
  const dir = new Directory(base, ...parts);
  if (dir.exists) {
    dir.delete();
    return `Deleted folder ${safe}.`;
  }
  throw new Error(`"${safe}" does not exist in this project.`);
}

/** Finds text in the project's text files. Returns `path:line: text` rows. */
export async function searchProjectFiles(projectId: string, query: string, maxHits = 30): Promise<string[]> {
  const needle = String(query ?? "").toLowerCase();
  if (!needle) throw new Error("Give the words to search for.");
  const hits: string[] = [];
  let scanned = 0;
  const walk = async (rel: string, depth: number) => {
    if (depth > 5 || scanned > 300 || hits.length >= maxHits) return;
    for (const entry of listDir(projectId, rel)) {
      if (hits.length >= maxHits || scanned > 300) break;
      if (entry.kind === "dir") {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        await walk(entry.path, depth + 1);
        continue;
      }
      if (!TEXT_EXT.test(entry.name) || (entry.size ?? 0) > 300_000) continue;
      scanned += 1;
      try {
        const text = await readProjectFile(projectId, entry.path);
        const lines = text.split("\n");
        for (let index = 0; index < lines.length && hits.length < maxHits; index += 1) {
          if (lines[index].toLowerCase().includes(needle)) {
            hits.push(`${entry.path}:${index + 1}: ${lines[index].trim().slice(0, 160)}`);
          }
        }
      } catch {
        /* skip binary or unreadable files */
      }
    }
  };
  await walk("", 0);
  return hits;
}

export function formatFileList(projectId: string, rel: string, rows: PhoneFile[]): string {
  const where = rel ? `/${rel}` : "/";
  if (!rows.length) return `Project folder ${where} is empty. Use write to create a file.`;
  const lines = rows.map((row) => `${row.kind === "dir" ? "[dir] " : "      "}${row.path}${row.size !== undefined ? ` (${row.size} bytes)` : ""}`);
  return `Files in ${where} (${rows.length}):\n${lines.join("\n")}`;
}

export async function projectFileCount(projectId: string): Promise<number> {
  try {
    let count = 0;
    const walk = (rel: string, depth: number) => {
      if (depth > 4 || count > 500) return;
      for (const row of listDir(projectId, rel)) {
        if (row.kind === "dir") walk(row.path, depth + 1);
        else count += 1;
      }
    };
    walk("", 0);
    return count;
  } catch {
    return 0;
  }
}

/* ------------------------------------------------ shared phone storage */

const SHARED_ROOT = "/storage/emulated/0";

/**
 * Phone storage paths: /sdcard/..., /storage/emulated/0/... and sdcard/...
 * all name the same real files (Downloads, Documents, DCIM and so on). Returns
 * the absolute path, or null when the path is a normal project path.
 */
export function sharedPath(raw: string): string | null {
  const p = String(raw ?? "").trim().replace(/\\/g, "/");
  const lower = p.toLowerCase();
  let rest: string | null = null;
  if (lower === "/sdcard" || lower === "/storage/emulated/0" || lower === "storage/emulated/0" || lower === "sdcard") {
    rest = "";
  } else if (lower.startsWith("/sdcard/")) {
    rest = p.slice("/sdcard/".length);
  } else if (lower.startsWith("/storage/emulated/0/")) {
    rest = p.slice("/storage/emulated/0/".length);
  } else if (lower.startsWith("storage/emulated/0/")) {
    rest = p.slice("storage/emulated/0/".length);
  } else if (lower.startsWith("sdcard/")) {
    rest = p.slice("sdcard/".length);
  }
  if (rest === null) return null;
  const parts = rest
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== ".");
  if (parts.some((part) => part === ".." || part.includes("\0"))) {
    throw new Error("That path leaves the phone storage.");
  }
  return parts.length ? `${SHARED_ROOT}/${parts.join("/")}` : SHARED_ROOT;
}

/** The short name shown to the user and the assistant: /sdcard/Download/a.txt. */
export function displaySharedPath(abs: string): string {
  return abs === SHARED_ROOT ? "/sdcard" : abs.startsWith(`${SHARED_ROOT}/`) ? `/sdcard${abs.slice(SHARED_ROOT.length)}` : abs;
}

function sharedUri(abs: string): string {
  return `file://${abs}`;
}

function sortRows(rows: PhoneFile[]): PhoneFile[] {
  return rows.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
}

export function listSharedDir(raw: string): PhoneFile[] {
  const abs = sharedPath(raw);
  if (!abs) throw new Error("Give a phone storage path, like /sdcard/Download.");
  const dir = new Directory(sharedUri(abs));
  if (!dir.exists) throw new Error(`No folder at ${displaySharedPath(abs)}.`);
  const rows: PhoneFile[] = [];
  const base = displaySharedPath(abs);
  for (const entry of dir.list()) {
    const name = entry.name;
    const isDir = typeof (entry as unknown as { list?: unknown }).list === "function";
    let size: number | undefined;
    if (!isDir) {
      try {
        size = (entry as File).size;
      } catch {
        size = undefined;
      }
    }
    rows.push({ name, path: `${base}/${name}`, kind: isDir ? "dir" : "file", size });
  }
  return sortRows(rows);
}

export async function readSharedFile(raw: string): Promise<string> {
  const abs = sharedPath(raw);
  if (!abs) throw new Error("Give a phone storage path, like /sdcard/Download/notes.txt.");
  if (abs === SHARED_ROOT) throw new Error("That is a folder. Give a file path, like /sdcard/Download/notes.txt.");
  const file = new File(sharedUri(abs));
  if (!file.exists) throw new Error(`"${displaySharedPath(abs)}" does not exist on the phone.`);
  const name = abs.split("/").pop() ?? "";
  const binary = /\.[a-z0-9]+$/i.test(name) && !TEXT_EXT.test(name);
  if (binary && !/\.(png|jpe?g|gif|webp)$/i.test(name)) {
    throw new Error(`"${displaySharedPath(abs)}" looks like a binary file. I can read text files.`);
  }
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`"${displaySharedPath(abs)}" is a binary file, not text.`);
  if (text.length > MAX_READ) {
    return `${text.slice(0, MAX_READ)}\n\n(file was cut after ${MAX_READ} characters; the whole file is ${text.length})`;
  }
  return text;
}

export async function writeSharedFile(raw: string, content: string): Promise<{ path: string; bytes: number }> {
  const abs = sharedPath(raw);
  if (!abs) throw new Error("Give a phone storage path, like /sdcard/Download/notes.txt.");
  if (abs === SHARED_ROOT) throw new Error("Give a file path, like /sdcard/Download/notes.txt.");
  const parts = abs.split("/");
  const name = parts.pop() ?? "";
  if (!name) throw new Error("Give a file name.");
  const parent = new Directory(sharedUri(parts.join("/")));
  if (!parent.exists) parent.create({ intermediates: true });
  const file = new File(sharedUri(abs));
  if (file.exists) file.delete();
  file.create({ overwrite: true });
  await file.write(content);
  return { path: displaySharedPath(abs), bytes: content.length };
}

export function deleteSharedPath(raw: string): string {
  const abs = sharedPath(raw);
  if (!abs) throw new Error("Give a phone storage path.");
  if (abs === SHARED_ROOT) throw new Error("Lantas will not delete the whole phone storage.");
  const file = new File(sharedUri(abs));
  if (file.exists) {
    file.delete();
    return `Deleted ${displaySharedPath(abs)}.`;
  }
  const dir = new Directory(sharedUri(abs));
  if (dir.exists) {
    dir.delete();
    return `Deleted folder ${displaySharedPath(abs)}.`;
  }
  throw new Error(`"${displaySharedPath(abs)}" does not exist on the phone.`);
}

export { errorText };
