import { useEffect, useState } from "react";
import type { ToolCall } from "../lib/tools";
import { brandFromText, type BrandId } from "../lib/brands";
import { composioBubble } from "../lib/notchApproval";
import { BrandMark } from "./BrandMark";
import { ComposioActionCard } from "./ComposioActionCard";
import { Icon, type IconName } from "./Icons";
import { cx } from "../lib/util";
import "../styles-approval.css";

/**
 * The permission card for one tool call, shown inside the chat thread as the
 * assistant reaches the step (and as a centred dialog when the request comes
 * from outside the thread).
 *
 * It reads like a sentence about the action: a mark for the tool, the
 * consequence in plain words, the exact command or change, then one quiet
 * choice and one primary button that names what will happen. "Always allow"
 * lives behind the small "Other options" control.
 */

interface Approval {
  call: ToolCall;
  resource: string;
  label: string;
}

export type ApprovalState = "pending" | "allowed" | "declined" | "error";

const TOOL_NAMES: Record<string, string> = {
  integrations: "Connected app",
  terminal: "Terminal",
  cli: "CLI-Anything",
  git: "Git",
  preview: "Preview",
  browser: "Browser",
  write: "File change",
  edit: "File change",
  read: "Workspace file",
  grep: "Workspace search",
  computer: "Computer control",
  screen: "Screen",
  app_bridge: "App bridge",
};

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
  computer: "cursor",
  screen: "screen",
  app_bridge: "layers",
};

const APP_NAMES: Record<BrandId, string> = {
  gmail: "Gmail",
  drive: "Google Drive",
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  github: "GitHub",
  figma: "Figma",
  vercel: "Vercel",
  browser: "the browser",
};

function actionOf(approval: Approval): string {
  return String(approval.call.args.action ?? approval.resource.split(" ")[0] ?? "").toLowerCase();
}

function pathOf(approval: Approval): string {
  return String(
    approval.call.args.path ?? approval.call.args.file_path ?? approval.resource ?? "",
  ).trim();
}

function fileName(approval: Approval): string {
  const path = pathOf(approval);
  return path.split("/").pop() || path || "this file";
}

function commandOf(approval: Approval): string {
  return String(approval.call.args.command ?? approval.call.args.cmd ?? "").trim();
}

function cwdOf(approval: Approval): string {
  const raw = String(
    approval.call.args.cwd ?? approval.call.args.workdir ?? approval.call.args.working_dir ?? "",
  ).trim();
  return raw || "";
}

function appOf(approval: Approval): string {
  const brand = brandFromText(
    approval.label,
    String(approval.call.args.toolkit ?? ""),
    String(approval.call.args.slug ?? ""),
    String(approval.call.args.query ?? ""),
  );
  return brand ? APP_NAMES[brand] : "";
}

function titleOf(approval: Approval): string {
  switch (approval.call.name) {
    case "write":
    case "edit":
      return `Keep changes to ${fileName(approval)}?`;
    case "terminal":
    case "cli":
      return "Run this command?";
    case "git": {
      const action = actionOf(approval);
      if (action === "push") return "Push this branch?";
      if (action === "pull") return "Pull the latest changes?";
      if (action === "commit") return "Commit these changes?";
      return "Run this git command?";
    }
    case "preview":
      return actionOf(approval) === "start" ? "Run this app?" : "Open this preview?";
    case "computer":
      return "Let Lantas control this Mac?";
    case "screen":
      return "Act on your screen?";
    case "browser":
      return "Allow this action?";
    case "desktop": {
      const title = String(approval.call.args.title ?? "").trim();
      return title || "Allow this desktop step?";
    }
    case "integrations": {
      const app = appOf(approval);
      switch (actionOf(approval)) {
        case "inbox":
          return "Read your inbox?";
        case "search_email":
          return "Search your email?";
        case "run":
          return app ? `Use ${app}?` : "Run this connected app?";
        case "tools":
          return app ? `Look up ${app} tools?` : "Look up connected app tools?";
        default:
          return "Use a connected app?";
      }
    }
    default:
      return "Allow this action?";
  }
}

