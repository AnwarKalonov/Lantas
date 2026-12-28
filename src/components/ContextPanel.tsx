import { useMemo, useState } from "react";
import type { Message, Session } from "../lib/types";
import { AGENTS, MCP_TEMPLATES } from "../lib/data";
import { getProvider, isConfigured, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import { cx, formatCost, formatTokens } from "../lib/util";
import { Icon } from "./Icons";
import { MessagePair, ScrollAnchor, type ScrollAnchorMessage } from "./assistant-ui";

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
  const [recapPaused, setRecapPaused] = useState(false);
  const [recapRun, setRecapRun] = useState(0);
  const textOf = (message: Message) =>
    message.parts
      .map((part) =>
        part.kind === "text" || part.kind === "note"
          ? part.text
          : part.kind === "tool"
            ? part.label
            : "",
      )
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  const recap = useMemo(() => {
    if (!session) return { user: "", reply: "", words: [] as string[], recent: [] as ScrollAnchorMessage[] };
    const messages = session.messages;
    let assistantIndex = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant" && textOf(messages[i])) {
        assistantIndex = i;
        break;
      }
    }
    let userText = "";
    const start = assistantIndex >= 0 ? assistantIndex - 1 : messages.length - 1;
    for (let i = start; i >= 0; i -= 1) {
      if (messages[i].role === "user" && textOf(messages[i])) {
        userText = textOf(messages[i]);
        break;
      }
    }
    const replyText = assistantIndex >= 0 ? textOf(messages[assistantIndex]) : "";
    const allWords = replyText.split(/\s+/).filter(Boolean);
    const words = allWords.length > 64 ? [...allWords.slice(0, 64), "…"] : allWords;
    const recent: ScrollAnchorMessage[] = messages.slice(-8).map((message) => ({
      role: message.role === "user" ? "user" : "assistant",
      text:
        textOf(message).slice(0, 140) || (message.role === "user" ? "(attachment)" : "(reply)"),
    }));
    return { user: userText.slice(0, 220), reply: replyText, words, recent };
    // textOf is a pure helper over session.messages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
              <section className="panel-section panel-recap">
                <h3>Recap</h3>
                {recap.words.length > 0 && recap.user ? (
                  <MessagePair
                    className="panel-recap-pair"
                    userMessage={recap.user}
                    words={recap.words}
                    visibleWords={recap.words.length}
                    streaming={false}
                    variant="bubble"
                    onCopy={() => {
                      navigator.clipboard?.writeText(recap.reply).catch(() => {});
                      notify("Reply copied");
                    }}
                  />
                ) : null}
                {recap.recent.length > 0 && (
                  <>
                    <ScrollAnchor
                      key={`${session.id}-${recap.recent.length}-${recapRun}`}
                      className="panel-recap-scroll"
                      messages={recap.recent}
                      paused={recapPaused}
                      onSettled={() => setRecapPaused(true)}
                    />
                    <button
                      type="button"
                      className="section-link panel-recap-toggle"
                      onClick={() => {
                        if (recapPaused) {
                          setRecapRun((value) => value + 1);
                          setRecapPaused(false);
                        } else {
                          setRecapPaused(true);
                        }
                      }}
                    >
                      {recapPaused ? "Replay recap" : "Pause recap"}
                    </button>
                  </>
                )}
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
              <h3>
                Todos
                <span className="section-count">
                  {todos.filter((todo) => todo.done).length}/{todos.length}
                </span>
              </h3>
              {todos.length > 0 && (
                <div className="todo-list">
                  {todos.map((todo) => (
                    <div className="todo-item" key={todo.id}>
                      <button
                        type="button"
                        className={cx("todo-row", todo.done && "is-done", todo.active && "is-active")}
                        onClick={() => toggleTodo(todo.id)}
                        aria-pressed={todo.done}
                      >
                        <span className="todo-box">
                          {todo.done ? <Icon name="check" size={11} /> : null}
                        </span>
                        <span className="todo-text">
                          {todo.text}
                          {todo.by === "ai" ? <span className="todo-by">AI</span> : null}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="todo-remove"
                        onClick={() => removeTodo(todo.id)}
                        aria-label={`Remove ${todo.text}`}
                        title="Remove task"
                      >
                        <Icon name="close" size={10} />
                      </button>
                    </div>
                  ))}
                </div>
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
        <div className="context-meter">
          <div className="context-meter-top">
            <span>Context</span>
            <span
              className="mono"
              title={
                session
                  ? `This context: ${formatTokens(usedTokens)}${session.usageEstimated ? " (estimated: the provider sent no usage)" : ""}${session.lastInputTokens !== undefined ? ` · input ${formatTokens(session.lastInputTokens)} · output ${formatTokens(session.lastOutputTokens ?? 0)}` : ""}`
                  : undefined
              }
            >
              {session
                ? `${formatTokens(usedTokens)} / ${formatTokens(session.contextWindow)}${session.usageEstimated ? " ≈" : ""}`
                : "—"}
            </span>
          </div>
          <div className="context-bar">
            <span style={{ width: `${Math.max(percent, 2)}%` }} />
          </div>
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
