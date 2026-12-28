import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { EASE, timing, useStill } from "../lib/motion";
import type { Message, Part, Session, StagedChange } from "../lib/types";
import type { ToolCall } from "../lib/tools";
import { cx } from "../lib/util";
import { PATH_RE, looksLikePath, maskUrls, pathFrom } from "../lib/paths";
import { formatBytes, saveArtifact } from "../lib/artifacts";
import { openWorkbenchArtifact } from "../lib/workbenchBus";
import { DiffViewer } from "./DiffViewer";
import { Icon, type IconName } from "./Icons";
import { BrandMark } from "./BrandMark";
import { Mascot } from "./Mascot";
import { ShowcaseCard } from "./ShowcaseCard";
import { ApprovalCard } from "./ApprovalCard";
import { ComposioActionCard } from "./ComposioActionCard";
import { IntelligentAnswer, splitOpenUI } from "./IntelligentAnswer";
import { brandFromText, type BrandId } from "../lib/brands";

const TOOL_ICONS: Record<string, IconName> = {
  read: "file",
  list: "folder",
  grep: "search",
  edit: "wrench",
  apply_patch: "wrench",
  terminal: "terminal",
  plan: "compass",
  web: "compass",
  deliver: "download",
  cli: "terminal",
  git: "branch",
  github: "branch",
  subagent: "cpu",
  preview: "compass",
};

/** The past-tense voice the step list reads in. */
const STEP_VERBS: Record<string, string> = {
  "Read file": "Read",
  "List folder": "Listed",
  "Write file": "Wrote",
  "Edit file": "Edited",
  "Patch file": "Patched",
  "Find files": "Searched files",
  "Search code": "Searched code",
  "Find by meaning": "Searched by meaning",
  Terminal: "Ran",
  "Run git": "Ran git",
  Preview: "Opened",
  Browser: "Browsed",
  "Connected apps": "Used",
  "Deliver file": "Created",
  "CLI-Anything": "Drove",
  "Load skill": "Used skill",
  Screen: "Looked at",
  "Ask you": "Asked you",
  Settings: "Changed",
  Subagent: "Helper agent",
  GitHub: "GitHub",
};

// Paths come from lib/paths so URLs are never mistaken for files. A row saying
// "Opened …/calculator" used to grow a file chip that jumped to the editor.

/**
 * Execution is shown as one line, not twenty.
 *
 * A turn that browses, runs a command and thinks between steps used to print a
 * row for every one of them. The work is still here — one collapsed line says
 * what ran — but the reply starts with the reply.
 */
const STEP_NAMES: Record<string, string> = {
  browser: "browser",
  web: "web",
  terminal: "terminal",
  read: "read",
  list: "list",
  grep: "search",
  edit: "edit",
  apply_patch: "edit",
  write: "edit",
  plan: "plan",
  skill: "skill",
  deliver: "file",
  cli: "cli",
  artifact: "file",
  edit_file: "edit",
  read_file: "read",
  find: "search",
  subagent: "subagent",
  github: "github",
  mcp: "mcp",
};

function stepName(part: Part): string | null {
  if (part.kind === "tool") return STEP_NAMES[part.tool] ?? part.tool;
  if (part.kind === "shell") return "terminal";
  if (part.kind === "diff") return "edit";
  if (part.kind === "artifact") return "file";
  return null;
}

function isStep(part: Part): boolean {
  return stepName(part) !== null;
}

/** Thinking is a step too: it happened, and the timeline says how long. */
function isActivity(part: Part): boolean {
  if (part.kind === "artifact") return false;
  return isStep(part) || part.kind === "reasoning";
}

function runLabel(parts: Part[], running: boolean, durationMs?: number, failed = false): string {
  const steps = parts.filter(isStep).length;
  // The run's own steps measure it best; the turn duration is only a fallback
  // for older parts that were stored before steps carried their time.
  const measured = parts.reduce(
    (total, part) => total + ("durationMs" in part ? (part.durationMs ?? 0) : 0),
    0,
  );
  const ms = measured || durationMs || 0;
  const seconds = ms ? Math.max(1, Math.round(ms / 1000)) : 0;
  const stepText = steps ? `${steps} step${steps === 1 ? "" : "s"}` : "";
  if (running) return ["Working", stepText].filter(Boolean).join(", ");
  if (failed) return [seconds ? `Failed after ${seconds}s` : "Failed", stepText].filter(Boolean).join(", ");
  return [seconds ? `Worked for ${seconds}s` : "Worked", stepText].filter(Boolean).join(", ");
}

type Block = { kind: "text"; part: Part } | { kind: "run"; parts: Part[] };

function groupParts(parts: Part[]): Block[] {
  const blocks: Block[] = [];
  for (const part of parts) {
    if (isActivity(part)) {
      const last = blocks.at(-1);
      if (last?.kind === "run") last.parts.push(part);
      else blocks.push({ kind: "run", parts: [part] });
    } else {
      blocks.push({ kind: "text", part });
    }
  }
  return blocks;
}

