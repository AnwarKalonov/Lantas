/**
 * OpenMaus-style disposable sandboxes for the assistant.
 *
 * A sandbox is an isolated copy of chosen workspace files under
 * ~/.lantas/sandboxes/<id>. The agent can read, write and run commands there
 * without touching the real project, then apply chosen files back or destroy
 * the whole copy. Every result is real: no simulated file systems.
 */

export interface SandboxEntry {
  id: string;
  root: string;
  source: string;
  createdAt: number;
  files: string[];
}

export interface SandboxOutcome {
  ok: boolean;
  summary: string;
  content: string;
}

function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<T>(name, args);
}

async function sandboxBase(): Promise<string> {
  const { homeDir } = await import("@tauri-apps/api/path");
  const home = (await homeDir()).replace(/\/+$/, "");
  return `${home}/.lantas/sandboxes`;
}

function safeId(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
}

/** Rejects absolute paths, parent hops and anything outside the sandbox. */
function safeRelative(raw: string): string {
  const rel = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!rel || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split("/").some((part) => part === ".." || part === "")) {
    throw new Error(`Use a path inside the sandbox without ".." (got "${raw}").`);
  }
  return rel;
}

async function loadIndex(): Promise<SandboxEntry[]> {
  try {
    const raw = await call<string>("file_read", { path: `${await sandboxBase()}/index.json`, limit: 500_000 });
    const parsed = JSON.parse(raw) as { text?: string };
    const list = JSON.parse(parsed.text ?? "[]");
    return Array.isArray(list) ? (list as SandboxEntry[]) : [];
  } catch {
    return [];
  }
}

async function saveIndex(entries: SandboxEntry[]): Promise<void> {
  const base = await sandboxBase();
  await call<string>("file_mkdir", { path: base });
  await call<string>("file_write", {
    path: `${base}/index.json`,
    text: JSON.stringify(entries, null, 2),
    append: null,
  });
}

async function findEntry(rawId: string): Promise<SandboxEntry> {
  const id = safeId(rawId);
  if (!id) throw new Error("Pass a sandbox id from list or from create.");
  const entries = await loadIndex();
  const entry = entries.find((item) => item.id === id);
  if (!entry) throw new Error(`No sandbox "${rawId}". Call sandbox with action list to see the open sandboxes.`);
  return entry;
}

async function readText(path: string): Promise<string> {
  const raw = await call<string>("file_read", { path, limit: 400_000 });
  const parsed = JSON.parse(raw) as { text?: string };
  return parsed.text ?? "";
}

async function writeText(path: string, text: string): Promise<void> {
  const parent = path.split("/").slice(0, -1).join("/");
  if (parent) await call<string>("file_mkdir", { path: parent });
  await call<string>("file_write", { path, text, append: null });
}

async function runIn(root: string, command: string, timeoutMs = 60_000): Promise<string> {
  return await call<string>("shell_run", { command, cwd: root, timeoutMs });
}

/**
 * Runs one sandbox action.
 *
 * contextFiles are the workspace-relative files with text the caller can copy.
 * readWorkspace reads a workspace-relative file; saveWorkspace writes one.
 */
