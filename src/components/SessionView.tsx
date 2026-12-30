import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentId, Attachment, ProviderId, Session } from "../lib/types";
import { useStore } from "../lib/store";
import { AGENTS, PROVIDERS } from "../lib/data";
import { isConfigured, listModels, prettyModel } from "../lib/providers";
import { Composer } from "./Composer";
import type { CompareSetupProps } from "./CompareSetup";
import { Icon } from "./Icons";
import { Mascot } from "./Mascot";
import { Transcript } from "./Transcript";
import type { ContextSegment } from "./assistant-ui";
import {
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroups,
  ModelSelectorList,
  ModelSelectorRoot,
  ModelSelectorSearch,
  ModelSelectorTrigger,
} from "./assistant-ui/elements/model-selector";
import { contextSegmentsFor } from "../lib/context";
import { liveMood, settledMood, type MascotExpression } from "../lib/mascot";
import { cx } from "../lib/util";

interface SessionViewProps {
  session: Session;
  streaming: boolean;
  /** A follow-up waiting for this turn to finish. */
  queued?: string;
  onCancelQueued?: () => void;
  onSend: (
    text: string,
    attachments?: Attachment[],
    options?: { spoken?: boolean; voiceCall?: boolean },
  ) => void;
  onStop: () => void;
  onAgentChange: (agent: AgentId) => void;
  onModelChange: (provider: ProviderId, model: string) => void;
  onOpenProviders: () => void;
  onApprovePlan: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  onEditMessage?: (messageId: string, text: string) => void;
  onRetryMessage?: (messageId: string) => void;
  onDeleteMessage?: (messageId: string) => void;
  compare?: CompareSetupProps | null;
}

