import { motion } from "motion/react";
import { useStore } from "../lib/store";
import type { Mode } from "../lib/types";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import { Mascot } from "./Mascot";
import { liveMood } from "../lib/mascot";
import { UpdatePill } from "./UpdatePill";

interface TitleBarProps {
  title: string;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onOpenCli: () => void;
}

export function TitleBar({
  title,
  mode,
  onModeChange,
  onOpenPalette,
  onOpenSettings,
  onOpenCli,
}: TitleBarProps) {
  const { state, toggleSidebar, togglePanel, setSettings } = useStore();
  const nextTheme: "dark" | "pixel" | "light" =
    state.settings.theme === "dark" ? "pixel" : state.settings.theme === "pixel" ? "light" : "dark";
  const themeIcon = state.settings.theme === "light" ? "moon" : state.settings.theme === "pixel" ? "grid" : "sun";
  const last = state.sessions.find((session) => session.id === state.activeId)?.messages.at(-1);
  const mood = last?.streaming ? liveMood(last) : null;

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-left" data-tauri-drag-region>
        <Mascot
          expression={mood?.expression ?? "idle"}
          size={26}
          interactive={false}
          ambient={!mood}
          className="titlebar-mascot"
          label={`Lantas — ${mood?.label ?? "Idle"}`}
        />
        <span className="crumb-current">{title}</span>
        <UpdatePill />
      </div>

      <div className="mode-tabs" role="tablist" aria-label="Workspace mode">
        {(
          [
            { id: "chat", label: "Chat", icon: "message" },
            { id: "browser", label: "Browser", icon: "compass" },
          ] as Array<{ id: Mode; label: string; icon: "message" | "compass" }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={mode === item.id}
            className={cx("mode-tab", mode === item.id && "is-active")}
            onClick={() => onModeChange(item.id)}
          >
            {mode === item.id ? (
              <motion.span
                layoutId="mode-tab-pill"
                className="mode-tab-pill"
                transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.7 }}
                aria-hidden="true"
              />
            ) : null}
            <span className="mode-tab-icon">
              <Icon name={item.icon} size={14} />
            </span>
            <span className="mode-tab-label">{item.label}</span>
          </button>
        ))}
      </div>

      <div className="titlebar-right">
        <button
          className="icon-button"
          onClick={onOpenPalette}
          title="Command palette (⌘K)"
          aria-label="Command palette"
          type="button"
        >
          <Icon name="search" size={15} />
        </button>
        <button
          className="icon-button"
          onClick={onOpenCli}
          title="Open the Lantas CLI in Terminal"
          aria-label="Open the Lantas CLI in Terminal"
          type="button"
        >
          <Icon name="terminal" size={15} />
        </button>
        <button
          className="icon-button"
          onClick={() => setSettings({ theme: nextTheme })}
          title={`Theme: ${state.settings.theme} · switch to ${nextTheme}`}
          aria-label={`Theme: ${state.settings.theme} · switch to ${nextTheme}`}
          type="button"
        >
          <Icon name={themeIcon} size={15} />
        </button>
        <button
          className={`icon-button ${state.sidebarOpen ? "is-on" : ""}`}
          onClick={toggleSidebar}
          title="Toggle sidebar (⌘B)"
          aria-label="Toggle sidebar"
          type="button"
        >
          <Icon name="panelLeft" size={16} />
        </button>
        <button
          className={`icon-button ${state.panelOpen ? "is-on" : ""}`}
          onClick={togglePanel}
          title="Toggle context panel (⌘⇧B)"
          aria-label="Toggle context panel"
          type="button"
        >
          <Icon name="panelRight" size={16} />
        </button>
        <button
          className="icon-button"
          onClick={onOpenSettings}
          title="Settings (⌘,)"
          aria-label="Settings"
          type="button"
        >
          <Icon name="settings" size={16} />
        </button>
      </div>
    </header>
  );
}