export async function runSandboxAction(
  args: Record<string, unknown>,
  context: {
    root: string;
    files: Array<{ path: string; dir?: boolean; text?: string }>;
    readWorkspace?: (path: string) => Promise<string | null>;
    saveWorkspace: (path: string, text: string) => Promise<boolean>;
  },
): Promise<SandboxOutcome> {
  const action = String(args.action ?? "list").trim().toLowerCase();
  const resource = `sandbox ${action}`;
  try {
    if (!inTauri()) {
      return { ok: false, summary: "Sandbox needs the desktop app", content: "Sandboxes use the Lantas desktop file system." };
    }
    if (action === "list" || action === "ls") {
      const entries = await loadIndex();
      return {
        ok: true,
        summary: `Sandbox · ${entries.length} copies`,
        content: entries.length
          ? entries
              .map(
                (entry) =>
                  `${entry.id} — ${entry.files.length} file${entry.files.length === 1 ? "" : "s"} — from ${entry.source} — ${new Date(entry.createdAt).toLocaleString()}`,
              )
              .join("\n")
          : "No sandboxes yet. Call sandbox with action create to make one.",
      };
    }
    if (action === "create" || action === "new") {
      const base = await sandboxBase();
      const id = `sb-${Date.now().toString(36)}`;
      const root = `${base}/${id}`;
      const requested = Array.isArray(args.files)
        ? args.files.map((item) => safeRelative(String(item)))
        : null;
      const copyable = context.files.filter((file) => !file.dir && typeof file.text === "string");
      const chosen = requested
        ? copyable.filter((file) => requested.includes(file.path))
        : copyable.slice(0, 240);
      if (!chosen.length) {
        return {
          ok: false,
          summary: "Nothing to copy",
          content: requested
            ? `None of the requested files exist as text files in the workspace: ${requested.join(", ")}. Use list or glob to find real paths first.`
            : "The workspace has no text files to copy. Open a project folder or pass absolute file paths with action write after creating an empty sandbox.",
        };
      }
      await call<string>("file_mkdir", { path: root });
      const copied: string[] = [];
      let bytes = 0;
      for (const file of chosen) {
        const text = file.text ?? "";
        if (bytes + text.length > 3_000_000) break;
        await writeText(`${root}/${safeRelative(file.path)}`, text);
        copied.push(file.path);
        bytes += text.length;
      }
      const entry: SandboxEntry = {
        id,
        root,
        source: context.root || "workspace",
        createdAt: Date.now(),
        files: copied,
      };
      await saveIndex([...(await loadIndex()), entry]);
      return {
        ok: true,
        summary: `Sandbox ${id} · ${copied.length} files`,
        content: `Created isolated sandbox ${id} at ${root} with ${copied.length} files (${Math.round(bytes / 1024)} KB): ${copied.slice(0, 20).join(", ")}${copied.length > 20 ? `, … ${copied.length - 20} more` : ""}. Read, edit and run commands here with {\"action\":\"run\",\"id\":\"${id}\",\"command\":\"…\"}. The real project is untouched. Apply results later with {\"action\":\"apply\",\"id\":\"${id}\",\"path\":\"…\"}.`,
      };
    }
    const id = String(args.id ?? args.sandbox ?? "").trim();
    const entry = await findEntry(id);
    if (action === "files" || action === "tree") {
      const listing = await runIn(entry.root, "find . -maxdepth 4 -not -path '*/.git/*' | sed 's|^./||' | sort | head -300", 15_000);
      return { ok: true, summary: `Sandbox ${entry.id} · files`, content: listing || "(empty sandbox)" };
    }
    if (action === "read" || action === "cat") {
      const rel = safeRelative(String(args.path ?? args.file ?? ""));
      const parsed = JSON.parse(await call<string>("file_read", { path: `${entry.root}/${rel}`, limit: 400_000 })) as {
        text?: string;
        truncated?: boolean;
      };
      return {
        ok: true,
        summary: `Sandbox ${entry.id} · read ${rel}`,
        content: `${rel}${parsed.truncated ? " (truncated)" : ""}:\n${parsed.text ?? ""}`,
      };
    }
    if (action === "write" || action === "edit") {
      const rel = safeRelative(String(args.path ?? args.file ?? ""));
      const text = typeof args.content === "string" ? args.content : typeof args.text === "string" ? args.text : null;
      if (text === null) return { ok: false, summary: "Content needed", content: 'Pass {"action":"write","id":"…","path":"src/a.ts","content":"…"}.' };
      await writeText(`${entry.root}/${rel}`, text);
      const entries = await loadIndex();
      const target = entries.find((item) => item.id === entry.id);
      if (target && !target.files.includes(rel)) {
        target.files.push(rel);
        await saveIndex(entries);
      }
      return {
        ok: true,
        summary: `Sandbox ${entry.id} · wrote ${rel}`,
        content: `Wrote ${rel} (${text.length} chars) inside sandbox ${entry.id}. The real project is unchanged until you apply it.`,
      };
    }
    if (action === "run" || action === "exec" || action === "shell") {
      const command = String(args.command ?? args.cmd ?? "").trim();
      if (!command) return { ok: false, summary: "Command needed", content: 'Pass {"action":"run","id":"…","command":"npm test"}.' };
      const timeout = Math.min(120_000, Math.max(2_000, Number(args.timeoutMs ?? args.timeout ?? 60_000) || 60_000));
      const output = await runIn(entry.root, command, timeout);
      return {
        ok: true,
        summary: `Sandbox ${entry.id} · ran command`,
        content: `$ ${command}\n(ran in ${entry.root})\n${output.slice(-12_000) || "(no output)"}`,
      };
    }
    if (action === "apply" || action === "export") {
      const wanted = Array.isArray(args.files)
        ? args.files.map((item) => safeRelative(String(item)))
        : String(args.path ?? args.file ?? "").trim()
          ? [safeRelative(String(args.path ?? args.file ?? ""))]
          : entry.files;
      if (!wanted.length) return { ok: false, summary: "No files to apply", content: "Name a path from the sandbox, e.g. {\"action\":\"apply\",\"id\":\"…\",\"path\":\"src/a.ts\"}." };
      const applied: string[] = [];
      const failed: string[] = [];
      for (const rel of wanted) {
        try {
          const text = await readText(`${entry.root}/${rel}`);
          const saved = await context.saveWorkspace(rel, text);
          if (saved) applied.push(rel);
          else failed.push(`${rel} (workspace is read-only or the path was rejected)`);
        } catch (error) {
          failed.push(`${rel} (${error instanceof Error ? error.message : String(error)})`);
        }
      }
      return {
        ok: applied.length > 0 && failed.length === 0,
        summary: `Sandbox ${entry.id} · applied ${applied.length}/${wanted.length}`,
        content: [
          applied.length ? `Copied back into the real project: ${applied.join(", ")}.` : "No file was copied back.",
          failed.length ? `Not applied: ${failed.join("; ")}.` : "",
          "The sandbox copy still exists. Destroy it when the work is done if it is no longer needed.",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }
    if (action === "destroy" || action === "delete" || action === "remove") {
      const base = await sandboxBase();
      if (!entry.root.startsWith(`${base}/`) || safeId(entry.id) !== entry.id) {
        return { ok: false, summary: "Refused to destroy", content: "The sandbox index entry did not point inside the sandbox folder." };
      }
      await runIn(entry.root, "rm -rf .", 20_000).catch(() => {});
      await runIn(base, `rmdir "${entry.id}" 2>/dev/null || true`, 10_000).catch(() => {});
      await saveIndex((await loadIndex()).filter((item) => item.id !== entry.id));
      return {
        ok: true,
        summary: `Sandbox ${entry.id} destroyed`,
        content: `Removed sandbox ${entry.id} and its ${entry.files.length} files. The real project was not changed.`,
      };
    }
    return {
      ok: false,
      summary: `Unknown sandbox action: ${action}`,
      content: "Actions are create, list, files, read, write, run, apply and destroy.",
    };
  } catch (error) {
    return {
      ok: false,
      summary: `Sandbox ${action} failed`,
      content: error instanceof Error ? error.message : String(error),
    };
  }
}