function runSummary(parts: Part[]): string {
  const counts = new Map<string, number>();
  for (const part of parts) {
    const name = stepName(part);
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
    .join(", ");
}

function partRunning(part: Part): boolean {
  return (part as { state?: string }).state === "run";
}

interface Source {
  url: string;
  label: string;
}

/** Links the reply actually cites, once each, for the Sources strip. */
function sourcesOf(parts: Part[]): Source[] {
  const seen = new Map<string, Source>();
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\bhttps?:\/\/[^\s)<>"']+/g;
  for (const part of parts) {
    if (part.kind !== "text") continue;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(part.text))) {
      const url = (match[2] ?? match[0]).replace(/[.,;:]+$/, "");
      if (!/^https?:\/\//i.test(url)) continue;
      if (seen.has(url)) continue;
      let label = match[1] ?? "";
      try {
        const host = new URL(url).hostname.replace(/^www\./, "");
        label = label && !/^https?:/i.test(label) ? label : host;
      } catch {
        label = label || url;
      }
      seen.set(url, { url, label });
    }
  }
  return Array.from(seen.values()).slice(0, 8);
}

/** “2.4s” while it is quick, whole seconds once it is not. */
function stepTime(ms?: number): string {
  if (!ms || ms < 120) return "";
  const seconds = ms / 1000;
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

function ThinkingRow({ part }: { part: Extract<Part, { kind: "reasoning" }> }) {
  const [open, setOpen] = useState(false);
  const running = part.state === "run";
  const wasRunning = useRef(running);
  // While the thought streams, a dim preview follows the latest words. When
  // it finishes it folds back to the one-line bubble unless the user opened it.
  useEffect(() => {
    if (running) {
      setOpen(false);
    } else if (wasRunning.current) {
      setOpen(false);
    }
    wasRunning.current = running;
  }, [running]);
  const seconds = part.durationMs ? Math.max(1, Math.round(part.durationMs / 1000)) : 0;
  const preview =
    running && !open && part.text.trim()
      ? part.text.replace(/\s+/g, " ").trim().slice(-260)
      : "";
  return (
    <div className={cx("step-thinking", running && "is-running")}>
      <button
        type="button"
        className="step-row is-thinking"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        title={open ? "Hide the thought" : "Show the thought"}
      >
        <span className="step-icon is-thinking">
          <span className="step-mascot">
            <Mascot
              expression="think"
              size={18}
              follow={false}
              interactive={false}
              ambient={false}
              label="Thinking"
            />
          </span>
        </span>
        <span className="step-text">
          <span className="step-action">{running ? "Thinking" : "Thought"}</span>
          {running ? (
            <span className="thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : null}
        </span>
        <span className="step-time">{running ? "" : seconds ? `${seconds}s` : ""}</span>
        <Icon name="chevronDown" size={10} className={cx("step-caret", open && "is-open")} />
      </button>
      {open && <div className="thinking-body">{part.text}</div>}
      {preview && (
        <div className="thinking-preview" aria-hidden="true">
          …{preview}
        </div>
      )}
    </div>
  );
}

/** One visible step: a mark, what it did, where, and how long it took. */
function StepRow({
  part,
  onOpenFile,
}: {
  part: Extract<Part, { kind: "tool" }>;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const [head, ...rest] = part.label.split(" · ");
  const target = rest.join(" · ").trim();
  const action = STEP_VERBS[head.trim()] ?? head.trim();
  const brand =
    (part.brand as BrandId | undefined) ??
    (part.name === "integrations"
      ? brandFromText(part.label, part.detail)
      : part.name === "browser"
        ? "browser"
        : undefined);
  const file = pathFrom(part.label) ?? pathFrom(part.detail);
  const detail = String(part.detail ?? "").trim();
  // The outcome summary is only useful when it adds something the label does
  // not already say. “Read src/App.tsx · 120 lines” beside a row that already
  // names src/App.tsx is noise.
  const meta =
    detail &&
    detail.length <= 60 &&
    !detail.startsWith(action) &&
    !detail.startsWith("Ran ") &&
    !detail.includes(target) &&
    detail !== part.label
      ? detail
      : "";
  const time = stepTime(part.durationMs);

  const body = (
    <>
      <span className={cx("step-icon", part.state === "error" && "is-error")}>
        {brand ? <BrandMark id={brand} size={14} /> : <Icon name={TOOL_ICONS[part.tool] ?? "file"} size={13} />}
        {part.state === "run" ? <span className="step-live" aria-hidden="true" /> : null}
      </span>
      <span className="step-text">
        <span className="step-action">{action}</span>
        {target ? <span className="step-target"> · {target}</span> : null}
        {meta ? <span className="step-meta"> — {meta}</span> : null}
      </span>
      {time ? <span className="step-time">{time}</span> : null}
    </>
  );

  if (file && onOpenFile) {
    return (
      <button
        type="button"
        className={cx("step-row", "is-link", part.state === "error" && "is-error")}
        onClick={() => onOpenFile(file.path, file.line)}
        title={`Open ${file.path}${file.line ? `:${file.line}` : ""}`}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={cx("step-row", part.state === "error" && "is-error")}>{body}</div>
  );
}

function RunBlock({
  parts,
  durationMs,
  onOpenFile,
  staged,
  onKeepChange,
  onDiscardChange,
  busyPath,
}: {
  parts: Part[];
  durationMs?: number;
  onOpenFile?: (path: string, line?: number) => void;
  staged?: StagedChange[];
  onKeepChange?: (path: string) => void;
  onDiscardChange?: (path: string) => void;
  busyPath?: string | null;
}) {
  const running = parts.some(partRunning);
  const steps = parts.filter(
    (part): part is Extract<Part, { kind: "tool" | "reasoning" }> =>
      part.kind === "tool" || part.kind === "reasoning",
  );
  const hasError = parts.some((part) => (part as { state?: string }).state === "error");
  // Freebuff-style: the live run shows each step as it happens; when the run
  // finishes the steps fold into one summary line and can be opened again.
  // A run with a failed step stays open so the failure is not hidden.
  const [open, setOpen] = useState(running || hasError);
  const wasRunning = useRef(running);
  useEffect(() => {
    if (running) setOpen(true);
    else if (wasRunning.current) setOpen(hasError);
    wasRunning.current = running;
  }, [running, hasError]);
  const label = runLabel(parts, running, durationMs, hasError);

  return (
    <div className={cx("run-block", running && "is-running", hasError && "is-error")}>
      <button
        type="button"
        className="run-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        disabled={steps.length === 0}
        title={hasError ? `${runSummary(parts)} — a step failed` : runSummary(parts)}
      >
        <span
          className={cx("run-check", running && "is-running", hasError && "is-error")}
          aria-hidden="true"
        >
          {running ? (
            <span className="run-pulse" />
          ) : (
            <Icon name={hasError ? "alert" : "check"} size={10} />
          )}
        </span>
        <span className="run-title">{label}</span>
        {running && <Icon name="loader" size={11} className="spin run-spinner" />}
        <Icon
          name="chevronDown"
          size={10}
          className={cx("run-caret", open && "is-open")}
        />
      </button>

      {steps.length > 0 && open && (
        <div className="run-steps">
          {steps.map((part) =>
            part.kind === "reasoning" ? (
              <ThinkingRow key={part.id} part={part} />
            ) : (
              <StepRow key={part.id} part={part} onOpenFile={onOpenFile} />
            ),
          )}
        </div>
      )}

      {/* A diff stays visible for review; command output follows the toggle. */}
      {parts.map((part) =>
        part.kind === "diff" || (open && part.kind === "shell") ? (
          <AssistantPart
            key={part.id}
            part={part}
            onOpenFile={onOpenFile}
            staged={staged}
            onKeepChange={onKeepChange}
            onDiscardChange={onDiscardChange}
            busyPath={busyPath}
          />
        ) : null,
      )}
    </div>
  );
}

function SourceStrip({ parts }: { parts: Part[] }) {
  const sources = sourcesOf(parts);
  if (!sources.length) return null;
  return (
    <div className="msg-sources">
      <span className="msg-sources-label">
        {sources.length} {sources.length === 1 ? "Source" : "Sources"}
      </span>
      <div className="msg-sources-list">
        {sources.map((source) => {
          let host = source.label;
          try {
            host = new URL(source.url).hostname.replace(/^www\./, "");
          } catch {
            /* keep the label */
          }
          return (
            <a
              key={source.url}
              className="source-chip"
              href={source.url}
              target="_blank"
              rel="noreferrer"
              title={source.url}
            >
              <span className="source-fav" aria-hidden="true">
                {host.charAt(0).toUpperCase()}
              </span>
              <span className="source-host">{host}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

function FileButton({
  path,
  line,
  onOpenFile,
  className,
}: {
  path: string;
  line?: number;
  onOpenFile?: (path: string, line?: number) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cx("transcript-file", className)}
      onClick={() => onOpenFile?.(path, line)}
      title={`Open ${path}${line ? `:${line}` : ""}`}
      disabled={!onOpenFile}
    >
      <Icon name="file" size={11} />
      <span>{path.split("/").pop()}</span>
      {line ? <small>:{line}</small> : null}
    </button>
  );
}

/** One LaTeX expression, rendered with KaTeX. Falls back to plain code. */
function MathSpan({ tex, display }: { tex: string; display?: boolean }) {
  const source = tex.trim();
  let html = "";
  try {
    html = katex.renderToString(source, {
      displayMode: Boolean(display),
      throwOnError: false,
      strict: "ignore",
      output: "html",
    });
  } catch {
    html = "";
  }
  if (!html) {
    return (
      <code className="md-math-raw">{display ? `$$${source}$$` : `$${source}$`}</code>
    );
  }
  return (
    <span
      className={cx("md-math", display && "is-block")}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** `$x$` and `\(x\)` are math; `$20 and $30` is money. */
function looksLikeMath(inner: string, forced: boolean): boolean {
  const text = inner.trim();
  if (!text) return false;
  if (forced) return true;
  if (/\\[a-zA-Z]+|[_^=<>]/.test(text)) return true;
  if (/^[a-zA-Z0-9]{1,4}$/.test(text) && /[a-zA-Z]/.test(text)) return true;
  if (/[a-zA-Z]/.test(text) && /[+\-*/]/.test(text) && /^[a-zA-Z0-9\s+\-*/.,()]+$/.test(text)) return true;
  return false;
}

function Inline({
  text,
  onOpenFile,
}: {
  text: string;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const chunks = text
    .split(
      /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\$\$[^$]+\$\$|\$[^$\n]+?\$)/g,
    )
    .filter(Boolean);
  return (
    <>
      {chunks.map((chunk, index) => {
        if (chunk.startsWith("$$") && chunk.endsWith("$$") && chunk.length > 4) {
          return <MathSpan key={index} tex={chunk.slice(2, -2)} display />;
        }
        if (chunk.startsWith("\\(") && chunk.endsWith("\\)") && chunk.length > 4) {
          return <MathSpan key={index} tex={chunk.slice(2, -2)} />;
        }
        if (chunk.startsWith("\\[") && chunk.endsWith("\\]") && chunk.length > 4) {
          return <MathSpan key={index} tex={chunk.slice(2, -2)} display />;
        }
        if (chunk.startsWith("$") && chunk.endsWith("$") && chunk.length > 2) {
          const inner = chunk.slice(1, -1);
          if (looksLikeMath(inner, false)) return <MathSpan key={index} tex={inner} />;
          return <span key={index}>{chunk}</span>;
        }
        if (chunk.startsWith("`") && chunk.endsWith("`")) {
          const value = chunk.slice(1, -1);
          if (looksLikePath(value)) {
            const [path, line] = value.split(/:(?=\d+$)/);
            return (
              <FileButton
                key={index}
                path={path}
                line={line ? Number(line) : undefined}
                onOpenFile={onOpenFile}
              />
            );
          }
          return <code key={index}>{value}</code>;
        }
        if (chunk.startsWith("**") && chunk.endsWith("**")) {
          return (
            <strong key={index}>
              <Inline text={chunk.slice(2, -2)} onOpenFile={onOpenFile} />
            </strong>
          );
        }
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(chunk);
        if (link) {
          return (
            <a key={index} href={link[2]} target="_blank" rel="noreferrer">
              {link[1]}
            </a>
          );
        }
        const pieces: Array<string | { path: string; line?: number }> = [];
        const paths = new RegExp(PATH_RE.source, "g");
        const scan = maskUrls(chunk);
        let end = 0;
        let found: RegExpExecArray | null;
        while ((found = paths.exec(scan))) {
          if (found.index > end) pieces.push(chunk.slice(end, found.index));
          pieces.push({
            path: found[1],
            line: found[2] ? Number(found[2]) : undefined,
          });
          end = found.index + found[0].length;
        }
        if (end < chunk.length) pieces.push(chunk.slice(end));
        return (
          <span key={index}>
            {pieces.map((piece, pieceIndex) =>
              typeof piece === "string" ? (
                piece
              ) : (
                <FileButton
                  key={pieceIndex}
                  path={piece.path}
                  line={piece.line}
                  onOpenFile={onOpenFile}
                />
              ),
            )}
          </span>
        );
      })}
    </>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const body = code.replace(/\n$/, "");
  const lines = body ? body.split("\n").length : 0;
  // A pasted file is not a reply. Long blocks stay readable at a glance and
  // open in place when the user wants the whole thing.
  const long = lines > 16;
  const copy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className={cx("md-code", long && !expanded && "is-clamped")}>
      <div className="md-code-head">
        <span>{language || "text"}</span>
        <div className="md-code-actions">
          {long && (
            <button
              type="button"
              onClick={() => setExpanded((open) => !open)}
              className="md-code-copy"
            >
              {expanded ? "Collapse" : `${lines} lines`}
            </button>
          )}
          <button type="button" onClick={copy} className="md-code-copy">
            <Icon name={copied ? "check" : "copy"} size={11} />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre>
        <code>{body}</code>
      </pre>
    </div>
  );
}

export function Markdown({
  text,
  onOpenFile,
}: {
  text: string;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const parts: Array<{ kind: "text" | "code"; value: string; language?: string }> = [];
  const fence = /```([\w.+#-]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    if (match.index > cursor) parts.push({ kind: "text", value: text.slice(cursor, match.index) });
    parts.push({ kind: "code", language: match[1], value: match[2] });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push({ kind: "text", value: text.slice(cursor) });

  return (
    <div className="md">
      {parts.map((part, index) => {
        if (part.kind === "code") {
          // A ```latex or ```math fence is an equation, unless it is a whole
          // LaTeX source file with a preamble.
          if (
            /^(latex|tex|math|katex)$/i.test(part.language ?? "") &&
            !/\\documentclass|\\usepackage/.test(part.value) &&
            /\\|\^|_|=/.test(part.value)
          ) {
            return (
              <div key={index} className="md-math-block">
                <MathSpan tex={part.value} display />
              </div>
            );
          }
          return <CodeBlock key={index} language={part.language ?? ""} code={part.value} />;
        }
        const blocks = part.value.split(/\n{2,}/).filter((block) => block.trim());
        return blocks.map((block, blockIndex) => {
          const displayMath =
            /^\$\$([\s\S]+?)\$\$$/.exec(block.trim()) ??
            /^\\\[([\s\S]+?)\\\]$/.exec(block.trim());
          if (displayMath) {
            return (
              <div key={`${index}-${blockIndex}`} className="md-math-block">
                <MathSpan tex={displayMath[1]} display />
              </div>
            );
          }
          const heading = /^(#{1,4})\s+(.*)$/.exec(block);
          if (heading) {
            const level = Math.min(4, heading[1].length);
            const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4";
            return (
              <Tag key={`${index}-${blockIndex}`}>
                <Inline text={heading[2]} onOpenFile={onOpenFile} />
              </Tag>
            );
          }
          if (/^[-*]\s+/m.test(block)) {
            return (
              <ul key={`${index}-${blockIndex}`}>
                {block.split("\n").map((line, lineIndex) => (
                  <li key={lineIndex}>
                    <Inline text={line.replace(/^[-*]\s+/, "")} onOpenFile={onOpenFile} />
                  </li>
                ))}
              </ul>
            );
          }
          if (/^\d+[.)]\s+/m.test(block)) {
            return (
              <ol key={`${index}-${blockIndex}`}>
                {block.split("\n").map((line, lineIndex) => (
                  <li key={lineIndex}>
                    <Inline text={line.replace(/^\d+[.)]\s+/, "")} onOpenFile={onOpenFile} />
                  </li>
                ))}
              </ol>
            );
          }
          if (block.startsWith("> ")) {
            return (
              <blockquote key={`${index}-${blockIndex}`}>
                <Inline text={block.replace(/^>\s?/gm, "")} onOpenFile={onOpenFile} />
              </blockquote>
            );
          }
          return (
            <p key={`${index}-${blockIndex}`}>
              <Inline text={block} onOpenFile={onOpenFile} />
            </p>
          );
        });
      })}
    </div>
  );
}



function ToolRow({
  part,
  onOpenFile,
}: {
  part: Extract<Part, { kind: "tool" }>;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const file = pathFrom(part.label) ?? pathFrom(part.detail);
  const meta = part.detail || (part.state === "error" ? "Failed" : "");
  const body = (
    <>
      <span className="tool-icon">
        {part.state === "run" ? (
          <Icon name="loader" size={13} className="spin" />
        ) : (
          <Icon name={TOOL_ICONS[part.tool] ?? "file"} size={13} />
        )}
      </span>
      <span className="tool-label">{part.label}</span>
      {meta ? <span className="tool-detail">{meta}</span> : null}
    </>
  );

  if (file && onOpenFile) {
    return (
      <button
        type="button"
        className={cx("tool-row", `state-${part.state}`, "is-link")}
        onClick={() => onOpenFile(file.path, file.line)}
        title={`Open ${file.path}${file.line ? `:${file.line}` : ""}`}
      >
        {body}
      </button>
    );
  }
  return <div className={cx("tool-row", `state-${part.state}`)}>{body}</div>;
}

function DiffBlock({
  part,
  onOpenFile,
  staged,
  onKeepChange,
  onDiscardChange,
  busyPath,
}: {
  part: Extract<Part, { kind: "diff" }>;
  onOpenFile?: (path: string, line?: number) => void;
  staged?: StagedChange[];
  onKeepChange?: (path: string) => void;
  onDiscardChange?: (path: string) => void;
  busyPath?: string | null;
}) {
  return (
    <DiffViewer
      path={part.path}
      lines={part.lines}
      added={part.added}
      removed={part.removed}
      onOpenFile={onOpenFile}
      staged={staged?.find((change) => change.path === part.path)}
      onKeep={onKeepChange}
      onDiscard={onDiscardChange}
      busy={busyPath === part.path}
    />
  );
}

function ShellBlock({ part }: { part: Extract<Part, { kind: "shell" }> }) {
  return (
    <div className={cx("shell-block", `state-${part.state}`)}>
      <div className="shell-head">
        <Icon name="terminal" size={13} />
        <span className="shell-prompt">$</span>
        <span className="shell-command">{part.command}</span>
        <span className="shell-state">
          {part.state === "run" ? (
            <Icon name="loader" size={12} className="spin" />
          ) : part.state === "error" ? (
            <span className="shell-exit">exit 1</span>
          ) : (
            <span className="shell-exit ok">exit 0</span>
          )}
        </span>
      </div>
      {part.output.length > 0 && (
        <div className="shell-body">
          {part.output.map((line, index) => (
            <div
              key={index}
              className={cx(
                "shell-line",
                /error/i.test(line) &&
                  !/\b0 errors?\b|\bno errors?\b/i.test(line) &&
                  "is-error",
                line.startsWith("✓") && "is-ok",
              )}
            >
              {line || " "}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReasoningBlock({ part }: { part: Extract<Part, { kind: "reasoning" }> }) {
  const [open, setOpen] = useState(false);
  const running = part.state === "run";
  const seconds = part.durationMs ? Math.max(1, Math.round(part.durationMs / 1000)) : null;
  const label = running
    ? "Thinking…"
    : seconds
      ? `Thought for ${seconds}s`
      : "Thought process";

  return (
    <div className={cx("reasoning-block", running && "is-running")}>
      <button
        type="button"
        className="reasoning-head"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <Icon
          name={running ? "loader" : "sparkle"}
          size={12}
          className={running ? "spin" : "reasoning-mark"}
        />
        <span>{label}</span>
        <Icon name="chevronDown" size={11} className={cx("reasoning-caret", open && "is-open")} />
      </button>
      {open && <div className="reasoning-body">{part.text}</div>}
    </div>
  );
}

function AssistantPart({
  part,
  onOpenFile,
  staged,
  onKeepChange,
  onDiscardChange,
  busyPath,
  streaming,
  onFollowUp,
}: {
  part: Part;
  onOpenFile?: (path: string, line?: number) => void;
  staged?: StagedChange[];
  onKeepChange?: (path: string) => void;
  onDiscardChange?: (path: string) => void;
  busyPath?: string | null;
  streaming?: boolean;
  onFollowUp?: (text: string) => void;
}) {
  switch (part.kind) {
    case "text": {
      // A visual answer (OpenUI Lang) renders as an interactive page; plain
      // replies stay Markdown. See lib/intelligent.
      const reply = splitOpenUI(part.text);
      if (!reply.code) return <Markdown text={part.text} onOpenFile={onOpenFile} />;
      return (
        <>
          {reply.prose ? <Markdown text={reply.prose} onOpenFile={onOpenFile} /> : null}
          <IntelligentAnswer code={reply.code} streaming={streaming} onFollowUp={onFollowUp} />
        </>
      );
    }
    case "reasoning":
      return <ReasoningBlock part={part} />;
    case "tool":
      return <ToolRow part={part} onOpenFile={onOpenFile} />;
    case "diff":
      return (
        <DiffBlock
          part={part}
          onOpenFile={onOpenFile}
          staged={staged}
          onKeepChange={onKeepChange}
          onDiscardChange={onDiscardChange}
          busyPath={busyPath}
        />
      );
    case "shell":
      return <ShellBlock part={part} />;
    case "artifact":
      return <ArtifactBlock part={part} />;
    case "note":
      return (
        <div className="note-row">
          <span>{part.text}</span>
        </div>
      );
    case "showcase":
      return <ShowcaseCard showcase={part.showcase} />;
    case "approval":
      return <ApprovalPart part={part} />;
    default:
      return null;
  }
}

/**
 * A permission card that lives in the thread: the prepared Gmail message, a
 * terminal command or another step waiting for the user's OK. The answer
 * travels to the waiting tool call through one window event; the card stays
 * in the thread afterwards, marked allowed or declined.
 */
function ApprovalPart({ part }: { part: Extract<Part, { kind: "approval" }> }) {
  const settle = (allowed: boolean, remember = false, edited?: Record<string, string>) => {
    if (part.state !== "pending") return;
    window.dispatchEvent(
      new CustomEvent("lantas:approval-decision", {
        detail: { id: part.approvalId, allowed, remember, edited },
      }),
    );
  };
  const state = part.state === "pending" ? "pending" : part.state === "allowed" ? "allowed" : "declined";
  if (part.bubble) {
    return (
      <ComposioActionCard
        bubble={part.bubble}
        inline
        state={state}
        edited={part.edited}
        onSend={(edited) => settle(true, false, edited)}
        onDecline={() => settle(false)}
      />
    );
  }
  return (
    <ApprovalCard
      approval={{ call: part.call as ToolCall, resource: part.resource, label: part.label }}
      inline
      state={state}
      onSettle={(allowed, remember, editedFields) => settle(allowed, remember, editedFields)}
    />
  );
}

const previewedArtifacts = new Set<string>();

function ArtifactBlock({ part }: { part: Extract<Part, { kind: "artifact" }> }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "gone">("idle");
  const icon = part.format === "zip" ? "archive" : part.format === "pdf" ? "doc" : "file";

  // A new file opens its preview on the side at once. The user can read the
  // file and press Download there; no separate Create tab is needed.
  useEffect(() => {
    if (!part.artifactId || previewedArtifacts.has(part.artifactId)) return;
    previewedArtifacts.add(part.artifactId);
    openWorkbenchArtifact(part.artifactId, part.name, part.format);
  }, [part.artifactId, part.name, part.format]);

  const save = async () => {
    setState("saving");
    const result = await saveArtifact(part.artifactId);
    if (result === "missing") {
      setState("gone");
      return;
    }
    if (result === "cancelled") {
      setState("idle");
      return;
    }
    setState("saved");
    window.setTimeout(() => setState("idle"), 2200);
  };

  const label =
    state === "gone"
      ? "Expired"
      : state === "saved"
        ? "Saved"
        : state === "saving"
          ? "Saving…"
          : "Download";

  return (
    <div className={cx("artifact-card", `is-${part.format}`, state === "saved" && "is-saved")}>
      <span className="artifact-icon" aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <span className="artifact-copy">
        <span className="artifact-name" title={part.name}>
          {part.name}
        </span>
        <span className="artifact-meta">
          {part.format.toUpperCase()} · {formatBytes(part.bytes)}
        </span>
      </span>
      <button
        type="button"
        className="artifact-save artifact-open"
        onClick={() => openWorkbenchArtifact(part.artifactId, part.name, part.format)}
        title={`Open ${part.name} in the side Workbench`}
      >
        <Icon name="eye" size={13} />
        Open
      </button>
      <button
        type="button"
        className="artifact-save"
        onClick={save}
        disabled={state === "saving" || state === "gone"}
        title={
          state === "gone"
            ? "This file was built earlier in the session. Ask again to rebuild it."
            : `Save ${part.name}`
        }
      >
        <Icon name={state === "saved" ? "check" : "download"} size={13} />
        {label}
      </button>
    </div>
  );
}

function UserMessage({
  message,
  compact,
  busy,
  onEdit,
  onDelete,
}: {
  message: Message;
  compact?: boolean;
  busy?: boolean;
  onEdit?: (messageId: string, text: string) => void;
  onDelete?: (messageId: string) => void;
}) {
  const text = message.parts
    .map((part) => (part.kind === "text" ? part.text : ""))
    .join("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [copied, setCopied] = useState(false);
  const editRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!editing) return;
    const node = editRef.current;
    if (!node) return;
    node.focus();
    node.setSelectionRange(node.value.length, node.value.length);
  }, [editing]);

  // The editor grows with the text instead of showing a scrollbar in a fixed
  // two-line box.
  useEffect(() => {
    if (!editing) return;
    const node = editRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(260, Math.max(46, node.scrollHeight))}px`;
  }, [editing, draft]);

  const cancel = () => {
    setDraft(text);
    setEditing(false);
  };

  const copy = () => {
    const body = [
      text,
      ...(message.attachments ?? []).map((file) => `[${file.kind}] ${file.name}`),
    ]
      .filter(Boolean)
      .join("\n");
    navigator.clipboard?.writeText(body).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const save = () => {
    const clean = draft.trim();
    if (!clean) return;
    setEditing(false);
    onEdit?.(message.id, clean);
  };

  const attachments = message.attachments && message.attachments.length > 0 && (
    <div className="msg-attachments">
      {message.attachments.map((file) =>
        file.kind === "image" ? (
          <img key={file.id} className="msg-image" src={file.body} alt={file.name} />
        ) : (
          <span className="msg-file" key={file.id}>
            <Icon name="file" size={12} />
            {file.name}
          </span>
        ),
      )}
    </div>
  );

  return (
    <div className={cx("msg msg-user", compact && "is-compact", editing && "is-editing")}>
      {editing ? (
        <div className="msg-edit">
          {attachments}
          <textarea
            ref={editRef}
            value={draft}
            aria-label="Edit message"
            spellCheck
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                save();
              }
            }}
          />
          <div className="msg-edit-foot">
            <span className="msg-edit-hint">
              <kbd>⌘</kbd>
              <kbd>↵</kbd>
              <span>to save</span>
              <span className="msg-edit-dot">·</span>
              <kbd>esc</kbd>
              <span>to cancel</span>
            </span>
            <div className="msg-edit-actions">
              <button type="button" className="msg-edit-cancel" onClick={cancel}>
                Cancel
              </button>
              <button
                type="button"
                className="msg-edit-save"
                onClick={save}
                disabled={!draft.trim()}
              >
                Save &amp; resend
                <Icon name="arrowUp" size={13} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="user-card">
          {attachments}
          {text ? <p>{text}</p> : null}
        </div>
      )}

      {!editing && !busy && (text || onDelete) && (
        <div className="msg-actions">
          {text && (
            <button type="button" className="msg-action" onClick={copy}>
              <Icon name={copied ? "check" : "copy"} size={11} />
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          {text && onEdit && (
            <button
              type="button"
              className="msg-action"
              onClick={() => {
                setDraft(text);
                setEditing(true);
              }}
            >
              <Icon name="pencil" size={11} /> Edit
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="msg-action is-danger"
              onClick={() => onDelete(message.id)}
              title="Delete this message"
            >
              <Icon name="trash" size={11} /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AssistantMessage({
  message,
  compact,
  onOpenFile,
  staged,
  onKeepChange,
  onDiscardChange,
  busyPath,
  busy,
  onFollowUp,
  onRetry,
  onDelete,
}: {
  message: Message;
  compact?: boolean;
  onOpenFile?: (path: string, line?: number) => void;
  staged?: StagedChange[];
  onKeepChange?: (path: string) => void;
  onDiscardChange?: (path: string) => void;
  busyPath?: string | null;
  busy?: boolean;
  onFollowUp?: (text: string) => void;
  onRetry?: (messageId: string) => void;
  onDelete?: (messageId: string) => void;
}) {
  // "Deliver file" finished and the card it produced sits directly below it,
  // so the row would say the same thing twice.
  const hasArtifact = message.parts.some((part) => part.kind === "artifact");
  const visibleParts = message.parts.filter(
    (part) =>
      !(hasArtifact && part.kind === "tool" && part.tool === "deliver" && part.state === "done"),
  );
  const hasParts = visibleParts.length > 0;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const text = message.parts
      .map((part) =>
        part.kind === "text" || part.kind === "note"
          ? part.text
          : part.kind === "tool"
            ? `[${part.tool}] ${part.label}`
            : part.kind === "diff"
              ? `[diff] ${part.path}`
                              : part.kind === "artifact"
                  ? `[file] ${part.name}`
                  : part.kind === "showcase"
                    ? `[shown] ${part.showcase.title}`
                  : part.kind === "approval"
                    ? `[approval] ${part.label}`
                  : part.kind === "reasoning"
                    ? ""
                    : `$ ${part.command}\n${part.output.join("\n")}`,
      )
      .join("\n\n");
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const blocks = groupParts(visibleParts);

  const renderBlock = (block: Block, index: number) =>
    block.kind === "run" ? (
      <RunBlock
        key={`run-${index}`}
        parts={block.parts}
        durationMs={message.durationMs}
        onOpenFile={onOpenFile}
        staged={staged}
        onKeepChange={onKeepChange}
        onDiscardChange={onDiscardChange}
        busyPath={busyPath}
      />
    ) : (
      <AssistantPart
        key={block.part.id}
        part={block.part}
        onOpenFile={onOpenFile}
        streaming={message.streaming}
        onFollowUp={onFollowUp}
      />
    );

  return (
    <div className={cx("msg msg-assistant", compact && "is-compact")}>
      <div className="assistant-block">
        {blocks.map(renderBlock)}
        {message.streaming && <span className="stream-caret" aria-hidden="true" />}
        {message.interrupted && <span className="interrupted">paused</span>}
      </div>

      {!message.streaming && <SourceStrip parts={visibleParts} />}

      {!message.streaming && !busy && (
        <div className="msg-actions msg-actions-assistant">
          {hasParts && (
            <button type="button" className="msg-action" onClick={copy}>
              <Icon name={copied ? "check" : "copy"} size={11} />
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          {onRetry && (
            <button type="button" className="msg-action" onClick={() => onRetry(message.id)}>
              <Icon name="refresh" size={11} /> Retry
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="msg-action is-danger"
              onClick={() => onDelete(message.id)}
              title="Delete this answer"
            >
              <Icon name="trash" size={11} /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}


/** A message lands as it arrives: 30ms of stagger, capped at six. */
function Row({ index, children }: { index: number; children: React.ReactNode }) {
  const still = useStill();
  return (
    <motion.div
      initial={{ opacity: 0, y: 7 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...timing(0.24, still), delay: still ? 0 : Math.min(index, 6) * 0.03 }}
    >
      {children}
    </motion.div>
  );
}

export function Transcript({
  session,
  messages,
  scrollRef,
  onOpenFile,
  compact = false,
  empty,
  staged,
  onKeepChange,
  onDiscardChange,
  busyPath,
  onEditMessage,
  onRetryMessage,
  onDeleteMessage,
  onFollowUp,
  busy = false,
}: {
  session?: Session | null;
  messages?: Message[];
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  onOpenFile?: (path: string, line?: number) => void;
  compact?: boolean;
  empty?: React.ReactNode;
  staged?: StagedChange[];
  onKeepChange?: (path: string) => void;
  onDiscardChange?: (path: string) => void;
  busyPath?: string | null;
  onFollowUp?: (text: string) => void;
  onEditMessage?: (messageId: string, text: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onDeleteMessage?: (messageId: string) => void;
  /** A turn is running; rewriting the history now would race its reply. */
  busy?: boolean;
}) {
  const localRef = useRef<HTMLDivElement>(null);
  const ref = scrollRef ?? localRef;
  const list = messages ?? session?.messages ?? [];

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Follow the reply only while the reader is at the bottom. Scrolled up,
    // the thread stays put and the session shows a jump-to-latest button.
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 96;
    if (nearBottom) element.scrollTop = element.scrollHeight;
  }, [list, ref]);

  return (
    <div className={cx("transcript", compact && "is-compact")} ref={ref}>
      <div className="transcript-inner">
        {list.length === 0
          ? empty
          : list.map((message, index) => (
              <Row key={message.id} index={index}>
                {message.role === "user" ? (
                  <UserMessage
                    message={message}
                    compact={compact}
                    busy={busy}
                    onEdit={onEditMessage}
                    onDelete={onDeleteMessage}
                  />
                ) : (
                  <AssistantMessage
                    message={message}
                    compact={compact}
                    onOpenFile={onOpenFile}
                    staged={staged}
                    onKeepChange={onKeepChange}
                    onDiscardChange={onDiscardChange}
                    busyPath={busyPath}
                    busy={busy}
                    onFollowUp={onFollowUp}
                    onRetry={onRetryMessage}
                    onDelete={onDeleteMessage}
                  />
                )}
              </Row>
            ))}
        <div className="transcript-tail" />
      </div>
    </div>
  );
}
