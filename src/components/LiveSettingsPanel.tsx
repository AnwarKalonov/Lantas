import { useState, type ReactNode } from "react";
import { useStore } from "../lib/store";
import { cx, uid } from "../lib/util";
import { openComputer } from "../lib/liveSync";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  kokoroVoice,
  type KokoroVoice,
} from "../lib/voice";
import type { LiveCommand, LiveSettings } from "../lib/types";
import { modelOptionsFor, taskModelLabel } from "../lib/taskModels";
import { Icon } from "./Icons";

function Collapsible({
  title,
  hint,
  open,
  onToggle,
  children,
}: {
  title: string;
  hint?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className={cx("glass-block", open && "is-open")}>
      <button type="button" className="glass-block-head" onClick={onToggle} aria-expanded={open}>
        <span className="glass-block-title">{title}</span>
        {hint && <span className="glass-block-hint">{hint}</span>}
        <span className="glass-block-chevron" aria-hidden="true">
          <Icon name={open ? "chevronDown" : "chevronRight"} size={13} />
        </span>
      </button>
      {open && <div className="glass-block-body">{children}</div>}
    </section>
  );
}

const ACTION_LABELS: Record<LiveCommand["action"], string> = {
  open_app: "Open app",
  open_url: "Open website",
  shortcut: "Run Shortcut",
};

const ACTION_PLACEHOLDERS: Record<LiveCommand["action"], string> = {
  open_app: "Safari",
  open_url: "https://calendar.google.com",
  shortcut: "Start Focus",
};

const EMPTY_DEFAULTS: LiveSettings = {
  wakeWord: "lantas",
  voiceEngine: "system",
  kokoroVoice: DEFAULT_KOKORO_VOICE,
  commands: [],
};

