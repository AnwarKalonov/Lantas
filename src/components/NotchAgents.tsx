import { useState } from "react";
import type { NotchAgent } from "../lib/notch";
import { timeAgo } from "../lib/notch";
import type { Settings } from "../lib/types";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

interface NotchAgentsProps {
  agents: NotchAgent[];
  running: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenLantas: () => void;
  settings: Settings | null;
}

export function NotchAgents({
  agents,
  running,
  selectedId,
  onSelect,
  onOpenLantas,
  settings,
}: NotchAgentsProps) {
  const [scope, setScope] = useState<"all" | "running">("all");
  const visible = scope === "running" ? agents.filter((agent) => agent.running) : agents;
  const selected =
    agents.find((agent) => agent.id === selectedId) ?? visible[0] ?? agents[0] ?? null;

  return (
    <div className="nn-agents-pane">
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="bot" size={12} />
          {running > 0 ? `${running} running` : "Agents"}
        </span>
        <div className="nn-pane-actions">
          <div className="nn-mini-segment" role="group" aria-label="Agent scope">
            <button
              type="button"
              className={cx(scope === "all" && "is-active")}
              onClick={() => setScope("all")}
            >
              All
            </button>
            <button
              type="button"
              className={cx(scope === "running" && "is-active")}
              onClick={() => setScope("running")}
            >
              Running
            </button>
          </div>
          <button type="button" className="nn-round is-small" onClick={onOpenLantas} aria-label="Open Lantas" title="Open Lantas">
            <Icon name="external" size={11} />
          </button>
        </div>
      </header>

      {agents.length === 0 ? (
        <div className="nn-agents-empty">
          <NotchCharacter settings={settings} mood="curious" size={52} />
          <strong>No agents yet</strong>
          <p>Start a task in Lantas. It shows here while it runs.</p>
          <button type="button" className="nn-btn is-primary" onClick={onOpenLantas}>
            Open Lantas
          </button>
        </div>
      ) : (
        <div className="nn-agents-body">
          <div className="nn-agent-rail">
            {visible.length === 0 ? (
              <div className="nn-rail-empty">
                <span>Nothing running.</span>
                <button type="button" className="nn-text-btn" onClick={() => setScope("all")}>
                  Show all
                </button>
              </div>
            ) : (
              visible.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className={cx("nn-agent-item", selected?.id === agent.id && "is-active")}
                  onClick={() => onSelect(agent.id)}
                  title={agent.title}
                >
                  <span className={cx("nn-agent-avatar", agent.running && "is-running")}>
                    {agent.agent.slice(0, 1)}
                  </span>
                  <span className="nn-agent-item-main">
                    <span className="nn-agent-item-title">{agent.title}</span>
                    <span className="nn-agent-item-meta">
                      {agent.running ? "Working now" : timeAgo(agent.updated)}
                      {agent.todosTotal > 0 && ` · ${agent.todosDone}/${agent.todosTotal}`}
                      {(agent.added > 0 || agent.removed > 0) &&
                        ` · +${agent.added} −${agent.removed}`}
                    </span>
                  </span>
                  <span className={cx("nn-agent-item-dot", agent.running && "is-running")} />
                </button>
              ))
            )}
          </div>

          {selected ? (
            <div className="nn-agent-detail">
              <div className="nn-detail-top">
                <span className={cx("nn-agent-dot", selected.running && "is-running")} />
                <span className={selected.running ? "is-live" : undefined}>
                  {selected.running ? "Working now" : "Idle"}
                </span>
                <span className="nn-detail-sep">·</span>
                <span>{selected.agent}</span>
                <span className="nn-detail-model">{modelName(selected.model)}</span>
              </div>
              <h3>{selected.title}</h3>
              <p className="nn-detail-preview">
                {selected.preview || "No messages in this thread yet."}
              </p>
              {selected.todosTotal > 0 && (
                <div className="nn-detail-steps">
                  <div>
                    <span>Steps</span>
                    <span>
                      {selected.todosDone}/{selected.todosTotal}
                    </span>
                  </div>
                  <div className="nn-meter">
                    <span
                      style={{
                        width: `${(selected.todosDone / selected.todosTotal) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              )}
              <div className="nn-detail-meta">
                <div>
                  <span>Messages</span>
                  <strong>{selected.messages}</strong>
                </div>
                <div>
                  <span>Changes</span>
                  <strong>
                    <span className="nn-diff-add">+{selected.added}</span>{" "}
                    <span className="nn-diff-del">−{selected.removed}</span>
                  </strong>
                </div>
                <div>
                  <span>Provider</span>
                  <strong>{selected.provider}</strong>
                </div>
              </div>
            </div>
          ) : (
            <div className="nn-agent-detail is-empty">
              <Icon name="bot" size={22} />
              <span>Pick a thread</span>
            </div>
          )}
        </div>
      )}

    </div>
  );
}

function modelName(model: string): string {
  return model.split("/").pop() ?? model;
}
