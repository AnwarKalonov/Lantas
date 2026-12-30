import { useMemo, useState } from "react";
import type { Session } from "../lib/types";
import { AGENTS, MCP_TEMPLATES } from "../lib/data";
import { getProvider, isConfigured, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import { cx, formatCost, formatTokens } from "../lib/util";
import { Icon } from "./Icons";
import { TodoList } from "./assistant-ui";

export function ContextPanelContent({
  session,
  onOpenSettings,
  onOpenFile,
}: {
  session: Session | null;
  onOpenSettings: () => void;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const { state, setSettings, updateSession, updateMcp, setView, notify } = useStore();
  const settings = state.settings;
  const agent = session ? AGENTS.find((item) => item.id === session.agent) : null;
  const provider = session ? getProvider(session.provider) : null;
  const [todoDraft, setTodoDraft] = useState("");
  // The meter shows what the context window holds right now: the last
  // request's real prompt + completion tokens. Older builds divided the
  // thread's lifetime token total by the window, which was always wrong.
  const usedTokens = session ? (session.contextTokens ?? session.tokens) : 0;
  const percent = session
    ? Math.min(100, Math.round((usedTokens / Math.max(1, session.contextWindow)) * 100))
    : 0;
  const skillsOn = state.skills.filter((skill) => skill.enabled).length;
  const workspaceFiles = state.workspace.filter((file) => !file.dir);
  const todos = session?.todos ?? [];
  const files = session?.files ?? [];
  // One short overview of the thread: the latest ask, the latest reply and a
  // few counts. The full timeline lives in the chat itself, not here.
  const overview = useMemo(() => {
    if (!session) return { text: "", meta: "" };
    const say = (message: Session["messages"][number]) =>
      message.parts
        .filter((part): part is Extract<typeof part, { kind: "text" }> => part.kind === "text")
        .map((part) => part.text)
        .join(" ")
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
    const clip = (text: string, max: number) =>
      text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
    const asks = session.messages.filter((message) => message.role === "user" && say(message));
    const replies = session.messages.filter(
      (message) => message.role === "assistant" && say(message),
    );
    const ask = asks.length ? say(asks[asks.length - 1]) : "";
    const reply = replies.length ? say(replies[replies.length - 1]) : "";
    const text =
      ask && reply
        ? `You asked “${clip(ask, 110)}”. Lantas replied: “${clip(reply, 170)}”`
        : ask
          ? `You asked “${clip(ask, 170)}”.`
          : reply
            ? `Lantas said: “${clip(reply, 190)}”`
            : "No messages yet.";
    const sessionTodos = session.todos ?? [];
    const openTodos = sessionTodos.filter((todo) => !todo.done).length;
    const changed = (session.files ?? []).length;
    const used = session.contextTokens ?? session.tokens;
    const share = Math.min(100, Math.round((used / Math.max(1, session.contextWindow)) * 100));
    const meta = `${session.messages.length} message${session.messages.length === 1 ? "" : "s"} · ${openTodos} open task${openTodos === 1 ? "" : "s"} · ${changed} file${changed === 1 ? "" : "s"} changed · ${share}% context used`;
    return { text, meta };
  }, [session]);

  const toggleTodo = (todoId: string) => {
    if (!session) return;
    updateSession(session.id, (current) => ({
      ...current,
      todos: (current.todos ?? []).map((todo) =>
        todo.id === todoId ? { ...todo, done: !todo.done, active: false } : todo,
      ),
    }));
  };

  const addTodo = () => {
    const text = todoDraft.trim();
    if (!session || !text) return;
    updateSession(session.id, (current) => ({
      ...current,
      todos: [
        ...(current.todos ?? []),
        {
          id: `todo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          text: text.slice(0, 240),
          done: false,
          by: "user" as const,
        },
      ],
    }));
    setTodoDraft("");
  };

  const removeTodo = (todoId: string) => {
    if (!session) return;
    updateSession(session.id, (current) => ({
      ...current,
      todos: (current.todos ?? []).filter((todo) => todo.id !== todoId),
    }));
  };

  return (
    <>
      <div className="panel-scroll">
        {session ? (
          <>
            <section className="panel-section">
              <h3>Session</h3>
              <div className="kv">
                <span className="kv-key">Agent</span>
                <span className="kv-val">
                  {agent?.name}
                  {agent?.readOnly && <span className="kv-tag">read-only</span>}
                </span>
              </div>
              <div className="kv">
                <span className="kv-key">Model</span>
                <span className="kv-val">
                  {prettyModel(session.model)}
                  {!isConfigured(session.provider, settings.providers[session.provider]) && (
                    <span className="kv-tag">offline</span>
                  )}
                </span>
              </div>
              <div className="kv">
                <span className="kv-key">Provider</span>
                <span className="kv-val">{provider?.name}</span>
              </div>
              <div className="kv">
                <span className="kv-key">Branch</span>
                <span className="kv-val mono">{session.branch}</span>
              </div>
              <div className="kv">
                <span className="kv-key">Folder</span>
                <span className="kv-val mono ellipsis" title={session.cwd}>
                  {session.cwd}
                </span>
              </div>
            </section>

            {session.messages.length > 0 && (
              <section className="panel-section panel-overview">
                <h3>Overview</h3>
                <p className="panel-overview-text">{overview.text}</p>
                <p className="panel-overview-meta">{overview.meta}</p>
              </section>
            )}

            <section className="panel-section">
              <h3>Capabilities</h3>
              <button
                type="button"
                className="cap-row"
                onClick={() => setSettings({ fileAccess: !settings.fileAccess })}
              >
                <span className="cap-icon">
                  <Icon name="folder" size={14} />
                </span>
                <span className="cap-text">
                  <span className="cap-title">Files</span>
                  <span className="cap-sub">Reads the open folder</span>
                </span>
                <span className={cx("cap-state", settings.fileAccess && "is-on")}>
                  {settings.fileAccess ? "on" : "off"}
                </span>
              </button>
              <button
                type="button"
                className="cap-row"
                onClick={() => setSettings({ terminalAccess: !settings.terminalAccess })}
              >
                <span className="cap-icon">
                  <Icon name="terminal" size={14} />
                </span>
                <span className="cap-text">
                  <span className="cap-title">Commands</span>
                  <span className="cap-sub">Runs in that folder</span>
                </span>
                <span className={cx("cap-state", settings.terminalAccess && "is-on")}>
                  {settings.terminalAccess ? "on" : "off"}
                </span>
              </button>
              <button
                type="button"
                className="cap-row"
                onClick={() => setSettings({ screenAccess: !settings.screenAccess })}
              >
                <span className="cap-icon">
                  <Icon name="screen" size={14} />
                </span>
                <span className="cap-text">
                  <span className="cap-title">Screen</span>
                  <span className="cap-sub">Frontmost window</span>
                </span>
                <span className={cx("cap-state", settings.screenAccess && "is-on")}>
                  {settings.screenAccess ? "on" : "off"}
                </span>
              </button>
              <button
                type="button"
                className="cap-row"
                onClick={() => setSettings({ computerControl: !settings.computerControl })}
              >
                <span className="cap-icon">
                  <Icon name="cursor" size={14} />
                </span>
                <span className="cap-text">
                  <span className="cap-title">Control</span>
                  <span className="cap-sub">Pointer and keyboard</span>
                </span>
                <span className={cx("cap-state", settings.computerControl && "is-warn")}>
                  {settings.computerControl ? "on" : "off"}
                </span>
              </button>
              <button
                type="button"
                className="cap-row"
                onClick={() =>
                  setSettings({
                    permissionMode: settings.permissionMode === "auto" ? "ask" : "auto",
                  })
                }
              >
                <span className="cap-icon">
                  <Icon name="shield" size={14} />
                </span>
                <span className="cap-text">
                  <span className="cap-title">Approvals</span>
                  <span className="cap-sub">
                    {settings.permissionMode === "auto" ? "Auto-approve edits" : "Ask before edits"}
                  </span>
                </span>
                <span className="cap-state is-neutral">
                  {settings.permissionMode === "auto" ? "auto" : "ask"}
                </span>
              </button>
            </section>

            <section className="panel-section">
              <h3>Todos</h3>
              {todos.length > 0 && (
                <TodoList
                  className="panel-todos"
                  title="Shared tasks"
                  maxVisible={8}
                  items={todos.map((todo) => ({
                    id: todo.id,
                    text: todo.text,
                    status: todo.done
                      ? ("done" as const)
                      : todo.active
                        ? ("active" as const)
                        : ("pending" as const),
                    description: todo.by === "ai" ? "Added by Lantas" : undefined,
                  }))}
                  onToggle={(item) => toggleTodo(item.id)}
                  onRemove={(item) => removeTodo(item.id)}
                />
              )}
              <form
                className="todo-add"
                onSubmit={(event) => {
                  event.preventDefault();
                  addTodo();
                }}
              >
                <input
                  value={todoDraft}
                  onChange={(event) => setTodoDraft(event.target.value)}
                  placeholder="Add a task for you or Lantas"
                  aria-label="Add a task"
                  maxLength={240}
                />
                <button type="submit" disabled={!todoDraft.trim()} aria-label="Add task" title="Add task">
                  <Icon name="plus" size={12} />
                </button>
              </form>
              {todos.length === 0 && (
                <p className="panel-empty-meta">
                  Ask Lantas for a checklist, or add a task here. Both of you see the same list.
                </p>
              )}
            </section>

            {files.length > 0 && (
              <section className="panel-section">
                <h3>Changed files</h3>
                <div className="file-list">
                  {files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className="file-row"
                      onClick={() =>
                        onOpenFile
                          ? onOpenFile(file.path)
                          : notify(`${file.path} · +${file.added} −${file.removed}`)
                      }
                    >
                      <Icon name="file" size={13} />
                      <span className="file-path">{file.path}</span>
                      <span className="file-stats">
                        <span className="diff-add">+{file.added}</span>
                        <span className="diff-del">−{file.removed}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : (
          <section className="panel-section panel-empty">
            <span className="panel-empty-icon">
              <Icon name="compass" size={18} />
            </span>
            <p>Start a session to see live context here</p>
            <span className="panel-empty-meta">
              {skillsOn} skills on · {state.mcpServers.filter((server) => server.enabled).length} integrations
            </span>
          </section>
        )}

        <section className="panel-section">
          <h3>
            Skills
            <button type="button" className="section-link" onClick={() => setView("skills")}>
              Manage
            </button>
          </h3>
          <div className="skill-mini-list">
            {state.skills.slice(0, 4).map((skill) => (
              <div className="skill-mini" key={skill.id}>
                <span className={cx("mini-dot", skill.enabled && "is-on")} />
                <span className="mono">{skill.name}</span>
                <span className="skill-mini-state">{skill.enabled ? "on" : "off"}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel-section">
          <h3>
            MCP and apps
            <button type="button" className="section-link" onClick={() => setView("integrations")}>
              Manage
            </button>
          </h3>
          <div className="mcp-list">
            {state.mcpServers.map((server) => (
              <button
                key={server.id}
                type="button"
                className="mcp-row"
                onClick={() => updateMcp(server.id, { enabled: !server.enabled })}
              >
                <span
                  className={cx(
                    "mcp-dot",
                    server.status === "connected" && "is-ok",
                    server.status === "error" && "is-err",
                    server.status === "untested" && "is-idle",
                  )}
                />
                <span className="mcp-name mono">{server.name}</span>
                <span className="mcp-detail">{server.enabled ? server.transport : "off"}</span>
              </button>
            ))}
            {state.mcpServers.length === 0 && (
              <button type="button" className="text-button" onClick={() => setView("integrations")}>
                Add an MCP server from {MCP_TEMPLATES.length} templates
              </button>
            )}
          </div>
        </section>

        <section className="panel-section">
          <h3>
            Files
            <button type="button" className="section-link" onClick={() => setView("chats")}>
              Open
            </button>
          </h3>
          {workspaceFiles.length > 0 ? (
            <div className="workspace-list">
              {workspaceFiles.slice(0, 6).map((file) => (
                <button
                  className="workspace-row"
                  key={file.id}
                  type="button"
                  onClick={() =>
                    onOpenFile
                      ? onOpenFile(file.path)
                      : notify(`${file.path} · ${Math.max(1, Math.round(file.size / 1024))} KB`)
                  }
                >
                  <Icon name="file" size={12} />
                  <span>{file.path}</span>
                </button>
              ))}
              {workspaceFiles.length > 6 && (
                <p className="panel-empty-meta">+{workspaceFiles.length - 6} more</p>
              )}
            </div>
          ) : (
            <p className="panel-empty-meta">No folder open. Pick one in the Code tab.</p>
          )}
        </section>
      </div>

      <div className="panel-foot">
        <div className="context-meter" tabIndex={0} aria-describedby="context-usage-note">
          <div className="context-meter-top">
            <span>Context</span>
            <span className="mono">
              {session
                ? `${formatTokens(usedTokens)} / ${formatTokens(session.contextWindow)}${session.usageEstimated ? " ≈" : ""}`
                : "—"}
            </span>
          </div>
          <div className="context-bar">
            <span style={{ width: `${Math.max(percent, 2)}%` }} />
          </div>
          <p className="context-bar-note" id="context-usage-note" role="tooltip">
            {session
              ? `This chat uses ${formatTokens(usedTokens)} of its ${formatTokens(session.contextWindow)} token context window (${percent}%). ${formatTokens(session.tokens)} tokens spent in this chat so far${session.usageEstimated ? "; the provider sent no usage, so this is an estimate" : ""}.`
              : "Start a chat to see how much of its context window is used."}
          </p>
        </div>
        <div className="panel-foot-meta">
          <span>
            {session
              ? `${percent}% of context · ${formatTokens(session.tokens)} spent in this chat`
              : "idle"}
          </span>
          <button type="button" className="section-link" onClick={onOpenSettings}>
            {session ? formatCost(session.cost) : "Providers"}
          </button>
        </div>
      </div>
    </>
  );
}

/** The old Context panel, kept for direct use; the Workbench shows the body in a tab. */
export function ContextPanel({
  session,
  onOpenSettings,
  onOpenFile,
}: {
  session: Session | null;
  onOpenSettings: () => void;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  const { togglePanel } = useStore();
  return (
    <aside className="context-panel">
      <div className="panel-head">
        <span className="panel-title">Context</span>
        <button
          className="icon-button"
          type="button"
          onClick={togglePanel}
          aria-label="Hide context panel"
          title="Hide panel (⌘⇧B)"
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <ContextPanelContent session={session} onOpenSettings={onOpenSettings} onOpenFile={onOpenFile} />
    </aside>
  );
}
