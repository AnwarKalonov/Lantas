import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { NotchAgent, NotchAgentFile, NotchAgentStep } from "../lib/notch";
import type { Settings } from "../lib/types";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";
import { BoringFace } from "./NotchBoring";
import type { NotchMood, NotchReaction } from "./NotchCharacter";

export interface CoucouSection {
  id: string;
  label: string;
  icon: IconName;
  tint: string;
}

interface NotchCoucouProps {
  agents: NotchAgent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  settings: Settings | null;
  characters: boolean;
  mood: NotchMood;
  eye: { x: number; y: number };
  reaction: NotchReaction;
  onPoke: () => void;
  onOpenLantas: () => void;
  onOpenTab: (id: string) => void;
  sections: CoucouSection[];
}

const STEP_ICONS: Record<NotchAgentStep["kind"], IconName> = {
  read: "eye",
  edit: "pencil",
  bash: "terminal",
  search: "search",
  plan: "compass",
  web: "compass",
  git: "branch",
  preview: "eye",
  tool: "wrench",
};

const STEP_NAMES: Record<NotchAgentStep["kind"], string> = {
  read: "Read",
  edit: "Edit",
  bash: "Bash",
  search: "Search",
  plan: "Plan",
  web: "Web",
  git: "Git",
  preview: "Preview",
  tool: "Tool",
};

/** The leading word for a step: "Read", "Edit", "Bash"… */
function stepTitle(step: NotchAgentStep): string {
  const label = step.label.trim();
  const kind = STEP_NAMES[step.kind];
  if (!label) return kind;
  // Tool labels from the runtime already read like "Read file.ts"; keep them.
  if (label.toLowerCase().startsWith(kind.toLowerCase())) return label;
  return `${kind} ${label}`;
}

