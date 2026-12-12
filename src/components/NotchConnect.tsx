import { useCallback, useEffect, useState } from "react";
import { inTauri, notchCliAgents, type NotchCliAgent } from "../lib/native";
import { mcpState, readNotchAppState, type NotchAppState } from "../lib/notchConnect";
import { shortcutLabel } from "../lib/notch";
import type { Settings } from "../lib/types";
import { Icon } from "./Icons";

/**
 * One pane that answers "what is Lantas doing, and what can it drive?".
 * Everything here is read from the real store or from the Mac itself; the
 * only rows that are not live are the ones the desktop build cannot answer.
 */
export function NotchConnect({
  settings,
  running,
  onOpenSettings,
  onOpenView,
}: {
  settings: Settings | null;
  running: number;
  onOpenSettings: (tab: string) => void;
  onOpenView: (view: "chats" | "skills" | "integrations") => void;
}) {
  const [state, setState] = useState<NotchAppState>(() => readNotchAppState());
  const [agents, setAgents] = useState<NotchCliAgent[]>([]);
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(async () => {
    setState(readNotchAppState());
    if (!inTauri()) {
      setAgents([]);
      return;
    }
    setChecking(true);
    try {
      setAgents(await notchCliAgents());
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const mcpOn = state.mcp.filter((server) => server.enabled && server.status === "connected").length;
  const skillsOn = state.skills.filter((skill) => skill.enabled).length;
  const shortcut = settings?.notch.shortcut ?? "";

  return (
    <div className="nn-connect">
      <div className="nn-connect-cols">
        <section className="nn-connect-col">
          <div className="nn-col-head">
            <span>Lantas</span>
            <span className="nn-col-count">{running > 0 ? `${running} live` : "idle"}</span>
          </div>
          <div className="nn-kv">
            <span>Model</span>
            <b title={state.model}>{state.model}</b>
          </div>
          <div className="nn-kv">
            <span>Provider</span>
            <b>{state.provider}</b>
          </div>
          <div className="nn-kv">
            <span>MCP</span>
            <b>
              {mcpOn}/{state.mcp.length} connected
            </b>
          </div>
          <div className="nn-kv">
            <span>Skills</span>
            <b>{skillsOn} on</b>
          </div>
          <div className="nn-kv">
            <span>Threads</span>
            <b>{state.sessions}</b>
          </div>
          <button type="button" className="nn-connect-btn" onClick={() => onOpenView("chats")}>
            Open Lantas
          </button>
        </section>

        <section className="nn-connect-col">
          <div className="nn-col-head">
            <span>Agents on this Mac</span>
            <button
              type="button"
              className="nn-col-icon"
              onClick={() => void refresh()}
              aria-label="Check again"
              title="Check again"
            >
              <Icon name="refresh" size={11} className={checking ? "nn-spin" : undefined} />
            </button>
          </div>
          {(agents.length ? agents : PLACEHOLDER).map((agent) => (
            <div className="nn-cli" key={agent.id}>
              <span className={agent.found ? "nn-cli-mark is-on" : "nn-cli-mark"}>
                <Icon name={agent.found ? "check" : "minus"} size={9} />
              </span>
              <span className="nn-cli-name">{agent.name}</span>
              <span className="nn-cli-meta" title={agent.path || undefined}>
                {agent.found ? agent.version || "Installed" : inTauri() ? "Not found" : "Mac app"}
              </span>
            </div>
          ))}
          <p className="nn-connect-note">
            Lantas runs these in the Agents tab, with the same tools and files.
          </p>
        </section>

        <section className="nn-connect-col">
          <div className="nn-col-head">
            <span>MCP servers</span>
            <button
              type="button"
              className="nn-col-icon"
              onClick={() => onOpenView("integrations")}
              aria-label="Open the MCP marketplace"
              title="Marketplace"
            >
              <Icon name="plus" size={11} />
            </button>
          </div>
          {state.mcp.length === 0 && <p className="nn-connect-empty">No servers yet.</p>}
          {state.mcp.slice(0, 3).map((server) => (
            <div className="nn-cli" key={server.id}>
              <span className="nn-cli-name">{server.name}</span>
              <span className="nn-cli-meta">{mcpState(server)}</span>
            </div>
          ))}
          {state.mcp.length > 3 && (
            <span className="nn-connect-more">+{state.mcp.length - 3} more</span>
          )}
          <button
            type="button"
            className="nn-connect-link"
            onClick={() => onOpenView("integrations")}
          >
            MCP marketplace
          </button>
          <button type="button" className="nn-connect-link" onClick={() => onOpenView("skills")}>
            Skills & plugins
          </button>
        </section>
      </div>

      <div className="nn-connect-foot">
        <span className="nn-connect-shortcut">
          {shortcut ? <kbd>{shortcutLabel(shortcut)}</kbd> : <kbd>Set a key</kbd>}
          <span>side chat</span>
        </span>
        <span className="nn-connect-actions">
          <button type="button" className="nn-connect-btn" onClick={() => onOpenSettings("notch")}>
            Notch settings
          </button>
          <button type="button" className="nn-connect-btn" onClick={() => onOpenSettings("general")}>
            Settings
          </button>
        </span>
      </div>
    </div>
  );
}

const PLACEHOLDER: NotchCliAgent[] = [
  { id: "claude", name: "Claude Code", found: false, version: "", path: "" },
  { id: "codex", name: "Codex", found: false, version: "", path: "" },
  { id: "antigravity", name: "Antigravity", found: false, version: "", path: "" },
  { id: "opencode", name: "OpenCode", found: false, version: "", path: "" },
];