function subtitleOf(approval: Approval): string {
  switch (approval.call.name) {
    case "terminal":
      return "Runs this command on your Mac and returns its real output.";
    case "cli":
      return "Runs a command-line app on your Mac and returns its output.";
    case "git":
      return "Runs in the open repository. Nothing is forced or reset.";
    case "preview":
      return actionOf(approval) === "start"
        ? "Starts the dev server and opens it in Lantas' browser panel. The process keeps running after this turn."
        : "Opens the address in Lantas' browser panel.";
    case "computer":
      return "Moves the real pointer and types in the app in front. You can stop it at any time.";
    case "screen":
      return "Acts on your Mac's screen with the real pointer and keyboard.";
    case "browser":
      return "Acts on the page in Lantas Browser. You can take control at any time.";
    case "desktop":
      return String(approval.call.args.detail ?? approval.label);
    case "write":
    case "edit":
      return "Nothing is written until you keep it. Discard restores the file.";
    case "integrations": {
      const app = appOf(approval);
      if (actionOf(approval) === "inbox") {
        const query = String(approval.call.args.query ?? "").trim();
        return query
          ? `Looks for “${query}” in your inbox.`
          : "Looks through your inbox and returns a summary.";
      }
      return app
        ? `Lantas will use ${app} for this step. You can revoke it in Integrations.`
        : "Lantas will use a connected app for this step.";
    }
    default:
      return approval.label;
  }
}

function primaryLabel(approval: Approval): string {
  switch (approval.call.name) {
    case "write":
    case "edit":
      return "Keep changes";
    case "terminal":
    case "cli":
      return "Run command";
    case "git":
      return actionOf(approval) === "push" ? "Push branch" : "Run git";
    case "preview":
      return actionOf(approval) === "start" ? "Run and open" : "Open preview";
    case "computer":
    case "screen":
      return "Allow control";
    case "browser":
      return "Allow action";
    case "desktop":
      return "Allow step";
    case "read":
    case "grep":
      return "Allow read";
    case "integrations": {
      const app = appOf(approval);
      return app && actionOf(approval) === "run" ? `Allow ${app}` : "Allow";
    }
    default:
      return "Allow";
  }
}

function declineLabel(approval: Approval): string {
  return approval.call.name === "write" || approval.call.name === "edit"
    ? "Discard changes"
    : "Deny";
}

