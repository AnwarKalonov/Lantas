import { useEffect, useMemo, useRef, useState } from "react";
import { inTauri, notchChatHide, notchFocusMain } from "../lib/native";
import {
  DEMO_AGENTS,
  NOTCH_BUS,
  NOTCH_CHAT_KEY,
  readSettings,
  readStoredAgents,
  type NotchAgent,
  type NotchChatMessage,
} from "../lib/notch";
import { getProvider, isConfigured, prettyModel, streamChat, type ChatTurn } from "../lib/providers";
import { resolveTaskModel } from "../lib/taskModels";
import type { Settings } from "../lib/types";
import { instantAnswer } from "../lib/instant";
import { cx, uid } from "../lib/util";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

const SYSTEM = [
  "You are Lantas, a calm, sharp assistant living in the macOS notch.",
  "The user opened you from a small bar at the top of the screen, over whatever they were doing.",
  "Be direct and concise. Prefer a short answer over a long one; expand only when asked.",
  "You can only see this conversation and the short list of Lantas threads given below.",
  "You cannot see the user's screen, files, or clipboard unless they paste them.",
].join(" ");

function loadChat(): NotchChatMessage[] {
  try {
    const raw = localStorage.getItem(NOTCH_CHAT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as NotchChatMessage[];
    return Array.isArray(parsed)
      ? parsed.filter((message) => message && typeof message.text === "string").slice(-40)
      : [];
  } catch {
    return [];
  }
}

function newId(prefix: string): string {
  try {
    return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    return uid(prefix);
  }
}

function TextBlock({ text }: { text: string }) {
  const pieces = text.split("```");
  return (
    <>
      {pieces.map((piece, index) =>
        index % 2 === 1 ? (
          <pre className="notch-chat-code" key={index}>
            <code>{piece.replace(/^[a-zA-Z0-9+#-]*\n/, "")}</code>
          </pre>
        ) : piece ? (
          <span className="notch-chat-text" key={index}>
            {piece}
          </span>
        ) : null,
      )}
    </>
  );
}

interface NotchChatProps {
  /** "window" is its own panel; "pane" lives inside the notch deck. */
  variant?: "window" | "pane";
  onClose?: () => void;
}

export function NotchChat({ variant = "window", onClose }: NotchChatProps = {}) {
  const native = inTauri();
  const pane = variant === "pane";
  const [settings, setSettings] = useState<Settings | null>(() => readSettings());
  const [messages, setMessages] = useState<NotchChatMessage[]>(loadChat);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [agents, setAgents] = useState<NotchAgent[]>(() => {
    const stored = readStoredAgents();
    if (stored.length > 0) return stored;
    return inTauri() ? [] : DEMO_AGENTS;
  });
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const taskChoice = settings ? resolveTaskModel(settings, "notch") : null;
  const provider = taskChoice?.provider ?? settings?.defaultProvider ?? "anthropic";
  const meta = getProvider(provider);
  const config = settings?.providers?.[provider];
  const model = taskChoice?.model || settings?.defaultModel || meta.models[0] || "claude-opus-4-5";
  const ready = Boolean(settings && config && isConfigured(provider, config));
  const configuredAny = Boolean(
    settings &&
      Object.entries(settings.providers).some(([id, entry]) =>
        isConfigured(id as keyof Settings["providers"], entry),
      ),
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "lantas.app.v2") setSettings(readSettings());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const next = readStoredAgents();
    if (next.length > 0 || native) setAgents(next);
  }, [native]);

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const bus = new BroadcastChannel(NOTCH_BUS);
    bus.onmessage = (event: MessageEvent<{ type?: string; agents?: NotchAgent[] }>) => {
      if (event.data?.type === "agents" && Array.isArray(event.data.agents)) {
        setAgents(event.data.agents);
      }
    };
    return () => bus.close();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, streaming]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    // Inside the notch the parent owns Escape, so it can close the chat first
    // and the panel second. A separate window closes itself.
    if (pane) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !streaming) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, pane]);

  useEffect(() => {
    const save = window.setTimeout(() => {
      try {
        localStorage.setItem(NOTCH_CHAT_KEY, JSON.stringify(messages.slice(-40)));
      } catch {
        /* ignore a full store */
      }
    }, 350);
    return () => window.clearTimeout(save);
  }, [messages]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const context = useMemo(() => {
    if (agents.length === 0) return "No Lantas threads are open right now.";
    return `Recent Lantas threads: ${agents
      .slice(0, 5)
      .map((agent) => `${agent.title} (${agent.agent}${agent.running ? ", running" : ""})`)
      .join("; ")}.`;
  }, [agents]);

  const close = () => {
    if (onClose) {
      onClose();
      return;
    }
    if (native) void notchChatHide();
    else window.location.href = "/";
  };

  const reset = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages([]);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "22px";
    inputRef.current?.focus();
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || streaming) return;
    // Time, date and day questions answer at once, even with no provider set.
    const instant = instantAnswer(question);
    if (instant) {
      setMessages((current) => [
        ...current,
        { id: newId("u"), role: "user", text: question },
        { id: newId("a"), role: "assistant", text: instant },
      ]);
      setDraft("");
      if (inputRef.current) inputRef.current.style.height = "22px";
      return;
    }
    if (!ready) return;
    const history: ChatTurn[] = messages
      .filter((message) => message.text.trim().length > 0)
      .map((message) => ({ role: message.role, content: message.text }));
    const userMessage: NotchChatMessage = {
      id: newId("u"),
      role: "user",
      text: question,
    };
    const answerId = newId("a");
    const answer: NotchChatMessage = { id: answerId, role: "assistant", text: "" };
    setMessages((current) => [...current, userMessage, answer]);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "22px";
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat({
        provider,
        config: config!,
        model,
        system: `${SYSTEM}\n\n${context}`,
        messages: [...history, { role: "user", content: question }],
        signal: controller.signal,
        onDelta: (delta) =>
          setMessages((current) =>
            current.map((message) =>
              message.id === answerId ? { ...message, text: message.text + delta } : message,
            ),
          ),
      });
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        const detail = error instanceof Error ? error.message : String(error);
        setMessages((current) =>
          current.map((message) =>
            message.id === answerId
              ? {
                  ...message,
                  text:
                    message.text ||
                    `I couldn't reach ${meta.name}. ${detail}`,
                }
              : message,
          ),
        );
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      setMessages((current) =>
        current.filter((message) => message.role === "user" || message.text.trim().length > 0),
      );
    }
  };

  const suggestions = [
    agents.length > 0
      ? `What are my agents working on?`
      : "What can you do from the notch?",
    "Draft a short reply to a message",
    "Help me think through a small task",
  ];

  return (
    <div className={cx("notch-chat", pane && "is-pane", !native && "is-demo")}>
      <div className="notch-chat-panel">
        <header className="notch-chat-head" data-tauri-drag-region={pane ? undefined : ""}>
          <span className="notch-chat-identity">
            <span className="notch-mark" aria-hidden="true">
              <Icon name="sparkle" size={11} />
            </span>
            <span className="notch-chat-name">Lantas</span>
            <span className="notch-chat-pill">{pane ? "Chat" : "Notch"}</span>
            {!native && <span className="notch-chat-pill notch-chat-preview">Preview</span>}
          </span>
          <span className="notch-chat-head-actions">
            <span className="notch-chat-model" title={`${meta.name} · ${model}`}>
              {prettyModel(model)}
            </span>
            <button
              type="button"
              className="notch-chat-icon"
              onClick={reset}
              aria-label="New chat"
              title="New chat"
            >
              <Icon name="plus" size={14} />
            </button>
            <button
              type="button"
              className="notch-chat-icon"
              onClick={close}
              aria-label="Close chat"
              title="Close"
            >
              <Icon name="close" size={14} />
            </button>
          </span>
        </header>

        <div className="notch-chat-scroll">
          {messages.length === 0 ? (
            <div className="notch-chat-empty">
              <span className="notch-chat-character" aria-hidden="true">
                <NotchCharacter
                  settings={settings}
                  mood={agents.some((agent) => agent.running) ? "working" : "idle"}
                  size={50}
                />
              </span>
              <h1>Ask Lantas</h1>
              <p>
                A quick thought, while the rest of your screen stays where it is. This chat
                sees this conversation and the Lantas threads below.
              </p>
              <div className="notch-chat-suggestions">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="notch-chat-suggestion"
                    onClick={() => void send(suggestion)}
                    disabled={!ready}
                  >
                    <span>{suggestion}</span>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ))}
              </div>

              {agents.length > 0 && (
                <div className="notch-chat-context">
                  <div className="notch-chat-context-head">
                    <span className="notch-dot" /> In Lantas right now
                  </div>
                  {agents.slice(0, 2).map((agent) => (
                    <div className="notch-chat-context-row" key={agent.id}>
                      <span className={cx("notch-context-dot", agent.running && "is-running")} />
                      <span className="notch-chat-context-title">{agent.title}</span>
                      <span className={cx("notch-chat-context-state", agent.running && "is-running")}>
                        {agent.running ? "Working" : "Idle"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="notch-chat-thread">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={cx("notch-chat-message", `is-${message.role}`)}
                >
                  {message.role === "assistant" && (
                    <span className="notch-chat-avatar" aria-hidden="true">
                      <Icon name="sparkle" size={10} />
                    </span>
                  )}
                  <div className="notch-chat-bubble">
                    <TextBlock text={message.text} />
                    {message.role === "assistant" &&
                      streaming &&
                      message.id === messages[messages.length - 1]?.id && (
                        <span className="notch-chat-caret" aria-label="Responding" />
                      )}
                    {message.role === "assistant" && !message.text && streaming && (
                      <span className="notch-chat-thinking">
                        <span />
                        <span />
                        <span />
                      </span>
                    )}
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>
          )}
        </div>

        {!ready && (
          <div className="notch-chat-connect">
            <span>
              <strong>{configuredAny ? "That model isn't ready." : "No model connected."}</strong>{" "}
              {configuredAny
                ? ` Pick a provider you've connected, or add a key for ${meta.name}.`
                : " Add a provider key in Lantas, then come back here."}
            </span>
            <button
              type="button"
              className="notch-chat-connect-btn"
              onClick={() => {
                if (native) void notchFocusMain();
                else window.location.href = "/";
              }}
            >
              Open Lantas
            </button>
          </div>
        )}

        <div className="notch-chat-composer">
          <div className="notch-chat-input">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              placeholder={ready ? "Ask anything…" : "Connect a model to chat…"}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
              onInput={(event) => {
                const target = event.currentTarget;
                target.style.height = "auto";
                target.style.height = `${Math.min(132, target.scrollHeight)}px`;
              }}
            />
            {streaming ? (
              <button
                type="button"
                className="notch-chat-send is-stop"
                onClick={stop}
                aria-label="Stop"
                title="Stop"
              >
                <Icon name="stop" size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="notch-chat-send"
                onClick={() => void send(draft)}
                disabled={!draft.trim() || !ready}
                aria-label="Send"
                title="Send"
              >
                <Icon name="arrowUp" size={14} />
              </button>
            )}
          </div>
          <p className="notch-chat-hint">
            <span>
              <kbd>↵</kbd> sends, <kbd>⇧↵</kbd> adds a line
            </span>
            <span>{streaming ? "Lantas is replying…" : "esc to close"}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