export function LiveSettingsPanel({
  onOpenVoice,
  onOpenTour,
}: {
  onOpenVoice?: () => void;
  onOpenTour?: () => void;
}) {
  const { state, setSettings, notify } = useStore();
  const live: LiveSettings = state.settings.live ?? EMPTY_DEFAULTS;
  const commands = Array.isArray(live.commands) ? live.commands : [];
  const [draft, setDraft] = useState<{
    phrase: string;
    action: LiveCommand["action"];
    target: string;
  }>({ phrase: "", action: "open_app", target: "" });
  const [opening, setOpening] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({
    wake: true,
    model: true,
    voice: true,
    commands: true,
    status: false,
  });

  const patchLive = (patch: Partial<LiveSettings>) =>
    setSettings({ live: { ...EMPTY_DEFAULTS, ...live, ...patch } });

  const taskModels = state.settings.taskModels ?? {};
  const modelChoices = modelOptionsFor(state.settings);
  const liveChoice = taskModels.live;
  const liveKey = liveChoice ? `${liveChoice.provider}/${liveChoice.model}` : "";
  const liveInList = Boolean(liveKey) && modelChoices.some((option) => option.key === liveKey);
  const setLiveModel = (key: string) => {
    const next = { ...taskModels };
    if (!key) {
      delete next.live;
    } else {
      const picked = modelChoices.find((option) => option.key === key);
      if (picked) next.live = { provider: picked.provider, model: picked.model };
    }
    setSettings({ taskModels: next });
  };

  const updateCommand = (id: string, patch: Partial<LiveCommand>) =>
    patchLive({
      commands: commands.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    });

  const removeCommand = (id: string) =>
    patchLive({ commands: commands.filter((item) => item.id !== id) });

  const addCommand = () => {
    const phrase = draft.phrase.trim().toLowerCase().replace(/\s+/g, " ");
    const target = draft.target.trim();
    if (!phrase || !target) {
      notify("Add what to say and what to open", "error");
      return;
    }
    if (commands.some((item) => item.phrase.toLowerCase() === phrase)) {
      notify(`A command for “${phrase}” already exists`, "error");
      return;
    }
    patchLive({
      commands: [...commands, { id: uid("lcmd"), phrase, action: draft.action, target }],
    });
    setDraft({ phrase: "", action: draft.action, target: "" });
    notify(`“${phrase}” added`);
  };

  const launch = async () => {
    setOpening(true);
    const opened = await openComputer(state.settings);
    setOpening(false);
    if (opened) notify("Lantas Live is ready");
    else notify("Lantas Live opens in the desktop app on a Mac");
  };

  const wake = (live.wakeWord || "lantas").toLowerCase();
  const engine =
    live.voiceEngine === "kokoro" ? "kokoro" : live.voiceEngine === "custom" ? "custom" : "system";
  const selected: KokoroVoice = kokoroVoice(live.kokoroVoice || DEFAULT_KOKORO_VOICE);
  const customVoices = state.settings.voice.customVoices ?? [];
  const selectedCustom =
    customVoices.find((entry) => entry.id === state.settings.voice.customVoiceId) ?? customVoices[0];
  const groups = Array.from(new Set(KOKORO_VOICES.map((entry) => entry.languageLabel)));

  return (
    <section className="settings-section live-settings glass-settings">
      <header className="settings-head">
        <div>
          <h2>Lantas Live</h2>
          <p className="settings-lede">
            The helper that listens for your wake word and controls this Mac. It reads everything
            here from Lantas, so it never asks for an API key.
          </p>
        </div>
        <button
          type="button"
          className="button-primary small live-open"
          onClick={() => void launch()}
          disabled={opening}
        >
          <Icon name="sparkle" size={12} />
          {opening ? "Opening…" : "Open Lantas Live"}
        </button>
      </header>

      <Collapsible
        title="Wake word"
        hint={`“Hey ${wake}”`}
        open={open.wake}
        onToggle={() => setOpen((prev) => ({ ...prev, wake: !prev.wake }))}
      >
        <div className="wake-row">
          <span className="wake-prefix">Hey</span>
          <input
            type="text"
            className="text-input glass-input wake-input"
            value={live.wakeWord ?? "lantas"}
            maxLength={32}
            spellCheck={false}
            autoComplete="off"
            placeholder="lantas"
            aria-label="Wake word"
            onChange={(event) =>
              patchLive({
                wakeWord: event.target.value
                  .toLowerCase()
                  .replace(/^hey\s+/, "")
                  .replace(/[^a-z0-9 '-]/g, "")
                  .slice(0, 32),
              })
            }
            onBlur={(event) => {
              if (!event.target.value.trim()) patchLive({ wakeWord: "lantas" });
            }}
          />
          <span className="wake-example">Say “Hey {(live.wakeWord || "lantas").trim()}”</span>
        </div>
      </Collapsible>

      <Collapsible
        title="Model"
        hint={liveKey && liveInList ? taskModelLabel(state.settings, "live") : "Same as default"}
        open={open.model}
        onToggle={() => setOpen((prev) => ({ ...prev, model: !prev.model }))}
      >
        <div className="settings-field glass-field">
          <span className="field-label">Lantas Live model</span>
          <div className="settings-inline">
            <select
              className="settings-select glass-select"
              value={liveInList ? liveKey : ""}
              onChange={(event) => setLiveModel(event.target.value)}
              aria-label="Lantas Live model"
            >
              <option value="">Same as default</option>
              {!liveInList && liveKey && (
                <option value={liveKey}>{taskModelLabel(state.settings, "live")}</option>
              )}
              {modelChoices.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <span className="field-help">
            Voice commands and computer control use this model. Other surfaces keep their own
            choice, so a smaller faster model works well here.
          </span>
        </div>
      </Collapsible>

      <Collapsible
        title="Voice"
        hint={
          engine === "kokoro"
            ? `${selected.name} · Kokoro`
            : engine === "custom"
              ? `${selectedCustom?.name ?? "Custom voice"} · Voice API`
              : "System voice"
        }
        open={open.voice}
        onToggle={() => setOpen((prev) => ({ ...prev, voice: !prev.voice }))}
      >
        <div className="settings-field glass-field">
          <span className="field-label">Lantas Live voice</span>
          <div className="segmented engine-segmented">
            <button
              type="button"
              className={cx(engine === "kokoro" && "is-active")}
              onClick={() => patchLive({ voiceEngine: "kokoro" })}
            >
              Kokoro
            </button>
            {(customVoices.length > 0 || engine === "custom") && (
              <button
                type="button"
                className={cx(engine === "custom" && "is-active")}
                onClick={() => patchLive({ voiceEngine: "custom" })}
              >
                Custom API
              </button>
            )}
            <button
              type="button"
              className={cx(engine === "system" && "is-active")}
              onClick={() => patchLive({ voiceEngine: "system" })}
            >
              System
            </button>
          </div>
          {engine === "kokoro" ? (
            <>
              <select
                className="settings-select glass-select"
                value={selected.id}
                aria-label="Lantas Live Kokoro voice"
                onChange={(event) => patchLive({ kokoroVoice: event.target.value })}
              >
                {groups.map((label) => (
                  <optgroup key={label} label={label}>
                    {KOKORO_VOICES.filter((entry) => entry.languageLabel === label).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name} · {entry.gender}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="field-help">
                Kokoro runs on this Mac through the local Kokoro helper. Install it once in Voice settings.
                Lantas Live sends each spoken sentence to the Lantas app. If Lantas is closed or Kokoro cannot
                speak, Lantas Live uses the macOS system voice instead.
              </span>
            </>
          ) : engine === "custom" ? (
            <span className="field-help">
              {selectedCustom
                ? `Speaks with “${selectedCustom.name}” (${selectedCustom.model || selectedCustom.voice || "OpenAI-compatible voice API"}) from Voice settings.`
                : "Add an OpenAI-compatible voice in Voice settings first."}
            </span>
          ) : (
            <span className="field-help">
              Uses the macOS system voice selected in Voice settings. Works offline with no bridge.
            </span>
          )}
          {onOpenVoice && (
            <button type="button" className="text-button glass-inline-link" onClick={onOpenVoice}>
              More voice settings
            </button>
          )}
        </div>
      </Collapsible>

      <Collapsible
        title="Commands"
        hint={commands.length ? `${commands.length} instant` : "No tokens used"}
        open={open.commands}
        onToggle={() => setOpen((prev) => ({ ...prev, commands: !prev.commands }))}
      >
        <p className="glass-block-copy">
          Say a phrase and Lantas Live does it on this Mac with no model call.
        </p>
        {commands.length === 0 ? (
          <div className="live-command-empty">
            <span className="live-command-empty-icon" aria-hidden="true">
              <Icon name="command" size={15} />
            </span>
            <span>
              Add a phrase like <strong>“open app”</strong> → <strong>Open app</strong> →{" "}
              <strong>Safari</strong>. Then just say “Hey {wake}, open app”.
            </span>
          </div>
        ) : (
          <div className="live-command-list">
            {commands.map((command) => (
              <div className="live-command-row" key={command.id}>
                <input
                  type="text"
                  className="text-input glass-input live-command-phrase"
                  value={command.phrase}
                  placeholder="phrase"
                  aria-label="Command phrase"
                  onChange={(event) =>
                    updateCommand(command.id, { phrase: event.target.value.toLowerCase() })
                  }
                />
                <select
                  className="settings-select glass-select live-command-action"
                  value={command.action}
                  aria-label="Command action"
                  onChange={(event) =>
                    updateCommand(command.id, { action: event.target.value as LiveCommand["action"] })
                  }
                >
                  {(Object.keys(ACTION_LABELS) as LiveCommand["action"][]).map((action) => (
                    <option key={action} value={action}>
                      {ACTION_LABELS[action]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="text-input glass-input live-command-target"
                  value={command.target}
                  placeholder={ACTION_PLACEHOLDERS[command.action]}
                  aria-label="Command target"
                  onChange={(event) => updateCommand(command.id, { target: event.target.value })}
                />
                <button
                  type="button"
                  className="icon-button live-command-remove"
                  onClick={() => removeCommand(command.id)}
                  aria-label={`Remove ${command.phrase}`}
                  title="Remove command"
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="live-command-add">
          <input
            type="text"
            className="text-input glass-input live-command-phrase"
            value={draft.phrase}
            placeholder="When I say… e.g. open app"
            aria-label="New command phrase"
            onChange={(event) =>
              setDraft({ ...draft, phrase: event.target.value.toLowerCase() })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") addCommand();
            }}
          />
          <select
            className="settings-select glass-select live-command-action"
            value={draft.action}
            aria-label="New command action"
            onChange={(event) =>
              setDraft({ ...draft, action: event.target.value as LiveCommand["action"] })
            }
          >
            {(Object.keys(ACTION_LABELS) as LiveCommand["action"][]).map((action) => (
              <option key={action} value={action}>
                {ACTION_LABELS[action]}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="text-input glass-input live-command-target"
            value={draft.target}
            placeholder={ACTION_PLACEHOLDERS[draft.action]}
            aria-label="New command target"
            onChange={(event) => setDraft({ ...draft, target: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter") addCommand();
            }}
          />
          <button
            type="button"
            className="button-primary small live-command-add-button"
            onClick={addCommand}
            disabled={!draft.phrase.trim() || !draft.target.trim()}
            aria-label="Add command"
          >
            <Icon name="plus" size={12} />
          </button>
        </div>
      </Collapsible>

      <Collapsible
        title="How it works"
        open={open.status}
        onToggle={() => setOpen((prev) => ({ ...prev, status: !prev.status }))}
      >
        <ul className="live-facts">
          <li>
            <Icon name="sparkle" size={13} />
            <span>Lantas writes these settings to Lantas Live each time they change.</span>
          </li>
          <li>
            <Icon name="key" size={13} />
            <span>Providers and API keys come from Lantas → Providers. Lantas Live has no setup screen of its own.</span>
          </li>
          <li>
            <Icon name="bolt" size={13} />
            <span>Matching commands run instantly on this Mac; everything else goes to your model.</span>
          </li>
        </ul>
        {onOpenTour && (
          <button
            type="button"
            className="text-button glass-inline-link"
            onClick={onOpenTour}
          >
            Replay the welcome tour
          </button>
        )}
      </Collapsible>
    </section>
  );
}
