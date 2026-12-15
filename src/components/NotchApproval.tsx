import { useEffect, useMemo, useState } from "react";
import type { NotchApproval, NotchQuestion } from "../lib/notchBridge";
import type { UserAskField } from "../lib/userAsk";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";

/**
 * The two cards Coucou shows in the notch: a permission waiting for Allow or
 * Deny, and a question waiting for an answer. They are drawn here, in the
 * notch, so the main window never has to steal focus while an agent works.
 */

const TOOL_ICONS: Record<string, IconName> = {
  integrations: "plug",
  terminal: "terminal",
  cli: "terminal",
  git: "branch",
  preview: "compass",
  browser: "compass",
  write: "doc",
  edit: "wrench",
  read: "file",
  grep: "search",
};

function base(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function titleOf(approval: NotchApproval): string {
  const name = approval.call.name;
  const path = String(approval.call.args.path ?? approval.call.args.file_path ?? approval.resource);
  if (name === "write" || name === "edit") return `Keep changes to ${base(path)}?`;
  if (name === "terminal") return "Run this command?";
  if (name === "git") return "Run this git command?";
  if (name === "preview") return "Open this preview?";
  if (name === "integrations") return "Use a connected app?";
  if (name === "browser") return "Allow this browser action?";
  return "Allow this action?";
}

function allowLabel(name: string): string {
  if (name === "write" || name === "edit") return "Keep changes";
  if (name === "terminal") return "Run command";
  if (name === "git") return "Run git";
  if (name === "preview") return "Open";
  return "Allow";
}

function denyLabel(name: string): string {
  return name === "write" || name === "edit" ? "Discard" : "Deny";
}

function previewOf(approval: NotchApproval): string {
  const command = String(approval.call.args.command ?? "").trim();
  if (command) return command;
  const path = String(approval.call.args.path ?? approval.call.args.file_path ?? "").trim();
  if (path) return path;
  return approval.resource || approval.label;
}

export function NotchApprovalCard({
  approval,
  onDecide,
}: {
  approval: NotchApproval;
  onDecide: (allowed: boolean, remember?: boolean) => void;
}) {
  const [more, setMore] = useState(false);
  const icon = TOOL_ICONS[approval.call.name] ?? "shield";
  const canRemember = !["read", "grep"].includes(approval.call.name);
  const preview = previewOf(approval);
  const long = preview.length > 46;

  useEffect(() => setMore(false), [approval.id]);

  return (
    <div className="nn-card" role="dialog" aria-label="Permission request">
      <div className="nn-card-head">
        <span className="nn-card-icon" aria-hidden="true">
          <Icon name={icon} size={14} />
        </span>
        <div className="nn-card-heading">
          <span className="nn-card-kicker">Permission</span>
          <strong className="nn-card-title">{titleOf(approval)}</strong>
        </div>
        <span className="nn-card-count">1</span>
      </div>

      <div className={cx("nn-card-preview", long && "is-long")}>
        <code>{preview}</code>
      </div>

      <div className="nn-card-foot">
        {canRemember ? (
          <div className="nn-card-more">
            <button
              type="button"
              className="nn-text-btn"
              onClick={() => setMore((value) => !value)}
              aria-expanded={more}
            >
              Always allow
              <Icon name="chevronDown" size={10} className={cx(more && "is-flipped")} />
            </button>
            {more && (
              <button type="button" className="nn-text-btn is-strong" onClick={() => onDecide(true, true)}>
                Yes, stop asking for this
              </button>
            )}
          </div>
        ) : (
          <span className="nn-card-hint">Esc folds it away</span>
        )}
        <span className="nn-card-spacer" />
        <button type="button" className="nn-btn" onClick={() => onDecide(false)}>
          {denyLabel(approval.call.name)}
        </button>
        <button type="button" className="nn-btn is-primary" onClick={() => onDecide(true)} autoFocus>
          {allowLabel(approval.call.name)}
        </button>
      </div>
    </div>
  );
}

function fieldInput(field: UserAskField, value: string, onChange: (next: string) => void) {
  if (field.type === "select" && field.options?.length) {
    return (
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Choose…</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === "textarea") {
    return <textarea rows={2} value={value} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} />;
  }
  return (
    <input
      type={field.type === "password" ? "password" : field.type ?? "text"}
      value={value}
      placeholder={field.placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function NotchQuestionCard({
  request,
  onAnswer,
}: {
  request: NotchQuestion;
  onAnswer: (answer: string, skip?: boolean) => void;
}) {
  const { ask } = request;
  const fields = useMemo(() => ask.fields ?? [], [ask.fields]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    setValues({});
    setPicked([]);
  }, [ask.id]);

  const options = ask.options ?? [];
  const needsField = fields.some((field) => !field.optional) && fields.some((field) => !values[field.label]?.trim());
  const chosen = ask.multiple ? picked : picked.slice(0, 1);
  const canSend = chosen.length > 0 || fields.some((field) => values[field.label]?.trim());

  const toggle = (option: string) => {
    setPicked((current) => {
      if (!ask.multiple) return current.includes(option) ? [] : [option];
      return current.includes(option) ? current.filter((entry) => entry !== option) : [...current, option];
    });
  };

  const send = () => {
    const parts: string[] = [];
    if (chosen.length > 0) parts.push(chosen.join(", "));
    for (const field of fields) {
      const value = values[field.label]?.trim();
      if (value) parts.push(`${field.label}: ${value}`);
    }
    if (parts.length > 0) onAnswer(parts.join("\n"));
  };

  return (
    <div className="nn-card is-question" role="dialog" aria-label="Question">
      <div className="nn-card-head">
        <span className="nn-card-icon" aria-hidden="true">
          <Icon name="sparkle" size={14} />
        </span>
        <div className="nn-card-heading">
          <span className="nn-card-kicker">Question</span>
          <strong className="nn-card-title">{ask.question}</strong>
        </div>
      </div>

      {options.length > 0 && (
        <div className="nn-card-options" role="group" aria-label="Answers">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              className={cx("nn-card-option", picked.includes(option) && "is-picked")}
              onClick={() => toggle(option)}
              aria-pressed={picked.includes(option)}
            >
              <span className="nn-card-check" aria-hidden="true">
                {picked.includes(option) && <Icon name="check" size={10} />}
              </span>
              {option}
            </button>
          ))}
        </div>
      )}

      {fields.length > 0 && (
        <div className="nn-card-fields">
          {fields.map((field) => (
            <label key={field.label} className="nn-card-field">
              <span>{field.label}</span>
              {fieldInput(field, values[field.label] ?? "", (next) =>
                setValues((current) => ({ ...current, [field.label]: next })),
              )}
            </label>
          ))}
        </div>
      )}

      <div className="nn-card-foot">
        <button type="button" className="nn-text-btn" onClick={() => onAnswer("", true)}>
          Skip
        </button>
        <span className="nn-card-spacer" />
        <button type="button" className="nn-btn is-primary" onClick={send} disabled={!canSend || needsField}>
          Answer
        </button>
      </div>
    </div>
  );
}
