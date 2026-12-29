import { useEffect, useMemo, useRef, useState } from "react";
import { inTauri, notchChatHide, notchFocusMain } from "../lib/native";
import {
  DEMO_AGENTS,
  NOTCH_BUS,
  NOTCH_CHAT_KEY,
  readSettings,
  readStoredAgents,
  readStoredCapabilities,
  type NotchAgent,
  type NotchChatMessage,
} from "../lib/notch";
import { requestAppControl } from "../lib/notchBridge";
import { applyBubbleEdits, composioBubble, type NotchApprovalBubble } from "../lib/notchApproval";
import { describeAction } from "../lib/permissions";
import { toolResource, type ToolCall } from "../lib/tools";
import { newNotchId, runNotchTurn, type NotchChatStep } from "../lib/notchChat";
import { getProvider, isConfigured, prettyModel } from "../lib/providers";
import { resolveTaskModel } from "../lib/taskModels";
import type { Settings } from "../lib/types";
import { cx } from "../lib/util";
import {
  Cpu as CpuIcon,
  Download as DownloadIcon,
  FileText as FileTextIcon,
  FolderOpen as FolderOpenIcon,
  GitBranch as GitBranchIcon,
  Globe as GlobeIcon,
  ListChecks as ListChecksIcon,
  Monitor as MonitorIcon,
  Pencil as PencilIcon,
  Plug as PlugIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
  Terminal as TerminalIcon,
  Wrench as WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { brandFromText, type BrandGlyphId } from "../lib/brands";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";
import { ApprovalCard } from "./ApprovalCard";
import { ComposioActionCard } from "./ComposioActionCard";
import {
  ReasoningRoot,
  ReasoningTrigger,
  ToolTimeline,
  type TimelineStep,
} from "./assistant-ui";
import { TypedReply } from "./Transcript";

/** Lucide icon for one notch-chat step, picked from what it did. */
function notchStepIcon(label: string, app?: string): LucideIcon {
  const text = `${label} ${app ?? ""}`.toLowerCase();
  if (/search|find|grep|research|web/.test(text)) return SearchIcon;
  if (/browser|navigate|visit|page/.test(text)) return GlobeIcon;
  if (/edit|write|patch|create file/.test(text)) return PencilIcon;
  if (/terminal|command|shell|run/.test(text)) return TerminalIcon;
  if (/github|git |commit|push|branch/.test(text)) return GitBranchIcon;
  if (/deliver|download|save|pdf|slides|sheet/.test(text)) return DownloadIcon;
  if (/connect|integrat|gmail|slack|notion|linear/.test(text)) return PlugIcon;
  if (/todo|task|plan/.test(text)) return ListChecksIcon;
  if (/screen|computer|click|type|app/.test(text)) return MonitorIcon;
  if (/skill|think|reason/.test(text)) return SparklesIcon;
  if (/subagent|helper/.test(text)) return CpuIcon;
  if (/list|folder|read/.test(text)) return FolderOpenIcon;
  if (/wrench|fix/.test(text)) return WrenchIcon;
  return FileTextIcon;
}

/** Official product logo for a step, when it names a known app or service. */
function notchStepBrand(step: NotchChatStep): BrandGlyphId | undefined {
  const fromText = brandFromText(step.app, step.label, step.target);
  if (fromText) return fromText;
  const text = `${step.label} ${step.app ?? ""}`.toLowerCase();
  if (/browser|web|search|navigate/.test(text)) return "browser";
  return undefined;
}

/** The assistant-ui ToolTimeline for a notch-chat message's steps. */
function MessageTimeline({ steps, streaming }: { steps: NotchChatStep[]; streaming: boolean }) {
  const [open, setOpen] = useState(true);
  const timeline: TimelineStep[] = steps.map((step) => {
    const brand = notchStepBrand(step);
    return {
      id: step.id,
      verb: [step.verb, step.target].filter(Boolean).join(" ") || step.label,
      chip: step.state === "run" ? "now" : step.state === "error" ? "failed" : "done",
      icon: notchStepIcon(step.label, step.app),
      ...(brand ? { brand } : {}),
    };
  });
  const running = streaming || steps.some((step) => step.state === "run");
  const label = `${running ? "Working" : "Worked"} · ${steps.length} step${steps.length === 1 ? "" : "s"}`;
  return (
    <ToolTimeline
      steps={timeline}
      visibleSteps={timeline.length}
      streaming={running}
      open={open}
      onOpenChange={setOpen}
      restingLabel={label}
      activeLabel={label}
      stats={[]}
    />
  );
}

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

/**
 * The side chat window. It runs the same notch turn as the native notch chat:
 * one shared runner with every Lantas tool, so the model, the approvals and
 * the file handling are the same everywhere.
 */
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
  const [pendingApproval, setPendingApproval] = useState<{
    call: ToolCall;
    resource: string;
    label: string;
    bubble: NotchApprovalBubble | null;
  } | null>(null);
  const approvalResolve = useRef<
    ((allowed: boolean, edited?: Record<string, string>) => void) | null
  >(null);
  const settingsRef = useRef<Settings | null>(settings);
  settingsRef.current = settings;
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
      Object.entries(settings.providers ?? {}).some(([id, entry]) =>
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

  /** Asks the user in this chat before a tool changes anything or sends. */
  const askApproval = (call: ToolCall): Promise<boolean> => {
    const resource = toolResource(call);
    const label = describeAction(call.name, resource);
    return new Promise<boolean>((resolve) => {
      approvalResolve.current = (allowed, edited) => {
        if (allowed && edited && Object.keys(edited).length) applyBubbleEdits(call, edited);
        resolve(allowed);
      };
      setPendingApproval({ call, resource, label, bubble: composioBubble(call, label) });
    });
  };

  const answerApproval = (allowed: boolean, edited?: Record<string, string>, remember = false) => {
    const current = pendingApproval;
    if (allowed && remember && current) {
      const source = settingsRef.current;
      if (source) {
        const rule = {
          tool: current.call.name,
          pattern: current.resource,
          effect: "allow" as const,
          literal: true,
        };
        const nextRules = [
          ...(source.allowedRules ?? []).filter(
            (entry) =>
              !(entry.tool === rule.tool && entry.pattern === rule.pattern && entry.literal === rule.literal),
          ),
          rule,
        ];
        const nextSettings = { ...source, allowedRules: nextRules };
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
        try {
          const raw = localStorage.getItem("lantas.app.v2");
          const stored = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
          localStorage.setItem(
            "lantas.app.v2",
            JSON.stringify({ ...stored, settings: nextSettings }),
          );
        } catch {
          /* a full store must not block the decision */
        }
      }
    }
    const resolve = approvalResolve.current;
    approvalResolve.current = null;
    setPendingApproval(null);
    resolve?.(allowed, edited);
  };

  const close = () => {
    if (onClose) {
      onClose();
      return;
    }
    if (native) void notchChatHide();
    else window.location.href = "/";
  };

  const reset = () => {
    answerApproval(false);
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setMessages([]);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "22px";
    inputRef.current?.focus();
  };

  const stop = () => {
    answerApproval(false);
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || streaming) return;
    const s = settingsRef.current;
    const choice = s ? resolveTaskModel(s, "notch") : null;
    const providerNow = choice?.provider ?? provider;
    const metaNow = getProvider(providerNow);
    const configNow = s?.providers?.[providerNow];
    if (!s || !configNow || !isConfigured(providerNow, configNow)) return;
    const history = messages.slice(-12);
    const answerId = newNotchId("a");
    setMessages((current) => [
      ...current,
      { id: newNotchId("u"), role: "user", text: question },
      { id: answerId, role: "assistant", text: "", steps: [] },
    ]);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "22px";
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const patch = (change: (message: NotchChatMessage) => NotchChatMessage) =>
      setMessages((current) =>
        current.map((message) => (message.id === answerId ? change(message) : message)),
      );
    const addStep = (label: string, state: "run" | "done" | "error" = "done", id?: string) =>
      patch((message) => ({
        ...message,
        steps: [...(message.steps ?? []), { id: id ?? newNotchId("note"), label, state }],
      }));
    try {
      // This window is its own webview. The skills and MCP servers saved by
      // the main window are read from disk-backed storage, and app changes
      // (install a skill, connect an MCP server) are answered by the main
      // window over the notch bridge.
      const caps = readStoredCapabilities();
      const result = await runNotchTurn(
        s,
        history,
        question,
        controller.signal,
        {
          onText: (delta) => patch((message) => ({ ...message, text: message.text + delta })),
          onToolStart: (id, label) =>
            patch((message) => ({
              ...message,
              steps: [
                ...(message.steps ?? []).filter((step) => step.id !== id),
                { id, label, state: "run" },
              ],
            })),
          onToolDone: (id, outcome, state) =>
            patch((message) => ({
              ...message,
              steps: (message.steps ?? []).map((step) =>
                step.id === id
                  ? {
                      ...step,
                      state,
                      label: outcome.ok ? step.label : `${step.label} · ${outcome.summary}`,
                    }
                  : step,
              ),
            })),
          onNote: (note) => addStep(note),
          onSavedToDownloads: (label) => addStep(label),
        },
        context,
        {
          skills: caps.skills,
          mcpServers: caps.mcpServers,
          appControl: async (action, params) => {
            const outcome = await requestAppControl(action, params);
            return (
              outcome ?? {
                ok: false,
                summary: "Lantas is not answering",
                content:
                  "The main Lantas window did not answer. Ask the user to open Lantas and try again.",
              }
            );
          },
          approve: askApproval,
        },
      );
      if (result.error) {
        patch((message) => ({ ...message, text: message.text || result.error }));
      } else if (!controller.signal.aborted) {
        patch((message) => ({
          ...message,
          text: message.text || ((message.steps?.length ?? 0) > 0 ? "Done." : ""),
        }));
      }
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        const detail = error instanceof Error ? error.message : String(error);
        patch((message) => ({
          ...message,
          text: message.text || `I couldn't reach ${metaNow.name}. ${detail}`,
        }));
      }
    } finally {
      answerApproval(false);
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      setMessages((current) =>
        current.filter(
          (message) =>
            message.role === "user" ||
            message.text.trim().length > 0 ||
            (message.steps?.length ?? 0) > 0,
        ),
      );
    }
  };

  const suggestions = [
    "Open TextEdit",
    "Make a slideshow about dogs",
    agents.length > 0 ? "What are my agents working on?" : "What's on my screen?",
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
                  mood={
                    streaming
                      ? "speaking"
                      : agents.some((agent) => agent.running)
                        ? "working"
                        : messages.at(-1)?.steps?.some((step) => step.state === "error")
                          ? "error"
                          : "idle"
                  }
                  size={50}
                />
              </span>
              <h1>Ask Lantas</h1>
              <p>
                A quick thought, or a task on this Mac. Ask in your own words: open an app, make
                a slideshow, edit a PDF, write a file, look at the screen.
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
                <div key={message.id} className={cx("notch-chat-message", `is-${message.role}`)}>
                  {message.role === "assistant" && (
                    <span className="notch-chat-avatar" aria-hidden="true">
                      <Icon name="sparkle" size={10} />
                    </span>
                  )}
                  <div className="notch-chat-bubble">
                    {message.role === "assistant" && (message.steps?.length ?? 0) > 0 && (
                      <div className="notch-chat-steps">
                        <MessageTimeline
                          steps={message.steps!}
                          streaming={
                            streaming && message.id === messages[messages.length - 1]?.id
                          }
                        />
                      </div>
                    )}
                    {message.text ? (
                      message.role === "assistant" &&
                      streaming &&
                      message.id === messages[messages.length - 1]?.id ? (
                        <TypedReply text={message.text} className="notch-chat-typed" />
                      ) : (
                        <TextBlock text={message.text} />
                      )
                    ) : null}
                    {message.role === "assistant" &&
                      !message.text &&
                      streaming &&
                      message.id === messages[messages.length - 1]?.id &&
                      (message.steps?.length ?? 0) === 0 && (
                        <ReasoningRoot
                          variant="ghost"
                          className="notch-chat-thinking-aui"
                          streaming
                        >
                          <ReasoningTrigger active label="Thinking" />
                        </ReasoningRoot>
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
          {pendingApproval &&
            (pendingApproval.bubble ? (
              <ComposioActionCard
                bubble={pendingApproval.bubble}
                inline
                onSend={(edited) => answerApproval(true, edited)}
                onDecline={() => answerApproval(false)}
              />
            ) : (
              <ApprovalCard
                approval={pendingApproval}
                inline
                onSettle={(allowed, remember, edited) => answerApproval(allowed, edited, remember)}
              />
            ))}
          <div className="notch-chat-input">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              placeholder={ready ? "Message Lantas…" : "Connect a model to chat…"}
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
            <span>{streaming ? "Lantas is working…" : "esc to close"}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
