import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useStore } from "../lib/store";
import { AGENTS, PROVIDERS, SLASH_COMMANDS } from "../lib/data";
import { isConfigured, isFreeModel, listModels, prettyModel } from "../lib/providers";
import { fileKind } from "../lib/workspace";
import { COMPOSER_CONTEXT_EVENT, type SelectionContext } from "../lib/workbenchBus";
import { isVoiceSupported } from "../lib/voice";
import {
  dismissVoiceCallError,
  getVoiceCall,
  registerVoiceSender,
  startVoiceCall,
  stopVoiceCall,
  subscribeVoiceCall,
} from "../lib/voiceCall";
import type { AgentId, Attachment, ProviderId } from "../lib/types";
import { cx, uid } from "../lib/util";
import { CompareSetup, type CompareSetupProps } from "./CompareSetup";
import { Icon } from "./Icons";
import ClickSpark from "./bits/ClickSpark";
import {
  ContextBreakdown,
  FileIconDisplay,
  FileName,
  FileSize,
  VoiceConversation,
  type ContextSegment,
} from "./assistant-ui";

const IMAGE_LIMIT = 4_000_000;
const TEXT_LIMIT = 400_000;

function attachmentMime(file: Attachment): string {
  if (file.kind === "image") return "image/png";
  if (file.kind === "text") return "text/plain";
  const name = file.name.toLowerCase();
  if (/\.(mp3|wav|m4a|ogg|aac|flac)$/.test(name)) return "audio/mpeg";
  if (/\.(mp4|mov|webm|m4v)$/.test(name)) return "video/mp4";
  if (/\.pdf$/.test(name)) return "application/pdf";
  return "application/octet-stream";
}

interface ComposerProps {
  variant: "home" | "session";
  agent: AgentId;
  provider: ProviderId;
  model: string;
  streaming?: boolean;
  /** A queued follow-up shown while the current turn runs. */
  queued?: string;
  onCancelQueued?: () => void;
  contextUsed?: number;
  contextWindow?: number;
  /** Token segments for the assistant-ui ContextBreakdown popover. */
  contextSegments?: ContextSegment[];
  onSend: (
    text: string,
    attachments: Attachment[],
    options?: { spoken?: boolean; voiceCall?: boolean },
  ) => void;
  onStop?: () => void;
  onAgentChange: (agent: AgentId) => void;
  onModelChange: (provider: ProviderId, model: string) => void;
  onOpenProviders: () => void;
  /** Fired when the draft becomes empty or non-empty, so the mascot can listen. */
  onTyping?: (typing: boolean) => void;
  /** Present while Compare is armed: the composer becomes the compare box. */
  compare?: CompareSetupProps | null;
}

