/**
 * Codex-style `apply_patch` and the truncated-write guard.
 *
 * Two call shapes are accepted, so models trained on either format work:
 * - `{ input: "*** Begin Patch\n*** Update File: path\n@@\n-old\n+new\n*** End Patch" }`
 * - `{ operation: { type: "update_file", path, diff } }` (also `operations` or `edits` arrays)
 *
 * Update diffs use unified hunks: context lines start with a space, removed
 * lines with `-`, added lines with `+`. Hunk headers (`@@`, `@@ anchor`,
 * `@@ -1,3 +1,3 @@`) are optional. Context is matched in order, first exactly,
 * then ignoring trailing whitespace, then ignoring indentation, so a slightly
 * re-indented model copy still lands.
 */

export type PatchOp =
  | { type: "create_file"; path: string; diff: string }
  | { type: "update_file"; path: string; diff: string }
  | { type: "delete_file"; path: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

const PATCH_MARKER =
  /^\*\*\* (?:Begin Patch|End Patch|Add File:|Update File:|Delete File:|Move to:|End of File)(?:\s|$)/;

/** True only for real patch markers, not Markdown lines that start with `***`. */
function isPatchMarker(line: string): boolean {
  return PATCH_MARKER.test(line.trim());
}

function sanitizeUnifiedDiff(raw: string): string {
  const fencedDiff = raw.match(/```diff\r?\n([\s\S]*?)\r?\n```/i);
  if (fencedDiff) return fencedDiff[1]!;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\r?\n([\s\S]*?)\r?\n```$/);
  if (fenced) return fenced[1]!;
  return raw;
}

/* ------------------------------------------------------------ parse call */

const CREATE_KINDS = new Set(["create_file", "create", "add", "add_file", "write_file", "write"]);
const UPDATE_KINDS = new Set(["update_file", "update", "modify", "edit", "replace"]);
const DELETE_KINDS = new Set(["delete_file", "delete", "remove", "rm"]);

function parseOperation(raw: unknown): PatchOp {
  if (!raw || typeof raw !== "object") {
    throw new Error("Each apply_patch operation must be an object.");
  }
  const entry = raw as Record<string, unknown>;
  const kind = String(entry.type ?? entry.action ?? entry.op ?? "")
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, "_");
  const path = String(entry.path ?? entry.file ?? entry.filename ?? "").trim();
  if (!path) throw new Error("Each apply_patch operation needs a path.");
  const diff =
    typeof entry.diff === "string"
      ? entry.diff
      : typeof entry.patch === "string"
        ? entry.patch
        : typeof entry.content === "string"
          ? entry.content
          : "";
  if (CREATE_KINDS.has(kind)) {
    if (!diff.trim()) throw new Error(`create_file ${path} needs a diff or content.`);
    return { type: "create_file", path, diff };
  }
  if (UPDATE_KINDS.has(kind)) {
    if (!diff.trim()) throw new Error(`update_file ${path} needs a diff.`);
    return { type: "update_file", path, diff };
  }
  if (DELETE_KINDS.has(kind)) return { type: "delete_file", path };
  throw new Error(
    `Unknown apply_patch operation type "${kind || "(empty)"}". Use create_file, update_file or delete_file.`,
  );
}

function parseUnifiedDiff(text: string): PatchOp[] {
  const lines = normalizeNewlines(text).split("\n");
  const ops: PatchOp[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (!line.startsWith("--- ")) {
      index += 1;
      continue;
    }
    let rawPath = "";
    let bodyStart = index + 1;
    if (lines[bodyStart]?.startsWith("+++ ")) {
      rawPath = lines[bodyStart]!.slice(4).split("\t")[0]!.trim();
      bodyStart += 1;
    }
    if (!rawPath) {
      index += 1;
      continue;
    }
    const cleanPath = rawPath.replace(/^"(.*)"$/, "$1").replace(/^[ab]\//, "");
    const diffLines: string[] = [];
    let next = bodyStart;
    while (next < lines.length && !lines[next]!.startsWith("--- ")) {
      diffLines.push(lines[next]!);
      next += 1;
    }
    ops.push({ type: "update_file", path: cleanPath, diff: diffLines.join("\n") });
    index = next;
  }
  if (!ops.length) {
    throw new Error(
      "No file changes found in the diff. Use *** Begin Patch ... *** End Patch, or a unified diff with --- and +++ headers.",
    );
  }
  return ops;
}

function parsePatchInput(raw: string): PatchOp[] {
  const unfenced = raw
    .trim()
    .replace(/^```[a-zA-Z0-9_-]*\r?\n/, "")
    .replace(/\r?\n```$/, "");
  const lines = normalizeNewlines(unfenced).split("\n");
  const ops: PatchOp[] = [];
  let index = 0;
  let sawMarker = false;

  const collectBody = (): string[] => {
    const body: string[] = [];
    while (index < lines.length && !isPatchMarker(lines[index]!)) {
      body.push(lines[index]!);
      index += 1;
    }
    return body;
  };

  while (index < lines.length) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed === "*** Begin Patch" || trimmed === "*** End Patch") {
      index += 1;
      continue;
    }
    if (trimmed === "*** End of File") {
      index += 1;
      continue;
    }
    if (trimmed.startsWith("*** Add File:")) {
      sawMarker = true;
      const path = trimmed.slice("*** Add File:".length).trim();
      if (!path) throw new Error("Add File needs a path.");
      index += 1;
      const body = collectBody();
      const content = body
        .map((entry) => (entry.startsWith("+") ? entry.slice(1) : entry))
        .join("\n")
        .replace(/\n+$/, "");
      ops.push({ type: "create_file", path, diff: content });
      continue;
    }
    if (trimmed.startsWith("*** Update File:")) {
      sawMarker = true;
      const path = trimmed.slice("*** Update File:".length).trim();
      if (!path) throw new Error("Update File needs a path.");
      index += 1;
      const body = collectBody();
      ops.push({ type: "update_file", path, diff: body.join("\n") });
      continue;
    }
    if (trimmed.startsWith("*** Delete File:")) {
      sawMarker = true;
      const path = trimmed.slice("*** Delete File:".length).trim();
      if (!path) throw new Error("Delete File needs a path.");
      index += 1;
      ops.push({ type: "delete_file", path });
      continue;
    }
    if (trimmed.startsWith("*** Move to:")) {
      throw new Error("apply_patch does not support Move to. Use update_file, then delete_file.");
    }
    if (isPatchMarker(trimmed)) {
      throw new Error(`Invalid apply_patch line: ${trimmed}`);
    }
    if (
      !sawMarker &&
      (line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("@@") ||
        line.startsWith("+") ||
        line.startsWith("-") ||
        line.startsWith(" "))
    ) {
      return parseUnifiedDiff(unfenced);
    }
    throw new Error(`Invalid apply_patch line: ${line}`);
  }
  if (!ops.length) {
    throw new Error(
      "No files found in the patch. Use *** Begin Patch, *** Add File/Update File/Delete File: path, then *** End Patch.",
    );
  }
  return ops;
}

/** Read the ops from a tool call in any of the accepted shapes. */
export function parseApplyPatchArgs(args: Record<string, unknown>): { ops: PatchOp[]; error?: string } {
  try {
    const rawInput =
      typeof args.input === "string"
        ? args.input
        : typeof args.patch === "string"
          ? args.patch
          : typeof args.diff === "string" && typeof args.path === "string" && !args.type
            ? `*** Begin Patch\n*** Update File: ${String(args.path)}\n${args.diff}\n*** End Patch`
            : "";
    if (rawInput.trim()) {
      return { ops: parsePatchInput(rawInput) };
    }
    const rawOps: unknown[] = Array.isArray(args.operations)
      ? args.operations
      : Array.isArray(args.edits)
        ? args.edits
        : args.operation && typeof args.operation === "object"
          ? [args.operation]
          : typeof args.type === "string"
            ? [args]
            : [];
    if (!rawOps.length) {
      return {
        ops: [],
        error:
          'apply_patch needs {"input":"*** Begin Patch\\n*** Update File: path\\n@@\\n-old\\n+new\\n*** End Patch"} or {"operation":{"type":"update_file","path":"…","diff":"…"}}.',
      };
    }
    return { ops: rawOps.map(parseOperation) };
  } catch (error) {
    return { ops: [], error: messageOf(error) };
  }
}

/* --------------------------------------------------------- apply the diff */

function contentFromCreateDiff(rawDiff: string): string {
  const clean = normalizeNewlines(sanitizeUnifiedDiff(rawDiff));
  const lines = clean.split("\n");
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  const plusLines = nonEmpty.filter((line) => line.startsWith("+")).length;
  if (nonEmpty.length > 0 && plusLines === nonEmpty.length) {
    return lines.map((line) => (line.startsWith("+") ? line.slice(1) : line)).join("\n");
  }
  return lines
    .filter(
      (line) =>
        !line.startsWith("--- ") &&
        !line.startsWith("+++ ") &&
        !line.startsWith("@@") &&
        !isPatchMarker(line), 
    )
    .join("\n");
}

type Chunk = { origIndex: number; delLines: string[]; insLines: string[] };

type Section = { anchor: string; context: string[]; chunks: Array<{ contextIndex: number; del: string[]; ins: string[] }>; eof: boolean };

function parseSections(diff: string): Section[] {
  const lines = normalizeNewlines(sanitizeUnifiedDiff(diff)).split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const rawSections: Array<{ header: string; body: string[] }> = [];
  let current: { header: string; body: string[] } | null = null;
  for (const line of lines) {
    if (line.startsWith("@@")) {
      if (current) rawSections.push(current);
      current = { header: line, body: [] };
    } else {
      if (!current) current = { header: "", body: [] };
      current.body.push(line);
    }
  }
  if (current) rawSections.push(current);

  const sections: Section[] = [];
  for (const raw of rawSections) {
    let anchor = "";
    const header = raw.header.trim();
    const wrapped = /^@@.*@@/.test(header);
    if (header.startsWith("@@ ") && !wrapped) {
      anchor = header.slice(3).trim();
    }
    let eof = false;
    const context: string[] = [];
    const chunks: Array<{ contextIndex: number; del: string[]; ins: string[] }> = [];
    let del: string[] = [];
    let ins: string[] = [];
    const flush = () => {
      if (!del.length && !ins.length) return;
      chunks.push({ contextIndex: context.length - del.length, del, ins });
      del = [];
      ins = [];
    };
    for (const rawLine of raw.body) {
      // Context lines start with a space (` *** bold`), so only real markers
      // (compared after trim) end the section.
      if (isPatchMarker(rawLine)) {
        if (rawLine.trim() === "*** End of File") eof = true;
        break;
      }
      if (rawLine.startsWith("\\ No newline at end of file")) continue;
      const normalized = rawLine === "" ? " " : rawLine;
      const prefix = normalized[0];
      if (prefix !== " " && prefix !== "+" && prefix !== "-") {
        throw new Error(`Invalid diff line: ${rawLine}`);
      }
      const content = normalized.slice(1);
      if (prefix === " ") {
        flush();
        context.push(content);
      } else if (prefix === "-") {
        if (ins.length > 0) flush();
        del.push(content);
        context.push(content);
      } else {
        ins.push(content);
      }
    }
    flush();
    sections.push({ anchor, context, chunks, eof });
  }
  return sections;
}

function findContext(
  inputLines: string[],
  context: string[],
  cursor: number,
  eof: boolean,
): number {
  if (!context.length) return eof ? inputLines.length : cursor;
  const find = (from: number, map: (value: string) => string): number => {
    for (let start = Math.max(0, from); start + context.length <= inputLines.length; start += 1) {
      let same = true;
      for (let offset = 0; offset < context.length; offset += 1) {
        if (map(inputLines[start + offset]!) !== map(context[offset]!)) {
          same = false;
          break;
        }
      }
      if (same) return start;
    }
    return -1;
  };
  const mappers: Array<(value: string) => string> = [
    (value) => value,
    (value) => value.trimEnd(),
    (value) => value.trim(),
  ];
  if (eof) {
    const start = Math.max(0, inputLines.length - context.length);
    for (const map of mappers) {
      const hit = find(start, map);
      if (hit >= 0) return hit;
    }
  }
  for (const map of mappers) {
    const hit = find(cursor, map);
    if (hit >= 0) return hit;
  }
  return -1;
}

function applyDiffToSource(source: string, diff: string): string {
  const sections = parseSections(diff);
  if (!sections.length) throw new Error("The patch diff is empty.");
  const inputLines = source.split("\n");
  const chunks: Chunk[] = [];
  let cursor = 0;

  for (const section of sections) {
    if (!section.context.length && !section.chunks.length) continue;
    if (section.anchor) {
      const anchor = section.anchor;
      const exact = inputLines.findIndex((line, at) => at >= cursor && line === anchor);
      const loose =
        exact >= 0
          ? exact
          : inputLines.findIndex((line, at) => at >= cursor && line.trim() === anchor.trim());
      if (loose >= 0) cursor = loose + 1;
    }
    const matched = findContext(inputLines, section.context, cursor, section.eof);
    if (matched < 0) {
      throw new Error(
        `The patch context was not found in the file (near "${section.context.find((line) => line.trim()) ?? ""}"). Read the current file and copy the lines verbatim.`,
      );
    }
    for (const chunk of section.chunks) {
      chunks.push({
        origIndex: matched + chunk.contextIndex,
        delLines: chunk.del,
        insLines: chunk.ins,
      });
    }
    cursor = matched + section.context.length;
  }

  if (!chunks.length) throw new Error("The patch diff has no +/- changes.");
  chunks.sort((a, b) => a.origIndex - b.origIndex);
  const output: string[] = [];
  let at = 0;
  for (const chunk of chunks) {
    if (chunk.origIndex < at) throw new Error("Patch hunks overlap.");
    if (chunk.origIndex + chunk.delLines.length > inputLines.length) {
      throw new Error("A patch hunk falls outside the end of the file.");
    }
    output.push(...inputLines.slice(at, chunk.origIndex));
    output.push(...chunk.insLines);
    at = chunk.origIndex + chunk.delLines.length;
  }
  output.push(...inputLines.slice(at));
  return output.join("\n");
}

/** Apply a unified-diff update to file text. Throws a readable error on mismatch. */
export function applyUpdateDiff(source: string, rawDiff: string): string {
  const diff = normalizeNewlines(sanitizeUnifiedDiff(rawDiff));
  if (!diff.trim()) throw new Error("The patch diff is empty.");
  const crlf = /\r\n/.test(source) && !/(^|[^\r])\n/.test(source);
  const normalized = normalizeNewlines(source);
  const attempts = [normalized];
  attempts.push(normalized.endsWith("\n") ? normalized.slice(0, -1) : `${normalized}\n`);
  const intended = diff
    .split("\n")
    .some((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"));

  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const patched = applyDiffToSource(attempt, diff);
      if (intended && patched === attempt) throw new Error("The patch produced no content changes.");
      return crlf ? patched.replace(/\n/g, "\r\n") : patched;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** File text for a create_file diff or operation (strips leading + markers). */
export function createContentFromDiff(rawDiff: string): string {
  return contentFromCreateDiff(rawDiff);
}

/* --------------------------------------------------- truncated-write guard */

export const TRUNCATED_REWRITE_MIN_EXISTING_LINES = 30;
export const TRUNCATED_REWRITE_MAX_SIZE_RATIO = 0.6;

/** Net count of unclosed `(`, `[` and `{`, compared only against the old file. */
export function netOpenBrackets(text: string): number {
  let open = 0;
  for (const ch of text) {
    if (ch === "(" || ch === "[" || ch === "{") open += 1;
    else if (ch === ")" || ch === "]" || ch === "}") open -= 1;
  }
  return open;
}

export interface TruncatedRewrite {
  oldLines: number;
  newLines: number;
  openBrackets: number;
  lastLine: string;
}

/**
 * All three must hold before a write is refused: the old file has at least 30
 * lines, the new content is under 60% of its size, and the old file closes all
 * its brackets while the new one leaves some open. A shorter complete file is
 * never refused.
 */
export function detectTruncatedRewrite(
  oldContent: string,
  newContent: string,
): TruncatedRewrite | null {
  if (!oldContent) return null;
  const oldLines = oldContent.split("\n").length;
  if (oldLines < TRUNCATED_REWRITE_MIN_EXISTING_LINES) return null;
  if (newContent.length >= oldContent.length * TRUNCATED_REWRITE_MAX_SIZE_RATIO) return null;
  if (netOpenBrackets(oldContent) !== 0) return null;
  const openBrackets = netOpenBrackets(newContent);
  if (openBrackets <= 0) return null;
  const trimmed = newContent.trimEnd();
  const lastLineRaw = trimmed.slice(trimmed.lastIndexOf("\n") + 1).trim();
  const lastLine = lastLineRaw.length > 120 ? `…${lastLineRaw.slice(-120)}` : lastLineRaw;
  return {
    oldLines,
    newLines: newContent.split("\n").length,
    openBrackets,
    lastLine,
  };
}

/** Model-facing refusal text for a cut-off rewrite. */
export function truncatedRewriteMessage(
  path: string,
  rewrite: TruncatedRewrite,
  tool: "write" | "edit" | "apply_patch",
): string {
  const fix =
    tool === "write"
      ? "To change part of this file, use edit or apply_patch. If you really mean to replace the whole file, send its complete new content in one write call."
      : "Change part of this file with smaller edit or apply_patch hunks that keep the rest of the file. If you really mean to replace the whole file, send its complete new content in one write call.";
  return [
    `Refused to write \`${path}\`: the new content (${rewrite.newLines} lines) is far shorter than the current file (${rewrite.oldLines} lines) and ends with ${rewrite.openBrackets} unclosed bracket${rewrite.openBrackets === 1 ? "" : "s"} (last line: \`${rewrite.lastLine}\`), so it looks like a cut-off copy of the file.`,
    "Nothing was written; the file on disk is unchanged.",
    fix,
  ].join(" ");
}
