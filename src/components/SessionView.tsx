import { useEffect, useRef, useState } from "react";
import type { AgentId, Attachment, ProviderId, Session } from "../lib/types";
import { useStore } from "../lib/store";
import { AGENTS } from "../lib/data";
import { prettyModel } from "../lib/providers";
import { Composer } from "./Composer";
import type { CompareSetupProps } from "./CompareSetup";
import { Icon } from "./Icons";
import { Mascot } from "./Mascot";
import { Transcript } from "./Transcript";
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
  } = useStore();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [reaction, setReaction] = useState<{ expression: MascotExpression; label: string } | null>(
    null,
  );
  const agentName = AGENTS.find((item) => item.id === session.agent)?.name ?? "Agent";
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
        <span className="chat-sub">
          {agentName} · {prettyModel(session.model)}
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