export function Composer({
  variant,
  agent,
  provider,
  model,
  streaming = false,
  queued = "",
  onCancelQueued,
  contextUsed = 0,
  contextWindow = 200_000,
  contextSegments = [],
  onSend,
  onStop,
  onAgentChange,
  onModelChange,
  onOpenProviders,
  onTyping,
  compare,
}: ComposerProps) {
  const { state, setSettings, notify } = useStore();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [menu, setMenu] = useState<"agent" | "model" | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [foldedProviders, setFoldedProviders] = useState<ReadonlySet<string>>(() => new Set());
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const call = useSyncExternalStore(subscribeVoiceCall, getVoiceCall, getVoiceCall);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const contextWrapRef = useRef<HTMLSpanElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const providersRef = useRef(state.settings.providers);
  providersRef.current = state.settings.providers;

  // A connected provider with no saved list (for example Ollama the first
  // time) asks its own /models endpoint when the picker opens, so the menu
  // lists the models really installed there. Local servers refresh on every
  // open so removed models disappear instead of lingering.
  useEffect(() => {
    if (menu !== "model") return;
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
      const providers = { ...providersRef.current };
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
  }, [menu]);

  // A highlight from the side Workbench lands in the draft as quoted context,
  // so the next request knows which file, page or element it refers to.
  useEffect(() => {
    const onContext = (event: Event) => {
      const detail = (event as CustomEvent<SelectionContext>).detail;
      const snippet = detail?.text?.trim();
      if (!snippet) return;
      const source = detail?.source?.trim() || "the side panel";
      const rawLabel = detail?.label?.trim();
      const label =
        rawLabel && rawLabel !== source && !rawLabel.startsWith(`${source} `) ? ` · ${rawLabel}` : "";
      const quote = snippet
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      setText((current) => {
        const head = current.trimEnd();
        const prefix = head ? `${head}\n\n` : "";
        return `${prefix}Context from ${source}${label}:\n${quote}\n\n`;
      });
      onTyping?.(true);
      notify(`Selection added from ${source}`);
      requestAnimationFrame(() => {
        const field = textareaRef.current;
        if (!field) return;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      });
    };
    window.addEventListener(COMPOSER_CONTEXT_EVENT, onContext);
    return () => window.removeEventListener(COMPOSER_CONTEXT_EVENT, onContext);
  }, [notify, onTyping]);

  const agentMeta = AGENTS.find((item) => item.id === agent) ?? AGENTS[0];
  const providerMeta = PROVIDERS.find((item) => item.id === provider) ?? PROVIDERS[0];
  const connected = isConfigured(provider, state.settings.providers[provider]);
  const percent = contextWindow > 0 ? Math.round((contextUsed / contextWindow) * 100) : 0;

  const slashQuery =
    text.startsWith("/") && !text.includes(" ") && !text.includes("\n")
      ? text.slice(1).toLowerCase()
      : null;

  const slashMatches = useMemo(() => {
    if (slashQuery === null) return [];
    const custom = state.commands.map((item) => ({
      command: `/${item.name}`,
      label: item.description || "Custom command",
    }));
    const skills = state.skills.map((item) => ({
      command: `/${item.name}`,
      label: item.description || "Skill",
    }));
    const seen = new Set<string>();
    return [...SLASH_COMMANDS, ...skills, ...custom].filter((item) => {
      if (seen.has(item.command)) return false;
      seen.add(item.command);
      return item.command.slice(1).toLowerCase().startsWith(slashQuery);
    });
  }, [slashQuery, state.commands, state.skills]);

  const mentionMatch = /(?:^|\s)@([\w./-]*)$/.exec(text);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    return state.workspace
      .filter(
        (file) =>
          !file.dir &&
          !file.binary &&
          file.path.toLowerCase().includes(mentionQuery),
      )
      .slice(0, 6);
  }, [mentionQuery, state.workspace]);

  const slashOpen = slashQuery !== null && slashMatches.length > 0;
  const mentionOpen = mentionQuery !== null && mentionMatches.length > 0;

  useEffect(() => {
    textareaRef.current?.focus();
  }, [variant]);

  useEffect(() => setSlashIndex(0), [slashQuery]);
  useEffect(() => setMentionIndex(0), [mentionQuery]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  useEffect(() => {
    if (!contextOpen) return;
    const close = (event: MouseEvent) => {
      if (!contextWrapRef.current?.contains(event.target as Node)) setContextOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [contextOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  // The microphone starts a spoken conversation, not dictation. A pause sends
  // the words by itself, the reply is spoken out loud, then the mic opens
  // again. The loop runs in voiceCall so it survives the Home -> thread swap.
  useEffect(() => {
    registerVoiceSender((words) => {
      onSend(words, [], { spoken: true, voiceCall: true });
    });
  }, [onSend]);

  useEffect(() => {
    if (!call.error) return;
    notify(call.error, "error");
    dismissVoiceCallError();
  }, [call.error, notify]);

  const toggleMic = () => {
    if (call.active) {
      stopVoiceCall();
      return;
    }
    if (!isVoiceSupported()) {
      notify("Voice chat works in the Lantas desktop app", "error");
      return;
    }
    setMenu(null);
    startVoiceCall(state.settings.voice.language || "en-US");
  };

  // Closing the compare box hands the caret back to the draft.
  const wasComparing = useRef(false);
  useEffect(() => {
    if (compare) {
      wasComparing.current = true;
    } else if (wasComparing.current) {
      wasComparing.current = false;
      textareaRef.current?.focus();
    }
  }, [compare]);

  const attach = async (list: FileList | null) => {
    if (!list?.length) return;
    const next: Attachment[] = [];
    for (const file of Array.from(list)) {
      const kind = fileKind(file.name);
      if (kind === "image") {
        if (file.size > IMAGE_LIMIT) {
          notify(`${file.name} is larger than 4 MB`, "error");
          continue;
        }
        const body = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.readAsDataURL(file);
        });
        next.push({ id: uid("att"), name: file.name, size: file.size, kind: "image", body });
      } else if (kind === "text") {
        const body = await file.text();
        next.push({
          id: uid("att"),
          name: file.name,
          size: file.size,
          kind: "text",
          body: body.slice(0, TEXT_LIMIT),
        });
      } else {
        next.push({ id: uid("att"), name: file.name, size: file.size, kind: "other", body: "" });
      }
    }
    setAttachments((current) => [...current, ...next]);
    notify(`${next.length} file${next.length === 1 ? "" : "s"} attached`);
  };

  const submit = () => {
    const value = text.trim();
    if (!value && attachments.length === 0) return;
    // Slash commands run on the app, not in the queue: keep the text and say so.
    if (streaming && value.startsWith("/")) {
      notify("Slash commands wait until this reply ends", "error");
      return;
    }
    // While a turn runs, the app queues this message for the next turn.
    onSend(value, attachments);
    setText("");
    onTyping?.(false);
    setAttachments([]);
    setMenu(null);
    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    });
  };

  const applyCommand = (command: string) => {
    setText(`${command} `);
    onTyping?.(true);
    textareaRef.current?.focus();
  };

  const applyMention = (path: string) => {
    setText((current) => current.replace(/@([\w./-]*)$/, `@${path} `));
    onTyping?.(true);
    textareaRef.current?.focus();
  };

  const voiceMode =
    call.phase === "listening"
      ? "listening"
      : call.phase === "thinking"
        ? "thinking"
        : call.phase === "speaking"
          ? "speaking"
          : "connecting";

  // While Compare is armed the text box is the compare box: no floating card,
  // no second input, no lost draft. Closing it brings the draft back.
  if (compare) {
    return (
      <div className={cx("composer-wrap", `composer-${variant}`)}>
        <div className="composer composer-compare">
          <CompareSetup {...compare} />
        </div>
      </div>
    );
  }

  return (
    <div className={cx("composer-wrap", `composer-${variant}`)}>
      <div className={cx("composer", streaming && "is-streaming", call.active && "is-voice")}>
        {call.active && (
          <VoiceConversation
            className="voice-stage voice-stage-aui"
            mode={voiceMode}
            amplitude={Math.max(0.08, Math.min(1, call.rms * 7))}
            transcript={call.heard ? [{ id: "voice-heard", role: "user", text: call.heard }] : []}
            muted={false}
            onEnd={() => stopVoiceCall()}
          />
        )}
        {queued && (
          <div className="queued-row" role="status">
            <span className="queued-label">Next:</span>
            <span className="queued-text">{queued}</span>
            {onCancelQueued && (
              <button
                type="button"
                className="queued-cancel"
                onClick={onCancelQueued}
                aria-label="Cancel queued message"
                title="Cancel queued message"
              >
                <Icon name="close" size={11} />
              </button>
            )}
          </div>
        )}
        {attachments.length > 0 && (
          <div className="attach-row">
            {attachments.map((file) => (
              <span className={cx("attach-chip", file.kind === "image" && "is-image")} key={file.id}>
                {file.kind === "image" ? (
                  <img src={file.body} alt="" />
                ) : (
                  <FileIconDisplay mimeType={attachmentMime(file)} />
                )}
                <FileName>{file.name}</FileName>
                {file.kind !== "image" && file.size > 0 ? <FileSize bytes={file.size} /> : null}
                <button
                  type="button"
                  className="attach-remove"
                  aria-label={`Remove ${file.name}`}
                  onClick={() =>
                    setAttachments((current) => current.filter((item) => item.id !== file.id))
                  }
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          spellCheck={false}
          autoComplete="off"
          aria-label="Message Lantas"
          placeholder={
            variant === "home" ? "Ask anything, or describe a task" : "Follow up…"
          }
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onTyping?.(Boolean(event.target.value.trim()));
          }}
          onPaste={(event) => {
            const files = event.clipboardData?.files;
            if (files?.length) {
              event.preventDefault();
              void attach(files);
            }
          }}
          onKeyDown={(event) => {
            // Enter confirms an IME (Japanese, Chinese, Korean) candidate. It
            // must never send the message on the way out of composition.
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              if (slashOpen) {
                event.preventDefault();
                applyCommand(slashMatches[Math.min(slashIndex, slashMatches.length - 1)].command);
                return;
              }
              if (mentionOpen) {
                event.preventDefault();
                applyMention(mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)].path);
                return;
              }
              if (event.metaKey || (state.settings.sendOnEnter && !event.shiftKey)) {
                event.preventDefault();
                submit();
                return;
              }
            }
            if (slashOpen) {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSlashIndex((index) => (index + 1) % slashMatches.length);
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setSlashIndex((index) => (index - 1 + slashMatches.length) % slashMatches.length);
              }
              if (event.key === "Escape") {
                event.preventDefault();
                setText("");
              }
            } else if (mentionOpen) {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setMentionIndex((index) => (index + 1) % mentionMatches.length);
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setMentionIndex((index) => (index - 1 + mentionMatches.length) % mentionMatches.length);
              }
            }
          }}
        />

        {slashOpen && (
          <div className="slash-menu" role="listbox">
            {slashMatches.map((item, index) => (
              <button
                key={item.command}
                type="button"
                className={cx("slash-row", index === slashIndex && "is-active")}
                onMouseEnter={() => setSlashIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  applyCommand(item.command);
                }}
              >
                <span className="slash-name">{item.command}</span>
                <span className="slash-label">{item.label}</span>
              </button>
            ))}
          </div>
        )}

        {mentionOpen && (
          <div className="slash-menu mention-menu" role="listbox">
            {mentionMatches.map((file, index) => (
              <button
                key={file.id}
                type="button"
                className={cx("slash-row", index === mentionIndex && "is-active")}
                onMouseEnter={() => setMentionIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  applyMention(file.path);
                }}
              >
                <span className="slash-name">@{file.name}</span>
                <span className="slash-label">{file.path}</span>
              </button>
            ))}
          </div>
        )}

        <div className="composer-bar" ref={barRef}>
          <div className="composer-tools">
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void attach(event.target.files);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              className="bar-icon"
              onClick={() => fileRef.current?.click()}
              title="Attach files"
              aria-label="Attach files"
            >
              <Icon name="paperclip" size={15} />
            </button>

            <button
              type="button"
              className={cx("bar-pill", menu === "agent" && "is-open")}
              onClick={() => setMenu(menu === "agent" ? null : "agent")}
              title="Agent"
            >
              <span className={cx("bar-dot", connected ? "is-live" : "is-demo")} />
              {agentMeta.name}
              <Icon name="chevronDown" size={12} />
            </button>

            <button
              type="button"
              className={cx("bar-pill", menu === "model" && "is-open")}
              onClick={() => setMenu(menu === "model" ? null : "model")}
              title={`${providerMeta.name} · ${prettyModel(model)}`}
            >
              {prettyModel(model)}
              <Icon name="chevronDown" size={12} />
            </button>

            <span className="bar-divider" />

            <button
              type="button"
              className={cx("bar-pill bar-voice", call.active && "is-live")}
              aria-pressed={call.active}
              onClick={toggleMic}
              title={
                call.active
                  ? "End voice chat"
                  : "Start a voice chat: talk, and Lantas answers out loud"
              }
            >
              <span className={cx("bar-voice-dot", call.active && "is-live")} />
              <Icon name="mic" size={13} />
              {call.active ? "In call" : "Talk"}
            </button>

          </div>

          <div className="composer-end">
            {/* One small spark on send. It sits on the button, not the field. */}
            {variant === "session" && (
              <span className="context-wrap" ref={contextWrapRef}>
                <button
                  type="button"
                  className={cx("context-pct", percent > 80 && "is-high")}
                  title="Context used"
                  aria-expanded={contextOpen}
                  onClick={() => setContextOpen((value) => !value)}
                >
                  {percent}%
                </button>
                {contextOpen && contextSegments.length > 0 && (
                  <div className="popover context-popover">
                    <ContextBreakdown segments={contextSegments} limit={contextWindow} />
                  </div>
                )}
              </span>
            )}
            {streaming ? (
              <>
                {((text.trim() && !text.trim().startsWith("/")) || attachments.length > 0) && (
                  <button
                    type="button"
                    className="send-button send-queue"
                    onClick={submit}
                    aria-label="Queue message"
                    title="Send after this turn"
                  >
                    <Icon name="arrowUp" size={14} strokeWidth={1.8} />
                  </button>
                )}
                <button
                  type="button"
                  className="send-button is-stop"
                  onClick={onStop}
                  aria-label="Stop"
                  title="Stop (esc)"
                >
                  <Icon name="stop" size={12} />
                </button>
              </>
            ) : (
              <ClickSpark
                className="send-spark"
                sparkColor="var(--brand)"
                sparkCount={9}
                sparkRadius={17}
                sparkSize={5}
                duration={380}
                layer="front"
              >
                <button
                  type="button"
                  className="send-button"
                  onClick={submit}
                  disabled={!text.trim() && attachments.length === 0}
                  aria-label="Send"
                  title="Send"
                >
                  <Icon name="arrowUp" size={15} strokeWidth={1.8} />
                </button>
              </ClickSpark>
            )}
          </div>

          {menu === "agent" && (
            <div className="popover chip-popover">
              {AGENTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={cx("popover-row", item.id === agent && "is-active")}
                  onClick={() => {
                    onAgentChange(item.id);
                    setMenu(null);
                  }}
                >
                  <span className="popover-text">
                    <span className="popover-title">{item.name}</span>
                    <span className="popover-sub">{item.description}</span>
                  </span>
                  {item.id === agent && <Icon name="check" size={14} />}
                </button>
              ))}
            </div>
          )}

          {menu === "model" && (() => {
            const query = modelQuery.trim().toLowerCase();
            const favorites = state.settings.favoriteModels;
            const key = (id: ProviderId, entry: string) => `${id}/${entry}`;
            const toggleFavorite = (id: ProviderId, entry: string) => {
              const value = key(id, entry);
              setSettings({
                favoriteModels: favorites.includes(value)
                  ? favorites.filter((item) => item !== value)
                  : [...favorites, value],
              });
            };

            return (
              <div className="popover model-popover">
                <label className="popover-search">
                  <Icon name="search" size={12} />
                  <input
                    autoFocus
                    value={modelQuery}
                    onChange={(event) => setModelQuery(event.target.value)}
                    placeholder="Search models — “free”"
                    spellCheck={false}
                  />
                </label>

                {favorites.length > 0 && query === "" && (
                  <div className="model-group pinned-section">
                    <div className="model-group-label">
                      <span>Pinned</span>
                    </div>
                    {favorites.map((value) => {
                      const [id, ...rest] = value.split("/");
                      const entry = rest.join("/");
                      if (!PROVIDERS.some((meta) => meta.id === id)) return null;
                      return (
                        <button
                          key={value}
                          type="button"
                          className={cx(
                            "popover-row model-option",
                            id === provider && entry === model && "is-active",
                          )}
                          onClick={() => {
                            onModelChange(id as ProviderId, entry);
                            setMenu(null);
                          }}
                        >
                          <span className="popover-title">{prettyModel(entry)}</span>
                          {isFreeModel(id as ProviderId, entry) && (
                            <span className="model-free">free</span>
                          )}
                          {id === provider && entry === model && <Icon name="check" size={14} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {PROVIDERS.map((meta) => {
                  const config = state.settings.providers[meta.id];
                  const ready = isConfigured(meta.id, config);
                  // Only connected providers are listed. A provider without a
                  // key stays out of the menu instead of adding dozens of
                  // rows that cannot run; "Manage providers" below connects it.
                  if (!ready) return null;
                  const all = Array.from(
                    new Set([
                      ...config.models,
                      ...meta.models,
                      ...(meta.id === provider ? [model] : []),
                    ]),
                  );
                  const models = all
                    .filter(
                      (entry) =>
                        query === "" ||
                        entry.toLowerCase().includes(query) ||
                        prettyModel(entry).toLowerCase().includes(query),
                    )
                    .sort((a, b) => {
                      if (meta.id === "openrouter") {
                        const free =
                          Number(isFreeModel(meta.id, b)) - Number(isFreeModel(meta.id, a));
                        if (free !== 0) return free;
                      }
                      return a.localeCompare(b);
                    });
                  // The list scrolls now, so show the provider's models instead
                  // of hiding all but eight behind the search box.
                  const shown = models.slice(0, 200);
                  // While searching, only groups with a hit are worth showing.
                  if (query !== "" && shown.length === 0) return null;
                  // Folded providers stay folded until the user searches.
                  const folded = query === "" && foldedProviders.has(meta.id);

                  return (
                    <div className={cx("model-group", folded && "is-folded")} key={meta.id}>
                      <button
                        type="button"
                        className="model-group-label"
                        aria-expanded={!folded}
                        onClick={() =>
                          setFoldedProviders((current) => {
                            const next = new Set(current);
                            if (next.has(meta.id)) next.delete(meta.id);
                            else next.add(meta.id);
                            return next;
                          })
                        }
                      >
                        <span className="model-group-name">
                          <Icon name="chevronDown" size={11} />
                          {meta.name}
                        </span>
                        {meta.local ? (
                          <span className="model-tag">local</span>
                        ) : (
                          <span className="model-tag">{all.length}</span>
                        )}
                      </button>
                      {!folded && shown.map((entry) => (
                          <button
                            key={`${meta.id}-${entry}`}
                            type="button"
                            className={cx(
                              "popover-row model-option",
                              meta.id === provider && entry === model && "is-active",
                            )}
                            onClick={() => {
                              onModelChange(meta.id, entry);
                              setMenu(null);
                            }}
                          >
                            <span className="popover-title">
                              {prettyModel(entry)}
                              {isFreeModel(meta.id, entry) && <span className="model-free">free</span>}
                            </span>
                            <span
                              className={cx(
                                "model-star",
                                favorites.includes(key(meta.id, entry)) && "is-pinned",
                              )}
                              role="button"
                              aria-label={`Pin ${entry}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleFavorite(meta.id, entry);
                              }}
                            >
                              <Icon name="sparkle" size={12} />
                            </span>
                            {meta.id === provider && entry === model && (
                              <Icon name="check" size={14} />
                            )}
                          </button>
                        ))}
                      {!folded && shown.length < all.length && query === "" && (
                        <p className="popover-hint">
                          {all.length - shown.length} more — search to narrow
                        </p>
                      )}
                    </div>
                  );
                })}
                <div className="popover-foot">
                  <button type="button" className="text-button" onClick={onOpenProviders}>
                    Manage providers
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {!connected && (
        <div className="composer-note">
          <span>No provider connected — replies need a model. Connect one in Settings.</span>
          <button type="button" className="text-button" onClick={onOpenProviders}>
            Connect
          </button>
        </div>
      )}
    </div>
  );
}