/** SLACK_SEND_MESSAGE → “Send message”, with the app prefix removed. */
function prettySlug(slug: string): string {
  const cleaned = slug
    .replace(/^(gmail|google_drive|googledrive|slack|linear|notion|github|figma)_/i, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return cleaned ? `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}` : "Run a tool";
}

function appAction(approval: Approval): string {
  switch (actionOf(approval)) {
    case "inbox":
      return "Read your inbox";
    case "search_email":
      return "Search your email";
    case "tools":
      return "List the available tools";
    case "apps":
      return "List your connected apps";
    case "run":
      return prettySlug(String(approval.call.args.slug ?? ""));
    default:
      return approval.label || "Use this app";
  }
}

function Preview({ approval }: { approval: Approval }) {
  const command = commandOf(approval);
  const cwd = cwdOf(approval);
  const diff = String(approval.call.args.diff ?? "").trim();
  const path = pathOf(approval);
  const action = String(approval.call.args.action ?? "").trim();
  const fields = Object.entries(approval.call.args ?? {}).filter(
    ([key]) =>
      ![
        "command",
        "cmd",
        "cwd",
        "workdir",
        "working_dir",
        "diff",
        "path",
        "file_path",
        "action",
        "slug",
        "toolkit",
      ].includes(key),
  );

  if (approval.call.name === "integrations") {
    const brand = brandFromText(
      approval.label,
      String(approval.call.args.toolkit ?? ""),
      String(approval.call.args.slug ?? ""),
    );
    return (
      <div className="lc-perm-app">
        <span aria-hidden="true">
          {brand ? <BrandMark id={brand} size={20} /> : <Icon name="plug" size={16} />}
        </span>
        <span className="lc-perm-app-copy">
          <span className="lc-perm-app-name">{appOf(approval) || TOOL_NAMES.integrations}</span>
          <span className="lc-perm-app-action">{appAction(approval)}</span>
        </span>
      </div>
    );
  }

  if ((approval.call.name === "terminal" || approval.call.name === "cli") && command) {
    return (
      <div className="lc-term">
        <div className="lc-term-head">
          <span>{approval.call.name === "cli" ? "CLI-Anything" : "Terminal"}</span>
          {cwd ? (
            <span className="lc-term-cwd" title={cwd}>
              {cwd.replace(/^\/Users\/[^/]+/, "~")}
            </span>
          ) : null}
        </div>
        <div className="lc-term-code">
          <span className="lc-term-prompt" aria-hidden="true">
            $
          </span>
          <code>{command}</code>
        </div>
      </div>
    );
  }

  if (approval.call.name === "git" && command) {
    return (
      <div className="lc-term">
        <div className="lc-term-head">
          <span>Git</span>
          {cwd ? (
            <span className="lc-term-cwd" title={cwd}>
              {cwd.replace(/^\/Users\/[^/]+/, "~")}
            </span>
          ) : null}
        </div>
        <div className="lc-term-code">
          <span className="lc-term-prompt" aria-hidden="true">
            git
          </span>
          <code>{command}</code>
        </div>
      </div>
    );
  }

  if ((approval.call.name === "write" || approval.call.name === "edit") && (diff || path)) {
    return (
      <div>
        <div className="lc-perm-file">
          <Icon name="file" size={13} />
          <span title={path}>{path || TOOL_NAMES[approval.call.name]}</span>
        </div>
        {diff ? (
          <pre className="lc-diff" style={{ marginTop: 8 }}>
            {diff
              .slice(0, 2_400)
              .split("\n")
              .map((line, index) => (
                <span
                  key={index}
                  className={
                    line.startsWith("+") && !line.startsWith("+++")
                      ? "is-add"
                      : line.startsWith("-") && !line.startsWith("---")
                        ? "is-del"
                        : line.startsWith("@@")
                          ? "is-hunk"
                          : undefined
                  }
                >
                  {line || " "}
                </span>
              ))}
          </pre>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      {path ? (
        <div className="lc-perm-file">
          <Icon name={TOOL_ICONS[approval.call.name] ?? "file"} size={13} />
          <span title={path}>{path}</span>
        </div>
      ) : null}
      {action ? (
        <div className="lc-perm-kv" style={{ marginTop: path ? 8 : 0 }}>
          <div>
            <dt>Action</dt>
            <dd>{action.replace(/[_-]+/g, " ")}</dd>
          </div>
          {fields.slice(0, 4).map(([key, value]) => (
            <div key={key}>
              <dt>{key.replace(/[_-]+/g, " ")}</dt>
              <dd title={String(value)}>{String(value).slice(0, 60)}</dd>
            </div>
          ))}
        </div>
      ) : fields.length ? (
        <dl className="lc-perm-kv">
          {fields.slice(0, 5).map(([key, value]) => (
            <div key={key}>
              <dt>{key.replace(/[_-]+/g, " ")}</dt>
              <dd title={String(value)}>{String(value).slice(0, 60)}</dd>
            </div>
          ))}
        </dl>
      ) : !path ? (
        <div className="lc-perm-file">
          <span title={approval.resource}>{approval.resource || approval.label}</span>
        </div>
      ) : null}
    </div>
  );
}

function kindLabel(approval: Approval): string {
  if (approval.call.name === "terminal" || approval.call.name === "cli") return "Run a command";
  if (approval.call.name === "write" || approval.call.name === "edit") return "Change a file";
  if (approval.call.name === "computer" || approval.call.name === "screen") return "Computer use";
  if (approval.call.name === "git") return "Git";
  if (approval.call.name === "integrations") return "Connected app";
  return TOOL_NAMES[approval.call.name] ?? "Permission";
}

export function ApprovalCard({
  approval,
  onSettle,
  inline = false,
  state = "pending",
}: {
  approval: Approval;
  /** `editedFields` carries changed Composio bubble fields back to the call. */
  onSettle: (allowed: boolean, remember?: boolean, editedFields?: Record<string, string>) => void;
  /** Render inside the chat thread instead of as a centred dialog. */
  inline?: boolean;
  /** After the answer the card stays in the thread, marked allowed or declined. */
  state?: ApprovalState;
}) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const pending = state === "pending";

  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onSettle(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSettle, pending]);

  // A connected-app action (Composio) gets its own prepared-message card:
  // the app mark, the message fields, Send and Edit.
  const bubble = composioBubble(approval.call, approval.label);
  if (bubble) {
    const card = (
      <ComposioActionCard
        bubble={bubble}
        inline={inline}
        state={state === "allowed" ? "allowed" : state === "declined" ? "declined" : state === "error" ? "error" : "pending"}
        onSend={(edited) => onSettle(true, false, edited)}
        onDecline={() => onSettle(false)}
      />
    );
    if (inline) return card;
    return (
      <div className="lc-perm-overlay" onMouseDown={() => onSettle(false)}>
        {card}
      </div>
    );
  }

  const brand = brandFromText(
    approval.label,
    String(approval.call.args.toolkit ?? ""),
    String(approval.call.args.slug ?? ""),
    String(approval.call.args.query ?? ""),
  );
  const icon = TOOL_ICONS[approval.call.name] ?? "shield";
  const canRemember = !["read", "grep"].includes(approval.call.name);
  const app = appOf(approval);
  const isShell = approval.call.name === "terminal" || approval.call.name === "cli";

  const card = (
    <section
      className={cx("lc-perm", inline && "is-inline", !pending && "is-settled")}
      role={inline ? "group" : "dialog"}
      aria-modal={inline ? undefined : "true"}
      aria-label={titleOf(approval)}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header className="lc-perm-head">
        <span
          className={cx("lc-perm-mark", isShell && "is-terminal", brand && "has-brand")}
          aria-hidden="true"
        >
          {brand ? <BrandMark id={brand} size={22} /> : <Icon name={icon} size={17} />}
        </span>
        <div className="lc-perm-heading">
          <span className="lc-perm-kicker">{kindLabel(approval)}</span>
          <h2 className="lc-perm-title">{titleOf(approval)}</h2>
          <p className="lc-perm-sub">{subtitleOf(approval)}</p>
        </div>
        {pending ? (
          <button
            type="button"
            className="lc-perm-close"
            onClick={() => onSettle(false)}
            aria-label="Close"
            title="Close"
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}
      </header>

      <div className="lc-perm-body">
        <Preview approval={approval} />
      </div>

      {pending ? (
        <footer className="lc-perm-foot">
          {canRemember ? (
            <div className="lc-perm-more-wrap">
              <button
                type="button"
                className={cx("lc-perm-more", optionsOpen && "is-open")}
                onClick={() => setOptionsOpen((value) => !value)}
                aria-expanded={optionsOpen}
              >
                Other options
                <Icon name="chevronDown" size={10} />
              </button>
              {optionsOpen && (
                <div className="lc-perm-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => onSettle(true, true)}>
                    <Icon name="check" size={13} />
                    <span>
                      <strong>Always allow{app ? ` ${app}` : isShell ? " these commands" : ""}</strong>
                      <small>
                        Runs this action without asking. You can change it in Settings →
                        Permissions.
                      </small>
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <span className="lc-perm-hint">Esc to close</span>
          )}
          <span className="lc-perm-spacer" />
          <button type="button" className="lc-perm-btn" onClick={() => onSettle(false)}>
            {declineLabel(approval)}
          </button>
          <button
            type="button"
            className="lc-perm-btn is-primary"
            onClick={() => onSettle(true)}
            autoFocus
          >
            {primaryLabel(approval)}
            {isShell ? <span className="lc-perm-key">⏎</span> : <Icon name="chevronRight" size={13} />}
          </button>
        </footer>
      ) : (
        <footer className="lc-perm-foot">
          <span
            className={cx(
              "lc-perm-state",
              state === "allowed" && "is-allowed",
              state === "declined" && "is-declined",
              state === "error" && "is-error",
            )}
          >
            <Icon name={state === "declined" ? "close" : state === "error" ? "alert" : "check"} size={13} />
            {state === "allowed"
              ? `${primaryLabel(approval)} — allowed`
              : state === "error"
                ? "That step failed"
                : "Not allowed"}
          </span>
          <span className="lc-perm-spacer" />
          {isShell && commandOf(approval) ? (
            <span className="lc-perm-hint" title={commandOf(approval)}>
              {commandOf(approval).slice(0, 42)}
              {commandOf(approval).length > 42 ? "…" : ""}
            </span>
          ) : null}
        </footer>
      )}
    </section>
  );

  if (inline) return card;
  return (
    <div className="lc-perm-overlay" onMouseDown={() => onSettle(false)}>
      {card}
    </div>
  );
}