export function SessionView({
  session,
  streaming,
  queued,
  onCancelQueued,
  onSend,
  onStop,
  onAgentChange,
  onModelChange,
  onOpenProviders,
  onApprovePlan,
  onOpenFile,
  onEditMessage,
  onRetryMessage,
  onDeleteMessage,
  compare,
}: SessionViewProps) {
  const {
    renameSession,
    deleteSession,
    notify,
    staged,
    keepChange,
    discardChange,
    keepStaged,
    discardStaged,
    setSettings,
    state,
  } = useStore();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [reaction, setReaction] = useState<{ expression: MascotExpression; label: string } | null>(
    null,
  );
  const [modelQuery, setModelQuery] = useState("");
  const agentName = AGENTS.find((item) => item.id === session.agent)?.name ?? "Agent";
  const currentModelId = `${session.provider}/${session.model}`;
  // Only providers the user connected are listed. A provider without a key
  // adds just the model this thread already runs, so the trigger still
  // names it and the popover stays short.
  const modelOptions = useMemo(() => {
    const options: Array<{ id: string; name: string; description?: string; disabled?: boolean }> = [];
    for (const meta of PROVIDERS) {
      const config = state.settings.providers[meta.id];
      const connected = isConfigured(meta.id, config);
      if (!connected) {
        if (meta.id === session.provider) {
          options.push({
            id: currentModelId,
            name: prettyModel(session.model),
            description: meta.name,
            disabled: true,
          });
        }
        continue;
      }
      const list = config.models.length ? config.models : meta.models;
      for (const entry of list) {
        const id = `${meta.id}/${entry}`;
        if (options.some((option) => option.id === id)) continue;
        options.push({
          id,
          name: prettyModel(entry),
          description: meta.name,
        });
      }
    }
    if (!options.some((option) => option.id === currentModelId)) {
      options.unshift({ id: currentModelId, name: prettyModel(session.model), description: session.provider });
    }
    return options;
  }, [state.settings.providers, currentModelId, session.model, session.provider]);
  const modelGroups = useMemo(() => {
    const groups: Array<{ id: string; label: string; models: typeof modelOptions }> = [];
    for (const option of modelOptions) {
      const cut = option.id.indexOf("/");
      const providerId = cut > 0 ? option.id.slice(0, cut) : option.id;
      let group = groups.find((entry) => entry.id === providerId);
      if (!group) {
        group = {
          id: providerId,
          label: PROVIDERS.find((meta) => meta.id === providerId)?.name ?? providerId,
          models: [],
        };
        groups.push(group);
      }
      group.models.push(option);
    }
    return groups;
  }, [modelOptions]);
  const contextSegments = useMemo<ContextSegment[]>(
    () => (session ? contextSegmentsFor(session) : []),
    [session],
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const latestMessages = useRef(session.messages);
  latestMessages.current = session.messages;
  const wasStreaming = useRef(false);

  // Follow new output only while the reader is at the bottom. When scrolled up
  // to read, the thread stays put and a small button offers the way back.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stick.current) {
      el.scrollTop = el.scrollHeight;
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, [session.messages, session.id, streaming]);

  useEffect(() => {
    stick.current = true;
    setShowJump(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
      stick.current = near;
      if (near) setShowJump(false);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [session.id]);

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = true;
    setShowJump(false);
    const reduce = document.documentElement.classList.contains("reduce-motion");
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  };

  // Sending a message always returns to the bottom, even from far up the
  // thread, so the new turn and its reply appear in view.
  const sendFromComposer = (
    text: string,
    attachments?: Attachment[],
    options?: { spoken?: boolean; voiceCall?: boolean },
  ) => {
    stick.current = true;
    setShowJump(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    onSend(text, attachments, options);
  };

  useEffect(() => {
    if (!streaming) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onStop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [streaming, onStop]);

  // Ask connected providers with no saved model list for their real models
  // when the header picker opens (Ollama returns only installed models).
  useEffect(() => {
    if (!modelMenuOpen) return;
    const targets = PROVIDERS.filter((meta) => {
      const config = state.settings.providers[meta.id];
      if (!isConfigured(meta.id, config)) return false;
      return config.models.length === 0 || meta.id === "ollama" || meta.id === "lmstudio";
    });
    if (!targets.length) return;
    let alive = true;
    void Promise.all(
      targets.map(async (meta) => {
        const config = state.settings.providers[meta.id];
        try {
          const result = await listModels(meta.id, config);
          return result.ok ? { id: meta.id, models: result.models ?? [] } : null;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (!alive) return;
      const updates = found.filter(Boolean) as Array<{ id: ProviderId; models: string[] }>;
      if (!updates.length) return;
      const providers = { ...state.settings.providers };
      let changed = false;
      for (const update of updates) {
        const before = providers[update.id]?.models ?? [];
        if (before.length === update.models.length && before.every((item, index) => item === update.models[index])) {
          continue;
        }
        providers[update.id] = { ...providers[update.id], models: update.models };
        changed = true;
      }
      if (changed) setSettings({ providers });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelMenuOpen]);

  // The mascot celebrates, frowns or pauses for a moment when a turn stops,
  // then goes back to idling beside the thread.
  useEffect(() => {
    if (wasStreaming.current && !streaming) {
      const mood = settledMood(latestMessages.current.at(-1));
      setReaction(mood);
      wasStreaming.current = streaming;
      const timer = window.setTimeout(() => setReaction(null), 2800);
      return () => window.clearTimeout(timer);
    }
    wasStreaming.current = streaming;
  }, [streaming]);

  const live = liveMood(session.messages.at(-1));
  const mascotExpression: MascotExpression = streaming
    ? live.expression
    : reaction?.expression ?? (typing ? "input" : "idle");
  const mascotLabel = streaming
    ? live.label
    : reaction?.label ?? (typing ? "Listening" : "Lantas");
  const mascotBusy = streaming || Boolean(reaction) || typing;

  const commitRename = () => {
    if (draft.trim()) renameSession(session.id, draft);
    setEditing(false);
  };

  const keepOne = async (path: string) => {
    setBusyPath(path);
    const ok = await keepChange(path);
    setBusyPath(null);
    notify(ok ? `Kept ${path.split("/").pop()}` : `Could not write ${path}`, ok ? "default" : "error");
  };

  const keepAll = async () => {
    const count = await keepStaged();
    if (count) notify(`Kept ${count} file${count === 1 ? "" : "s"}`);
  };

  const discardAll = () => {
    const count = staged.length;
    discardStaged();
    if (count) notify(`Discarded ${count} change${count === 1 ? "" : "s"}`);
  };

  const copyTranscript = () => {
    const text = session.messages
      .map((message) => {
        const body = message.parts
          .map((part) => {
            if (part.kind === "text") return part.text;
            if (part.kind === "reasoning") return "";
            if (part.kind === "tool") return `[${part.tool}] ${part.label}`;
            if (part.kind === "diff") return `[diff] ${part.path} +${part.added} −${part.removed}`;
            if (part.kind === "shell") return `$ ${part.command}\n${part.output.join("\n")}`;
            if (part.kind === "artifact") return `[file] ${part.name} (${part.format})`;
            if (part.kind === "showcase") return `[shown] ${part.showcase.title}`;
            if (part.kind === "approval") return `[approval] ${part.label}`;
            return part.text;
          })
          .join("\n\n");
        return `${message.role === "user" ? "You" : "Lantas"}:\n${body}`;
      })
      .join("\n\n---\n\n");
    navigator.clipboard?.writeText(text).catch(() => {});
    notify("Transcript copied");
  };

  return (
    <section className="session chat">
      <header className="session-head chat-head">
        <div className="chat-heading">
        <button type="button" className="chat-project" onClick={() => setEditing(true)}>
          {editing ? (
            <input
              className="chat-title-input"
              value={draft}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitRename}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitRename();
                if (event.key === "Escape") setEditing(false);
              }}
            />
          ) : (
            <span className="chat-title" title="Click to rename">
              {session.title}
            </span>
          )}
        </button>
        <span className="chat-sub chat-sub-model">
          {agentName} ·
          <ModelSelectorRoot
            models={modelOptions}
            value={currentModelId}
            onOpenChange={(open) => {
              setModelMenuOpen(open);
              if (!open) setModelQuery("");
            }}
            onValueChange={(id) => {
              const cut = id.indexOf("/");
              if (cut <= 0) return;
              onModelChange(id.slice(0, cut) as ProviderId, id.slice(cut + 1));
            }}
          >
            <ModelSelectorTrigger variant="ghost" size="sm" className="aui-model-trigger" />
            <ModelSelectorContent align="start" searchable className="aui-model-content">
              <ModelSelectorSearch
                placeholder="Search models..."
                value={modelQuery}
                onValueChange={setModelQuery}
              />
              <ModelSelectorList>
                <ModelSelectorEmpty />
                <ModelSelectorGroups groups={modelGroups} query={modelQuery} />
              </ModelSelectorList>
            </ModelSelectorContent>
          </ModelSelectorRoot>
        </span>
        </div>

        <div className="session-actions chat-actions">
          <button
            type="button"
            className="icon-button"
            onClick={copyTranscript}
            title="Copy transcript"
            aria-label="Copy transcript"
          >
            <Icon name="copy" size={15} />
          </button>
          <button
            type="button"
            className="icon-button danger-hover"
            onClick={() => {
              deleteSession(session.id);
              notify("Thread deleted");
            }}
            title="Delete thread"
            aria-label="Delete thread"
          >
            <Icon name="trash" size={15} />
          </button>
        </div>
      </header>

      <Transcript
        session={session}
        scrollRef={scrollRef}
        onOpenFile={onOpenFile}
        staged={staged}
        onKeepChange={(path) => void keepOne(path)}
        onDiscardChange={discardChange}
        busyPath={busyPath}
        onEditMessage={onEditMessage}
        onRetryMessage={onRetryMessage}
        onDeleteMessage={onDeleteMessage}
        onFollowUp={(text) => sendFromComposer(text)}
        busy={streaming}
      />

      {staged.length > 0 && (
        <div className="chat-review" role="status">
          <span className="chat-review-dot" aria-hidden="true" />
          <span className="chat-review-label">
            {staged.length} file{staged.length === 1 ? "" : "s"} changed
          </span>
          <span className="chat-review-files" title={staged.map((change) => change.path).join("\n")}>
            {staged
              .slice(0, 2)
              .map((change) => change.path.split("/").pop())
              .join(", ")}
            {staged.length > 2 ? ` +${staged.length - 2}` : ""}
          </span>
          <span className="chat-review-spacer" />
          <button type="button" className="chat-review-discard" onClick={discardAll}>
            Discard all
          </button>
          <button type="button" className="chat-review-keep" onClick={() => void keepAll()}>
            Keep all
          </button>
        </div>
      )}

      {session.agent === "plan" &&
        !streaming &&
        session.messages.at(-1)?.role === "assistant" && (
          <div className="plan-approve" role="status">
            <span>Plan ready. Nothing has been changed.</span>
            <button type="button" className="button-primary small" onClick={onApprovePlan}>
              Approve and build
            </button>
          </div>
        )}

      <div className="composer-dock">
        {showJump && (
          <button
            type="button"
            className="chat-jump"
            onClick={jumpToLatest}
            aria-label="Jump to latest message"
          >
            <Icon name="chevronDown" size={13} />
            <span>{streaming ? "New reply" : "Jump to latest"}</span>
          </button>
        )}
        <div className={cx("chat-status", mascotBusy && "is-live")} role="status" aria-live="polite">
          <Mascot
            expression={mascotExpression}
            size={30}
            follow={false}
            label={`Lantas — ${mascotLabel}`}
          />
          <span className="chat-status-label">{mascotLabel}</span>
        </div>
        <Composer
          variant="session"
          agent={session.agent}
          provider={session.provider}
          model={session.model}
          streaming={streaming}
          queued={queued}
          onCancelQueued={onCancelQueued}
          contextUsed={session.tokens}
          contextWindow={session.contextWindow}
          contextSegments={contextSegments}
          onSend={sendFromComposer}
          onStop={onStop}
          onAgentChange={onAgentChange}
          onModelChange={onModelChange}
          onOpenProviders={onOpenProviders}
          onTyping={setTyping}
          compare={compare}
        />
      </div>
    </section>
  );
}