const TOKEN_RE =
  /(\/\/.*$)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(import|from|export|function|const|let|var|return|async|await|if|else|new|type|interface|class|for|of|in|true|false|null|def|pass|test|public|private)\b|\b(\d[\d_]*(?:\.\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b/g;

/** Code with a light syntax colour layer, like Coucou's diff card. */
function CodeText({ text }: { text: string }) {
  if (!text) return <span>&nbsp;</span>;
  const nodes: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  let key = 0;
  while ((match = TOKEN_RE.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const [whole, comment, string, keyword, number, type] = match;
    const className = comment
      ? "nc-tok-comment"
      : string
        ? "nc-tok-string"
        : keyword
          ? "nc-tok-keyword"
          : number
            ? "nc-tok-number"
            : type
              ? "nc-tok-type"
              : undefined;
    nodes.push(
      <span className={className} key={`t${key++}`}>
        {whole}
      </span>,
    );
    last = match.index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}

/** Original notch face for the Coucou-style card: a soft white tile with two
 * dark eyes that follow the pointer. Not the Coucou Mochi artwork. */
function CoucouFace({
  mood,
  eye,
  reaction,
  onClick,
}: {
  mood: NotchMood;
  eye: { x: number; y: number };
  reaction: NotchReaction;
  onClick?: () => void;
}) {
  const lookX = Math.max(-1, Math.min(1, eye?.x ?? 0)) * 3;
  const lookY = Math.max(-1, Math.min(1, eye?.y ?? 0)) * 2;
  const style = { transform: `translate(${lookX.toFixed(2)}px, ${lookY.toFixed(2)}px)` };
  return (
    <span
      className={cx(
        "nc-face",
        `is-${mood}`,
        reaction !== "none" && "is-react",
      )}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      aria-label={onClick ? "Poke the face" : undefined}
      title={onClick ? "Boop" : undefined}
    >
      <span className="nc-face-glow" aria-hidden="true" />
      <span className="nc-face-eye is-left" style={style} />
      <span className="nc-face-eye is-right" style={style} />
    </span>
  );
}

function fileExt(name: string): { label: string; tone: string } {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "tsx":
    case "ts":
      return { label: "TS", tone: "is-ts" };
    case "jsx":
    case "js":
    case "mjs":
      return { label: "JS", tone: "is-js" };
    case "json":
      return { label: "{}", tone: "is-json" };
    case "css":
    case "scss":
      return { label: "CSS", tone: "is-css" };
    case "py":
      return { label: "PY", tone: "is-py" };
    case "swift":
      return { label: "SW", tone: "is-swift" };
    case "md":
      return { label: "MD", tone: "is-md" };
    default:
      return { label: (ext || "file").slice(0, 3).toUpperCase(), tone: "is-other" };
  }
}

function DiffCard({
  files,
  active,
  onActive,
  onOpenLantas,
  onOpenFile,
}: {
  files: NotchAgentFile[];
  active: number;
  onActive: (index: number) => void;
  onOpenLantas: () => void;
  onOpenFile: (path: string) => void;
}) {
  const file = files[Math.min(active, files.length - 1)];
  if (!file) return null;
  const ext = fileExt(file.name);
  const lines = file.lines ?? [];
  return (
    <section className="nc-card nc-diff-card">
      <header className="nc-diff-head">
        <span className={cx("nc-ext", ext.tone)}>{ext.label}</span>
        <span className="nc-diff-name">
          <strong>{file.name}</strong>
          <span>{file.path}</span>
        </span>
        {file.added > 0 && <span className="nc-add">+{file.added}</span>}
        {file.removed > 0 && <span className="nc-del">−{file.removed}</span>}
        <button
          type="button"
          className="nc-jump"
          onClick={() => onOpenFile(file.path)}
          aria-label={`Open ${file.name} in Lantas`}
          title="Open in Lantas"
        >
          <Icon name="external" size={11} />
        </button>
      </header>

      {files.length > 1 && (
        <div className="nc-file-tabs" role="tablist" aria-label="Changed files">
          {files.map((entry, index) => (
            <button
              key={entry.path}
              type="button"
              role="tab"
              aria-selected={index === active}
              className={cx("nc-file-tab", index === active && "is-active")}
              onClick={() => onActive(index)}
              title={entry.path}
            >
              <span>{entry.name}</span>
              <b className="nc-add">+{entry.added}</b>
              {entry.removed > 0 && <b className="nc-del">−{entry.removed}</b>}
            </button>
          ))}
        </div>
      )}

      <div className="nc-code">
        {lines.length === 0 ? (
          <div className="nc-code-empty">
            <Icon name="file" size={18} />
            <strong>{file.name}</strong>
            <span>
              {file.status === "A" ? "New file" : file.status === "D" ? "Deleted" : "Changed"} · +
              {file.added} −{file.removed}
            </span>
            <em>Open Lantas to read the full diff.</em>
          </div>
        ) : (
          lines.map((line, index) => (
            <div key={`${line.no}-${index}`} className={cx("nc-line", `is-${line.type}`)}>
              <span className="nc-ln">{line.no}</span>
              <span className="nc-sign">
                {line.type === "add" ? "+" : line.type === "del" ? "−" : " "}
              </span>
              <code>
                <CodeText text={line.text} />
              </code>
            </div>
          ))
        )}
      </div>
      {onOpenLantas && (
        <button type="button" className="nc-diff-more" onClick={onOpenLantas}>
          Open the thread in Lantas
          <Icon name="chevronRight" size={11} />
        </button>
      )}
    </section>
  );
}

function AgentBody({ agent }: { agent: NotchAgent }) {
  const steps = agent.steps ?? [];
  const shell = agent.shell;
  if (agent.running) {
    if (steps.length > 0) {
      return (
        <div className="nc-steps">
          {steps.map((step, index) => {
            const last = index === steps.length - 1;
            return (
              <div
                key={step.id}
                className={cx(
                  "nc-step",
                  step.state === "done" && "is-done",
                  step.state === "run" && "is-active",
                  step.state === "error" && "is-error",
                )}
              >
                <span className="nc-step-icon">
                  <Icon name={STEP_ICONS[step.kind] ?? "wrench"} size={12} />
                </span>
                <span className="nc-step-text">
                  <span className="nc-step-label">{stepTitle(step)}</span>
                  {step.detail && <span className="nc-step-detail">{step.detail}</span>}
                </span>
                <span className="nc-step-state">
                  {step.state === "run" ? (
                    <span className="nc-spin" aria-label="Running" />
                  ) : step.state === "error" ? (
                    <span className="nc-step-x" aria-label="Failed">
                      <Icon name="close" size={9} />
                    </span>
                  ) : (
                    !last && <Icon name="check" size={10} />
                  )}
                </span>
              </div>
            );
          })}
          <div className="nc-step nc-step-next is-done">
            <span className="nc-step-icon">
              <Icon name="check" size={12} />
            </span>
            <span className="nc-step-text">
              <span className="nc-step-label">Done</span>
            </span>
          </div>
        </div>
      );
    }
    return (
      <div className="nc-working">
        <span className="nc-spin" />
        <span>Working now{agent.preview ? ` · ${agent.preview}` : ""}</span>
      </div>
    );
  }

  const summary =
    (shell?.state === "done" && shell.output.length > 0
      ? shell.output[shell.output.length - 1]
      : "") ||
    (shell?.state === "error" && shell.output.length > 0
      ? shell.output[shell.output.length - 1]
      : "") ||
    steps[steps.length - 1]?.detail ||
    agent.preview ||
    "Session finished";

  return (
    <div className="nc-done-wrap">
      <div className={cx("nc-done", shell?.state === "error" && "is-error")}>
        <span className="nc-done-check">
          <Icon name={shell?.state === "error" ? "close" : "check"} size={11} />
        </span>
        <strong>{shell?.state === "error" ? "Stopped" : "Done"}</strong>
        <span className="nc-done-summary">{summary}</span>
      </div>
      {shell && (
        <div className="nc-terminal">
          <div className="nc-terminal-cmd">
            <span className="nc-prompt">$</span> {shell.command}
          </div>
          {shell.output.map((line, index) => (
            <div
              key={index}
              className={cx(
                "nc-terminal-line",
                /^\s*(PASS|✓|ok|Tests:|Test Suites:)/.test(line) && "is-pass",
                /^\s*(FAIL|✗|error|Error)/.test(line) && "is-fail",
              )}
            >
              {line || "\u00a0"}
            </div>
          ))}
        </div>
      )}
      {steps.length > 0 && (
        <div className="nc-step-summary">
          {steps.map((step) => (
            <span key={step.id} className="nc-step-chip" title={step.detail}>
              <Icon name={STEP_ICONS[step.kind] ?? "wrench"} size={10} />
              {STEP_NAMES[step.kind]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function NotchCoucou({
  agents,
  selectedId,
  onSelect,
  settings,
  characters,
  mood,
  eye,
  reaction,
  onPoke,
  onOpenLantas,
  onOpenTab,
  sections,
}: NotchCoucouProps) {
  const selected = useMemo(
    () => agents.find((agent) => agent.id === selectedId) ?? agents[0] ?? null,
    [agents, selectedId],
  );
  const [fileIndex, setFileIndex] = useState(0);

  useEffect(() => {
    setFileIndex(0);
  }, [selected?.id]);

  if (!selected) {
    return (
      <div className="nc-overview is-empty">
        <div className="nc-grid">
          <section className="nc-card nc-agent-card is-empty">
            <div className="nc-avatar-wrap is-large">
              {characters ? (
                <CoucouFace mood="curious" eye={eye} reaction={reaction} onClick={onPoke} />
              ) : (
                <BoringFace size={70} />
              )}
            </div>
            <div className="nc-empty-copy">
              <strong>No agents yet</strong>
              <p>Start a thread in Lantas. Its steps and changed files show here.</p>
              <button type="button" className="nc-btn" onClick={onOpenLantas}>
                Open Lantas
              </button>
            </div>
          </section>
          <section className="nc-card nc-pills-card">
            <div className="nc-pills-grid">
              {sections.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  className="nc-pill"
                  onClick={() => onOpenTab(section.id)}
                >
                  <span className="nc-pill-icon" style={{ background: section.tint }}>
                    <Icon name={section.icon} size={14} />
                  </span>
                  <span>{section.label}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    );
  }

  const files = selected.files ?? [];
  const steps = selected.steps ?? [];
  const shownSteps = selected.running ? steps.slice(0, 4) : steps;
  const doneCount = steps.filter((step) => step.state === "done").length;
  const total = steps.length + (selected.running ? 0 : 1);
  const label = selected.label ?? selected.agent;

  return (
    <div className="nc-overview">
      <div className="nc-grid">
        <section className="nc-card nc-agent-card">
          <div className="nc-avatar-wrap">
            {characters ? (
              <CoucouFace
                mood={selected.running ? "working" : "success"}
                eye={eye}
                reaction={reaction}
                onClick={onPoke}
              />
            ) : (
              <BoringFace size={64} />
            )}
            <span
              className={cx(
                "nc-avatar-dot",
                selected.running ? "is-live" : "is-done",
              )}
            />
          </div>
          <div className="nc-agent-main">
            <header className="nc-agent-head">
              <span className={cx("nc-dot", selected.running && "is-live")} />
              <strong className="nc-agent-title">{selected.title}</strong>
              <span className="nc-agent-label">{label}</span>
              {total > 0 && (
                <span className="nc-agent-count">
                  {doneCount + 1}/{steps.length + 1}
                </span>
              )}
            </header>
            <AgentBody agent={selected} />
            {selected.running && selected.preview && (
              <p className="nc-agent-foot">{selected.preview}</p>
            )}
          </div>
        </section>

        {files.length > 0 ? (
          <DiffCard
            files={files}
            active={fileIndex}
            onActive={setFileIndex}
            onOpenLantas={onOpenLantas}
            onOpenFile={() => onOpenLantas()}
          />
        ) : (
          <section className="nc-card nc-pills-card">
            <div className="nc-pills-grid">
              {sections.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  className="nc-pill"
                  onClick={() => onOpenTab(section.id)}
                >
                  <span className="nc-pill-icon" style={{ background: section.tint }}>
                    <Icon name={section.icon} size={14} />
                  </span>
                  <span>{section.label}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {agents.length > 1 && (
        <div className="nc-switcher" role="tablist" aria-label="Agent sessions">
          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              role="tab"
              aria-selected={agent.id === selected.id}
              className={cx("nc-agent-chip", agent.id === selected.id && "is-active")}
              onClick={() => onSelect(agent.id)}
              title={agent.title}
            >
              <span className={cx("nc-chip-dot", agent.running && "is-live")} />
              <span className="nc-chip-title">{agent.title}</span>
              <span className="nc-chip-agent">{agent.label ?? agent.agent}</span>
              {agent.running && <span className="nc-spin is-tiny" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
