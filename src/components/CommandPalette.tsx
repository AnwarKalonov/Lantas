import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store";
import { searchSessions } from "../lib/chatSearch";
import type { ViewId } from "../lib/types";
import type { IconName } from "./Icons";
import type { SettingsTab } from "./SettingsModal";
import { CommandPalette as AuiCommandPalette, type PaletteCommand } from "./assistant-ui";

/**
 * Settings tabs the palette can jump to. The last few are added in 1.52.0;
 * keeping them as plain strings means an older SettingsModal without one of
 * these tabs still compiles, and the modal falls back to General.
 */
type PaletteTab = SettingsTab | "github" | "google" | "browser" | "keybinds";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onPrompt: (text: string) => void;
}

interface Item {
  id: string;
  group: string;
  title: string;
  hint?: string;
  /** Extra words that should find this row without showing in the title. */
  keywords?: string;
  /** One line of context, used for message matches inside chats. */
  snippet?: string;
  icon: IconName;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onOpenSettings,
  onPrompt,
}: CommandPaletteProps) {
  const {
    state,
    createSession,
    selectSession,
    toggleSidebar,
    togglePanel,
    setView,
    setMode,
    setSettings,
    notify,
  } = useStore();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  /** Every navigation goes to a real surface, never back to Home. */
  const openView = (view: ViewId) => {
    setMode("chat");
    setView(view);
  };
  const openSettingsTab = (tab: PaletteTab) => onOpenSettings(tab as SettingsTab);

  const actionItems = useMemo<Item[]>(() => {
    const actions: Item[] = [
      {
        id: "new",
        group: "Actions",
        title: "New chat",
        hint: "⌘N",
        keywords: "session thread conversation create",
        icon: "plus",
        run: () => createSession(),
      },
      {
        id: "theme",
        group: "Actions",
        title: `Switch theme (now ${state.settings.theme})`,
        hint: "Dark → Light",
        keywords: "appearance dark light mode",
        icon: state.settings.theme === "light" ? "moon" : "sun",
        run: () =>
          setSettings({
            theme:
              state.settings.theme === "dark"
                ? "light"
                : state.settings.theme === "light"
                  ? "dark"
                  : "light",
          }),
      },
      {
        id: "skills-nav",
        group: "Go to",
        title: "Open Skills",
        hint: "Skills page",
        keywords: "skills library plugins",
        icon: "book",
        run: () => openView("skills"),
      },
      {
        id: "clipboard-nav",
        group: "Go to",
        title: "Open Clipboard",
        hint: "Clipboard history",
        keywords: "clipboard copy history paste",
        icon: "copy",
        run: () => openView("clipboard"),
      },
      {
        id: "routines-nav",
        group: "Go to",
        title: "Open Routines",
        hint: "Scheduled tasks",
        keywords: "routines scheduled automations tasks",
        icon: "clock",
        run: () => openView("routines"),
      },
      {
        id: "integrations-nav",
        group: "Go to",
        title: "Open Integrations",
        hint: "Connected apps",
        keywords: "integrations apps composio gmail slack",
        icon: "plug",
        run: () => openView("integrations"),
      },
      {
        id: "safety-nav",
        group: "Go to",
        title: "Open Safety & Control",
        hint: "Permissions and approvals",
        keywords: "safety control permissions privacy approvals",
        icon: "shield",
        run: () => openView("safety"),
      },
      {
        id: "sidebar",
        group: "Actions",
        title: state.sidebarOpen ? "Hide sidebar" : "Show sidebar",
        hint: "⌘B",
        icon: "panelLeft",
        run: () => toggleSidebar(),
      },
      {
        id: "panel",
        group: "Actions",
        title: state.panelOpen ? "Hide context panel" : "Show context panel",
        hint: "⌘⇧B",
        icon: "panelRight",
        run: () => togglePanel(),
      },
    ];

    const settings: Item[] = [
      {
        id: "settings-general",
        group: "Settings",
        title: "Open settings",
        hint: "⌘,",
        keywords: "preferences general",
        icon: "settings",
        run: () => openSettingsTab("general"),
      },
      {
        id: "settings-github",
        group: "Settings",
        title: "Connect GitHub",
        hint: "Settings → GitHub",
        keywords: "github git token repo repository clone project sign in",
        icon: "branch",
        run: () => openSettingsTab("github"),
      },
      {
        id: "settings-google",
        group: "Settings",
        title: "Google account",
        hint: "Settings → Google",
        keywords: "google account sign in gmail calendars",
        icon: "key",
        run: () => openSettingsTab("google"),
      },
      {
        id: "settings-integrations",
        group: "Settings",
        title: "Integrations & Composio",
        hint: "Settings → Integrations",
        keywords: "integrations composio gmail connected apps",
        icon: "plug",
        run: () => openSettingsTab("integrations"),
      },
      {
        id: "settings-browser",
        group: "Settings",
        title: "Browser settings",
        hint: "Settings → Browser",
        keywords: "browser chrome extension obscura web engine",
        icon: "compass",
        run: () => openSettingsTab("browser"),
      },
      {
        id: "settings-keybinds",
        group: "Settings",
        title: "Customize keybinds",
        hint: "Settings → Keybinds",
        keywords: "keybinds shortcuts hotkeys keyboard keys accelerator edit lantas live",
        icon: "keyboard",
        run: () => openSettingsTab("keybinds"),
      },
      {
        id: "settings-live",
        group: "Settings",
        title: "Lantas Live settings",
        hint: "Settings → Lantas Live",
        keywords: "live voice push to talk shortcut wake word",
        icon: "mic",
        run: () => openSettingsTab("live"),
      },
      {
        id: "settings-voice",
        group: "Settings",
        title: "Voice settings",
        hint: "Settings → Voice",
        keywords: "voice speech talk speak",
        icon: "volume",
        run: () => openSettingsTab("voice"),
      },
      {
        id: "settings-notch",
        group: "Settings",
        title: "Notch settings",
        hint: "Settings → Notch",
        keywords: "notch bar top of screen helper",
        icon: "monitor",
        run: () => openSettingsTab("notch"),
      },
      {
        id: "settings-providers",
        group: "Settings",
        title: "Connect a model provider",
        hint: "Settings → Providers",
        keywords: "providers api key openai anthropic google model",
        icon: "key",
        run: () => openSettingsTab("providers"),
      },
      {
        id: "settings-permissions",
        group: "Settings",
        title: "Permissions",
        hint: "Settings → Permissions",
        keywords: "permissions access files terminal screen control",
        icon: "shield",
        run: () => openSettingsTab("permissions"),
      },
    ];

    const commands: Item[] = [
      {
        id: "c-init",
        group: "Commands",
        title: "/init",
        hint: "Write AGENTS.md",
        keywords: "init agents.md setup",
        icon: "file",
        run: () =>
          onPrompt(
            "Scan this repository and write an AGENTS.md covering architecture, commands and conventions.",
          ),
      },
      {
        id: "c-review",
        group: "Commands",
        title: "/review",
        hint: "Review the working tree",
        keywords: "review diff changes",
        icon: "diff",
        run: () =>
          onPrompt(
            "Review the uncommitted changes and flag anything that would break in production.",
          ),
      },
      {
        id: "c-fix",
        group: "Commands",
        title: "/fix",
        hint: "Reproduce and fix a failing check",
        keywords: "fix bug typecheck error",
        icon: "wrench",
        run: () => onPrompt("The typecheck is failing. Reproduce it, find the cause and fix it."),
      },
      {
        id: "c-compact",
        group: "Commands",
        title: "/compact",
        hint: "Free context",
        keywords: "compact summarize context",
        icon: "refresh",
        run: () => notify("Session compacted"),
      },
      {
        id: "c-clear",
        group: "Commands",
        title: "/clear",
        hint: "Start fresh",
        keywords: "clear reset new",
        icon: "close",
        run: () => createSession(),
      },
    ];
    return [...actions, ...settings, ...commands];
    // openView / openSettingsTab are recreated each render on purpose; their
    // dependencies (setters) are stable store callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.sidebarOpen,
    state.panelOpen,
    state.settings.theme,
    createSession,
    toggleSidebar,
    togglePanel,
    setSettings,
    notify,
    onPrompt,
    onOpenSettings,
  ]);

  // Chats: recent when idle, full-content ranked matches while typing.
  const sessionItems = useMemo<Item[]>(() => {
    const term = query.trim();
    if (!term) {
      return state.sessions.slice(0, 8).map((session) => ({
        id: `s-${session.id}`,
        group: "Chats",
        title: session.title,
        hint: session.branch,
        icon: "message" as IconName,
        run: () => {
          openView("chats");
          selectSession(session.id);
        },
      }));
    }
    return searchSessions(state.sessions, term, 14).map((hit) => {
      const session = hit.session;
      const where =
        hit.where === "title"
          ? "Title match"
          : hit.where === "project"
            ? "Project match"
            : hit.snippetRole === "user"
              ? "You said"
              : "In this chat";
      return {
        id: `s-${session.id}`,
        group: "Chats",
        title: session.title,
        hint: where,
        snippet: hit.snippet,
        icon: "message" as IconName,
        run: () => {
          openView("chats");
          selectSession(session.id);
        },
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.sessions, query, selectSession, setMode, setView]);

  const filteredActions = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return actionItems;
    const words = term.split(/\s+/).filter(Boolean);
    return actionItems.filter((item) => {
      const haystack = `${item.title} ${item.hint ?? ""} ${item.group} ${item.keywords ?? ""}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }, [actionItems, query]);

  const filtered = useMemo(() => {
    if (!query.trim()) {
      const sessions = sessionItems.filter((item) => item.group === "Chats");
      const rest = filteredActions;
      return [...rest.filter((item) => item.group !== "Commands"), ...sessions, ...rest.filter((item) => item.group === "Commands")];
    }
    // While searching, matching chats come first, then actions, then commands.
    const chats = sessionItems;
    const rest = filteredActions;
    const primary = rest.filter((item) => item.group !== "Commands");
    const commands = rest.filter((item) => item.group === "Commands");
    return [...chats, ...primary, ...commands];
  }, [filteredActions, sessionItems, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setIndex(0);
    const frame = requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => setIndex(0), [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const choose = (item: Item) => {
    onClose();
    item.run();
  };

  // The assistant-ui CommandPalette renders the search box and the grouped
  // list. Lantas still finds chats, messages and actions; every row that
  // matched through keywords carries the search term so the element keeps it.
  const commands: PaletteCommand[] = filtered.map((item) => {
    const term = query.trim();
    let label = item.snippet ? `${item.title} — ${item.snippet}` : item.title;
    if (term && !label.toLowerCase().includes(term.toLowerCase())) {
      label = `${label} · ${term}`;
    }
    return {
      id: item.id,
      label,
      group: item.group,
      keys: item.hint ? [item.hint] : [],
    };
  });
  const activeItem = filtered[Math.min(index, Math.max(0, filtered.length - 1))];
  const activeId = activeItem?.id ?? "";

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((value) => Math.min(value + 1, Math.max(0, filtered.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeItem) choose(activeItem);
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        ref={rootRef}
        className="palette palette-aui"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-label="Command palette"
      >
        <AuiCommandPalette
          commands={commands}
          query={query}
          activeId={activeId}
          onQueryChange={(next) => setQuery(next)}
          onActiveChange={(id) => {
            const at = filtered.findIndex((item) => item.id === id);
            if (at >= 0) setIndex(at);
          }}
          onRun={(id) => {
            const item = filtered.find((entry) => entry.id === id);
            if (item) choose(item);
          }}
        />
      </div>
    </div>
  );
}
