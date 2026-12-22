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
import {
  canSeeImages,
  getProvider,
  isConfigured,
  prettyModel,
  type ChatImage,
  type ChatTurn,
} from "../lib/providers";
import { resolveTaskModel } from "../lib/taskModels";
import type { Settings, WorkspaceFile } from "../lib/types";
import { instantAnswer } from "../lib/instant";
import { cx, uid } from "../lib/util";
import { runToolLoop } from "../lib/agentRuntime";
import { defaultRules } from "../lib/permissions";
import { TOOL_MANUAL, type ToolContext } from "../lib/tools";
import { artifactBytes } from "../lib/artifacts";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

/** Only the Mac and file tool descriptions from the full tool manual. */
const COMPACT_TOOL_GUIDE = TOOL_MANUAL.split("\n")
  .filter((line) =>
    /^- (read|list|glob|grep|write|edit|terminal|cli|screen|deliver|model3d|pdf|app_bridge|sandbox|browser) /.test(
      line,
    ) ||
    /^- (For a 3D model|You can create ANY file) /.test(line),
  )
  .join("\n");

const SYSTEM = [
  "You are Lantas, a calm, sharp assistant living in the macOS notch.",
  "The user opened you from a small bar at the top of the screen, over whatever they were doing.",
  "Be direct and concise. Prefer a short answer over a long one; expand only when asked.",
  "You can act on this Mac by calling tools: open apps, look at and control the screen and apps, open and search files, write and edit documents, make and edit PDFs, make slide decks and spreadsheets, download files, use the browser and run commands.",
  "When the user asks you to do something, do it with tools instead of describing it or asking them to do it.",
  "Do all of what the user asked and nothing more. Finish the task, not the first step.",
  "When you need a tool, send one complete <tool_call> block with JSON arguments and no prose around it.",
  'Example: <tool_call>{"name":"screen","arguments":{"action":"open","app":"TextEdit"}}</tool_call> Another: <tool_call>{"name":"app_bridge","arguments":{"action":"see","app":"TextEdit"}}</tool_call>',
  "Never print raw JSON as the answer. When the work is done, answer in one or two short sentences.",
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

/** `~/x` and relative paths become absolute paths under the home folder. */
async function homePath(path: string): Promise<string> {
  const { homeDir } = await import("@tauri-apps/api/path");
  const home = (await homeDir()).replace(/\/$/, "");
  if (path.startsWith("~/")) return `${home}/${path.slice(2)}`;
  if (path.startsWith("/")) return path;
  return `${home}/${path.replace(/^\.\//, "")}`;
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

  /** A tool context with the same powers as a main-window Chat turn. */
  const buildToolContext = (s: Settings, question: string, toolFiles: WorkspaceFile[]): ToolContext => {
    const readAbsoluteFile = async (path: string): Promise<string | null> => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        return await fs.readTextFile(await homePath(path));
      } catch {
        return null;
      }
    };
    const readBytes = async (path: string): Promise<Uint8Array | null> => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        const bytes = await fs.readFile(await homePath(path));
        return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      } catch {
        return null;
      }
    };
    const writeBytes = async (path: string, bytes: Uint8Array): Promise<boolean> => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        const full = await homePath(path);
        const parent = full.slice(0, full.lastIndexOf("/"));
        if (parent) await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
        await fs.writeFile(full, bytes);
        return true;
      } catch {
        return false;
      }
    };
    const writeAbsoluteFile = async (path: string, text: string): Promise<boolean> => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        const full = await homePath(path);
        const parent = full.slice(0, full.lastIndexOf("/"));
        if (parent) await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
        await fs.writeTextFile(full, text);
        return true;
      } catch {
        return false;
      }
    };
    return {
      files: toolFiles,
      root: "~",
      agent: "build",
      skills: [],
      task: question,
      vision: canSeeImages(provider, model),
      // The notch can open apps and files without Screen access; looking at or
      // controlling the display needs it. Computer control turns on acting.
      screen: native
        ? s.screenAccess
          ? s.computerControl
            ? "control"
            : "read"
          : "files"
        : undefined,
      drive: s.computerControl,
      grants: {
        files: s.fileAccess,
        terminal: s.terminalAccess,
        control: s.computerControl,
      },
      settings: {
        theme: s.theme,
        reduceMotion: s.reduceMotion,
        notifications: s.notifications,
        sendOnEnter: s.sendOnEnter,
        defaultAgent: s.defaultAgent,
        provider,
        model,
      },
      updateSettings: (patch) => setSettings((current) => (current ? { ...current, ...(patch as Partial<Settings>) } : current)),
      readFile: async () => null,
      saveFile: async (path, text) => {
        const written = await writeAbsoluteFile(path, text);
        if (!written) return false;
        const index = toolFiles.findIndex((file) => file.path === path);
        const entry: WorkspaceFile = {
          id: index >= 0 ? toolFiles[index].id : path,
          name: path.split("/").pop() ?? path,
          path,
          size: text.length,
          text,
          added: Date.now(),
        };
        if (index >= 0) toolFiles[index] = entry;
        else toolFiles.push(entry);
        return true;
      },
      readAbsoluteFile,
      readAbsoluteImage: async (path): Promise<ChatImage | null> => {
        try {
          const fs = await import("@tauri-apps/plugin-fs");
          const full = await homePath(path);
          const bytes = await fs.readFile(full);
          const lower = full.toLowerCase();
          const mime = lower.endsWith(".png")
            ? "image/png"
            : lower.endsWith(".webp")
              ? "image/webp"
              : lower.endsWith(".gif")
                ? "image/gif"
                : "image/jpeg";
          let binary = "";
          for (let index = 0; index < bytes.length; index += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
          }
          return { mime, data: btoa(binary) };
        } catch {
          return null;
        }
      },
      writeAbsoluteFile,
      listAbsoluteDir: async (path) => {
        try {
          const fs = await import("@tauri-apps/plugin-fs");
          const entries = await fs.readDir(await homePath(path));
          return entries.map((entry) => ({ name: entry.name, dir: Boolean(entry.isDirectory) }));
        } catch {
          return null;
        }
      },
      readBytes,
      writeBytes,
      askUser: async () => {
        throw new Error("This chat has no question form. Ask the user directly in your answer.");
      },
    };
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
    const s = settingsRef.current;
    const liveConfig = s?.providers?.[provider];
    if (!s || !liveConfig || !isConfigured(provider, liveConfig)) return;
    const history: ChatTurn[] = messages
      .filter((message) => message.text.trim().length > 0)
      .map((message) => ({ role: message.role, content: message.text }));
    const userMessage: NotchChatMessage = {
      id: newId("u"),
      role: "user",
      text: question,
    };
    const answerId = newId("a");
    const answer: NotchChatMessage = { id: answerId, role: "assistant", text: "", steps: [] };
    setMessages((current) => [...current, userMessage, answer]);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "22px";
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const patchAnswer = (change: (message: NotchChatMessage) => NotchChatMessage) =>
      setMessages((current) =>
        current.map((message) => (message.id === answerId ? change(message) : message)),
      );
    try {
      if (!native) {
        // Browser preview has no Mac tools; a plain chat still works there.
        const { streamChat } = await import("../lib/providers");
        await streamChat({
          provider,
          config: liveConfig,
          model,
          system: `${SYSTEM}\n\n${context}`,
          messages: [...history, { role: "user", content: question }],
          signal: controller.signal,
          onDelta: (delta) => patchAnswer((message) => ({ ...message, text: message.text + delta })),
        });
      } else {
        const toolFiles: WorkspaceFile[] = [];
        const rules = [
          ...defaultRules(s.permissionMode, true),
          { tool: "ask_user", pattern: "*", effect: "allow" as const },
          // Computer control is the grant for acting on the Mac. Once it is
          // on, the notch does not ask again for every click.
          ...(s.computerControl
            ? [
                { tool: "screen", pattern: "*", effect: "allow" as const },
                { tool: "app_bridge", pattern: "*", effect: "allow" as const },
                { tool: "browser", pattern: "*", effect: "allow" as const },
                { tool: "sandbox", pattern: "*", effect: "allow" as const },
              ]
            : []),
        ];
        let extraBudget = 0;
        const manual = useCompactManual(s);
        await runToolLoop({
          provider,
          config: liveConfig,
          model,
          system: `${SYSTEM}\n\n${context}\n\n${manual}`,
          messages: [...history, { role: "user", content: question }],
          ctx: buildToolContext(s, question, toolFiles),
          rules,
          signal: controller.signal,
          maxSteps: 8,
          onLimit: async () => {
            if (extraBudget >= 1) return false;
            extraBudget += 1;
            return true;
          },
          approve: async (call) => {
            const live = settingsRef.current ?? s;
            if (call.name === "deliver") return true;
            if (["write", "edit", "apply_patch", "pdf", "model3d"].includes(call.name)) return live.fileAccess;
            if (call.name === "terminal" || call.name === "cli") return live.terminalAccess;
            if (["screen", "app_bridge", "browser", "sandbox"].includes(call.name)) {
              return live.computerControl;
            }
            return false;
          },
          onText: (delta) => patchAnswer((message) => ({ ...message, text: message.text + delta })),
          onToolStart: (id, _call, label) =>
            patchAnswer((message) => ({
              ...message,
              steps: [...(message.steps ?? []).filter((step) => step.id !== id), { id, label, state: "run" }],
            })),
          onToolDone: (id, outcome, state) => {
            patchAnswer((message) => ({
              ...message,
              steps: (message.steps ?? []).map((step) =>
                step.id === id
                  ? { ...step, state, label: outcome.ok ? step.label : `${step.label} · ${outcome.summary}` }
                  : step,
              ),
            }));
            // A delivered file is also saved to Downloads so it is really on
            // the Mac, not only inside this small window.
            const info = outcome.artifact;
            if (outcome.ok && info) {
              void (async () => {
                try {
                  const bytes = await artifactBytes(info.id);
                  if (!bytes) return;
                  const { homeDir, join } = await import("@tauri-apps/api/path");
                  const fs = await import("@tauri-apps/plugin-fs");
                  const dir = await join(await homeDir(), "Downloads");
                  await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
                  await fs.writeFile(await join(dir, info.name), bytes);
                  patchAnswer((message) => ({
                    ...message,
                    steps: [
                      ...(message.steps ?? []),
                      {
                        id: `save-${info.id}`,
                        label: `Saved ${info.name} to Downloads`,
                        state: "done",
                      },
                    ],
                  }));
                } catch {
                  /* the download card itself still has the file */
                }
              })();
            }
          },
          onNote: (note) =>
            patchAnswer((message) => ({
              ...message,
              steps: [...(message.steps ?? []), { id: newId("note"), label: note, state: "done" }],
            })),
        });
      }
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        const detail = error instanceof Error ? error.message : String(error);
        patchAnswer((message) => ({
          ...message,
          text: message.text || `I couldn't reach ${meta.name}. ${detail}`,
        }));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      setMessages((current) =>
        current.filter(
          (message) =>
            message.role === "user" || message.text.trim().length > 0 || (message.steps?.length ?? 0) > 0,
        ),
      );
    }
  };

  const suggestions = [
    "Open TextEdit",
    "Make a slideshow about dogs",
    agents.length > 0 ? "What are my agents working on?" : "What can you do from the notch?",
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
                A quick thought, or a task on this Mac. Ask in your own words: open an app,
                make a slideshow, edit a PDF, write a file, look at the screen.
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
                    {message.role === "assistant" && (message.steps?.length ?? 0) > 0 && (
                      <div className="notch-chat-steps">
                        {message.steps!.map((step) => (
                          <div
                            className={cx(
                              "notch-chat-step",
                              step.state === "run" && "is-run",
                              step.state === "error" && "is-error",
                            )}
                            key={step.id}
                          >
                            <span className="notch-chat-step-dot" />
                            <span className="notch-chat-step-label">{step.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {message.text ? <TextBlock text={message.text} /> : null}
                    {message.role === "assistant" &&
                      streaming &&
                      message.id === messages[messages.length - 1]?.id &&
                      message.text && <span className="notch-chat-caret" aria-label="Responding" />}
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
              placeholder={ready ? "Ask anything, or ask Lantas to do it…" : "Connect a model to chat…"}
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

/**
 * The notch prompt explains the Mac tools in a compact form; the file and
 * project tools of the big workspace would only confuse a small model here.
 */
function useCompactManual(settings: Settings | null): string {
  const access = settings
    ? [
        `File access: ${settings.fileAccess ? "on" : "off"}.`,
        `Computer control: ${settings.computerControl ? "on" : "off"}.`,
        `Screen access: ${settings.screenAccess ? "on" : "off"}.`,
        `Terminal: ${settings.terminalAccess ? "on" : "off"}.`,
      ].join(" ")
    : "";
  return [
    "How to call tools on this Mac:",
    '<tool_call>{"name":"screen","arguments":{"action":"open","app":"TextEdit"}}</tool_call>',
    'Open an app or a file: screen {"action":"open","app":"TextEdit"} or screen {"action":"open","path":"~/Desktop/report.pdf"}.',
    'Look at the screen: screen {"action":"snapshot"}. Look at an app: app_bridge {"action":"see","app":"TextEdit"}. Click or type: app_bridge {"action":"click","ref":"r3"} then app_bridge {"action":"type","text":"Hello"} after a see shows the refs.',
    'Write a file: write {"path":"~/Desktop/notes.txt","content":"..."}. Change an existing text file: read {"path":"..."} first, then edit {"path":"...","oldString":"exact old text","newString":"new text"}.',
    'Make a document, PDF, spreadsheet or slide deck: deliver {"name":"dogs","format":"pptx","content":"# Title\\n- point\\n\\n# Next slide\\n- point"}. A slideshow is pptx. Read the deliver tool description below for the content format of each kind.',
    'Edit a PDF: pdf {"action":"info","path":"~/Desktop/a.pdf"} then pdf {"action":"edit","path":"~/Desktop/a.pdf","out":"~/Desktop/a-new.pdf","ops":[{"op":"rotate","pages":"all","degrees":90}]}. Supported ops: rotate, delete, reorder, insert_blank, extract, merge, add_text, watermark, metadata.',
    'Run a command: terminal {"command":"ls ~/Desktop"}. Browser: browser {"action":"navigate","url":"https://..."}.',
    "Use one complete tool_call block per call. After a tool result, continue until the user's task is done.",
    access,
    "",
    "Tool reference for the general tools (screen, app_bridge, browser, files and the rest):",
    COMPACT_TOOL_GUIDE,
  ].join("\n");
}
