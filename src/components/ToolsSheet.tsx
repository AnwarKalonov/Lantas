import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Routine } from "../lib/routines";
import { ClipboardView } from "./ClipboardView";
import { ComposioPanel } from "./ComposioPanel";
import { GitHubPanel } from "./GitHubPanel";
import { GooglePanel } from "./GooglePanel";
import { Icon, type IconName } from "./Icons";
import { McpManager } from "./McpManager";
import { RoutinesView } from "./RoutinesView";
import { SafetyView } from "./SafetyView";
import { SkillsView } from "./SkillsView";

export type ToolsSection = "routines" | "github" | "skills" | "apps" | "clipboard" | "safety";

/** Open the Tools sheet from anywhere: `lantas:open-tools` with `{ section? }`. */
export const TOOLS_EVENT = "lantas:open-tools";

interface SectionMeta {
  id: ToolsSection;
  label: string;
  icon: IconName;
  blurb: string;
  asks?: Array<{ label: string; text: string }>;
}

const SECTIONS: SectionMeta[] = [
  {
    id: "routines",
    label: "Routines",
    icon: "clock",
    blurb:
      "Lantas can run a prompt for you on a schedule: a morning brief, a Monday review, a check on a repo. Ask for one in chat, or edit them here.",
    asks: [
      {
        label: "Morning brief every day at 9:00",
        text: "Create a routine called Morning brief that runs every day at 9:00. It should check my unread email and today's calendar, then give me a short summary.",
      },
      {
        label: "Weekly review on Mondays",
        text: "Create a routine called Weekly review that runs every Monday at 9:00. It should review the git changes in my open project and list what needs attention this week.",
      },
    ],
  },
  {
    id: "github",
    label: "GitHub",
    icon: "branch",
    blurb:
      "Connect your GitHub account once. Then just ask Lantas to clone a repo, fix an issue, or change code. It commits to a lantas/ branch and opens a pull request for you to review. Every write asks first.",
    asks: [
      {
        label: "Fix a GitHub issue",
        text: "Show my open GitHub issues. Pick the most important bug, clone or open the repo, fix it, run the project's checks, push a lantas/ branch and open a pull request.",
      },
      {
        label: "Review my open project",
        text: "Check the git status and diff of my open project, review the changes for bugs, then commit and push them to a lantas/ branch and open a pull request.",
      },
    ],
  },
  {
    id: "skills",
    label: "Skills",
    icon: "book",
    blurb:
      "Skills are instructions Lantas loads when a task matches. Ask in chat, like “use the slides skill”, or turn them on and off here.",
    asks: [
      {
        label: "What skills should I use for my work?",
        text: "Look at my open project and my enabled skills. Tell me which skills fit this kind of work and turn on any that clearly help.",
      },
    ],
  },
  {
    id: "apps",
    label: "Apps",
    icon: "plug",
    blurb:
      "Connect the apps you already use: mail, chat, docs and code through Composio and Google, plus MCP servers for extra tools the model can call.",
    asks: [
      {
        label: "What is in my inbox?",
        text: "Check my connected inbox and give me a short summary of what needs a reply today.",
      },
    ],
  },
  {
    id: "clipboard",
    label: "Clipboard",
    icon: "copy",
    blurb:
      "What you copy is saved here on this Mac. Search it, pin what you use often, and ask Lantas to reuse it in a file or message.",
  },
  {
    id: "safety",
    label: "Safety",
    icon: "shield",
    blurb:
      "Undo history, approvals and privacy in one place. Time travel puts files, settings and edits back to how they were before a change.",
  },
];

export function ToolsSheet({
  running,
  onRunNow,
  onOpenSession,
}: {
  /** Routine ids with a turn in flight right now. */
  running: Record<string, boolean>;
  onRunNow: (routine: Routine) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<ToolsSection>("routines");
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: ToolsSection }>).detail;
      if (detail?.section && SECTIONS.some((item) => item.id === detail.section)) {
        setSection(detail.section);
      }
      setOpen(true);
    };
    window.addEventListener(TOOLS_EVENT, onOpen);
    return () => window.removeEventListener(TOOLS_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const active = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];

  const ask = (text: string) => {
    setOpen(false);
    // Let the sheet unmount first, then hand the prompt to the main composer.
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("lantas:prompt", { detail: { text } }));
    }, 70);
  };

  const body = () => {
    switch (section) {
      case "routines":
        return (
          <div className="tools-embed">
            <RoutinesView
              running={running}
              onRunNow={(routine) => {
                setOpen(false);
                onRunNow(routine);
              }}
              onOpenSession={(sessionId) => {
                setOpen(false);
                onOpenSession(sessionId);
              }}
            />
          </div>
        );
      case "github":
        return (
          <div className="tools-embed">
            <GitHubPanel />
          </div>
        );
      case "skills":
        return (
          <div className="tools-embed">
            <SkillsView />
          </div>
        );
      case "apps":
        return (
          <div className="tools-embed tools-apps">
            <section className="tools-block">
              <div className="tools-block-head">
                <h3>MCP servers</h3>
                <span>Tools the model can call</span>
              </div>
              <McpManager compact />
            </section>
            <section className="tools-block">
              <div className="tools-block-head">
                <h3>Apps</h3>
                <span>Mail, chat, docs and code</span>
              </div>
              <ComposioPanel />
              <GooglePanel />
            </section>
          </div>
        );
      case "clipboard":
        return (
          <div className="tools-embed">
            <ClipboardView />
          </div>
        );
      case "safety":
        return (
          <div className="tools-embed">
            <SafetyView />
          </div>
        );
      default:
        return null;
    }
  };

  return createPortal(
    <div
      className="tools-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        ref={panelRef}
        className="tools-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Tools"
        tabIndex={-1}
      >
        <aside className="tools-nav" aria-label="Tool sections">
          <div className="tools-nav-head">
            <span className="tools-nav-mark">
              <Icon name="wrench" size={14} />
            </span>
            <div>
              <strong>Tools</strong>
              <span>Ask in chat, or set up here</span>
            </div>
          </div>
          <nav className="tools-nav-list">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tools-nav-item${item.id === section ? " is-active" : ""}`}
                onClick={() => setSection(item.id)}
              >
                <Icon name={item.icon} size={15} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          <p className="tools-nav-note">
            Most of these take one sentence in chat. Try “remind me every Friday at 4 to write my
            update” or “fix issue 12 and open a pull request”.
          </p>
        </aside>

        <section className="tools-main">
          <header className="tools-main-head">
            <div>
              <h2>{active.label}</h2>
              <p>{active.blurb}</p>
            </div>
            <button
              type="button"
              className="tools-close"
              onClick={() => setOpen(false)}
              aria-label="Close tools"
              title="Close (Esc)"
            >
              <Icon name="close" size={16} />
            </button>
          </header>

          {active.asks && active.asks.length > 0 && (
            <div className="tools-asks">
              <span className="tools-asks-label">Ask Lantas</span>
              {active.asks.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="tools-ask"
                  onClick={() => ask(item.text)}
                  title={item.text}
                >
                  <Icon name="sparkle" size={12} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="tools-body">{body()}</div>
        </section>
      </div>
    </div>,
    document.body,
  );
}
