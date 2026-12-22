import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "../lib/store";
import { cx, uid } from "../lib/util";
import type { CustomVoice } from "../lib/types";
import { customVoiceError } from "../lib/customVoice";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  kokoroVoice,
  loadVoices,
  speakFromSettings,
  stopSpeaking,
  subscribeKokoroStatus,
  getKokoroStatus,
  installKokoro,
  type KokoroStatus,
  type VoiceInfo,
} from "../lib/voice";
import { Icon } from "./Icons";
import "../styles-voices.css";

const VOICE_LANGUAGES: Array<{ id: string; label: string }> = [
  { id: "en-US", label: "English (United States)" },
  { id: "en-GB", label: "English (United Kingdom)" },
  { id: "en-AU", label: "English (Australia)" },
  { id: "es-ES", label: "Spanish (Spain)" },
  { id: "es-MX", label: "Spanish (Mexico)" },
  { id: "fr-FR", label: "French" },
  { id: "de-DE", label: "German" },
  { id: "it-IT", label: "Italian" },
  { id: "pt-BR", label: "Portuguese (Brazil)" },
  { id: "nl-NL", label: "Dutch" },
  { id: "pl-PL", label: "Polish" },
  { id: "ru-RU", label: "Russian" },
  { id: "tr-TR", label: "Turkish" },
  { id: "hi-IN", label: "Hindi" },
  { id: "ar-SA", label: "Arabic" },
  { id: "ja-JP", label: "Japanese" },
  { id: "ko-KR", label: "Korean" },
  { id: "zh-CN", label: "Chinese (Simplified)" },
  { id: "zh-TW", label: "Chinese (Traditional)" },
];

interface Draft {
  id: string;
  name: string;
  endpoint: string;
  model: string;
  voice: string;
  apiKey: string;
  speed: number;
  language: string;
  instructions: string;
  refAudio: string;
  refText: string;
}

function blankDraft(): Draft {
  return {
    id: "",
    name: "",
    endpoint: "",
    model: "",
    voice: "",
    apiKey: "",
    speed: 1,
    language: "",
    instructions: "",
    refAudio: "",
    refText: "",
  };
}

function draftFrom(entry: CustomVoice): Draft {
  return {
    id: entry.id,
    name: entry.name,
    endpoint: entry.endpoint,
    model: entry.model,
    voice: entry.voice,
    apiKey: entry.apiKey,
    speed: Number.isFinite(entry.speed) && entry.speed > 0 ? entry.speed : 1,
    language: entry.language,
    instructions: entry.instructions,
    refAudio: entry.refAudio,
    refText: entry.refText,
  };
}

function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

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
      <button
        type="button"
        className="glass-block-head"
        onClick={onToggle}
        aria-expanded={open}
      >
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

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button type="button" className="toggle-row" onClick={() => onChange(!checked)}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {description && <span className="toggle-desc">{description}</span>}
      </span>
      <span className={cx("switch", checked && "is-on")} aria-hidden="true">
        <span className="switch-knob" />
      </span>
    </button>
  );
}

const SAMPLE = "Hi, I am Lantas. This is how I sound when we talk.";

export function VoicePanel({ onOpenLive }: { onOpenLive?: () => void }) {
  const { state, setSettings, notify } = useStore();
  const voice = state.settings.voice;
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [testing, setTesting] = useState(false);
  const [startingInstall, setStartingInstall] = useState(false);
  const [status, setStatus] = useState<KokoroStatus>(() => getKokoroStatus());
  const [open, setOpen] = useState<Record<string, boolean>>({
    engine: true,
    playback: true,
    listening: false,
  });

  const selectedCustom =
    voice.customVoices.find((item) => item.id === voice.customVoiceId) ??
    voice.customVoices[0] ??
    null;
  const [draft, setDraft] = useState<Draft>(() =>
    selectedCustom ? draftFrom(selectedCustom) : blankDraft(),
  );

  useEffect(() => subscribeKokoroStatus(setStatus), []);

  useEffect(() => {
    setDraft(selectedCustom ? draftFrom(selectedCustom) : blankDraft());
    // Reset the form when the active saved voice changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCustom?.id]);

  useEffect(() => {
    let alive = true;
    setLoadingVoices(true);
    void loadVoices()
      .then((list) => {
        if (alive) setVoices(list);
      })
      .finally(() => {
        if (alive) setLoadingVoices(false);
      });
    return () => {
      alive = false;
      void stopSpeaking();
    };
  }, []);

  const patchVoice = (patch: Partial<typeof voice>) =>
    setSettings({ voice: { ...voice, ...patch } });

  const patchDraft = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));

  const isKokoro = voice.engine === "kokoro";
  const isCustom = voice.engine === "custom";
  const isSystem = voice.engine === "system";
  const selectedKokoro = kokoroVoice(voice.kokoroVoice || DEFAULT_KOKORO_VOICE);
  const systemInstalled = !voice.voiceId || voices.some((entry) => entry.id === voice.voiceId);
  const natural = voices.filter((entry) => entry.quality !== "default").length;

  const kokoroReady = status.state === "ready";
  const kokoroBusy =
    startingInstall || String(status.state) === "installing" || status.state === "loading";

  const engineHint = isKokoro
    ? kokoroReady
      ? "Kokoro · local AI"
      : "Kokoro · not installed yet"
    : isCustom
      ? selectedCustom
        ? `${selectedCustom.name} · OpenAI-compatible`
        : "OpenAI-compatible voice API"
      : "System voices";

  const installKokoroNow = async () => {
    if (kokoroBusy) return;
    setStartingInstall(true);
    try {
      const ok = await installKokoro();
      if (!ok) {
        const latest = getKokoroStatus();
        notify(
          latest.message || "Kokoro could not install. The system voice is used instead.",
          "error",
        );
      } else {
        notify("Kokoro is ready on this Mac");
      }
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Kokoro could not install.",
        "error",
      );
    } finally {
      setStartingInstall(false);
    }
  };

  const preview = async () => {
    if (testing) {
      await stopSpeaking();
      setTesting(false);
      return;
    }
    if (isCustom && !selectedCustom) {
      notify("Save the voice API first, then press Play sample.", "error");
      return;
    }
    setTesting(true);
    const ok = await speakFromSettings(SAMPLE, voice);
    const latest = getKokoroStatus();
    if (isCustom) {
      const error = customVoiceError();
      if (error) {
        notify(`${error} The system voice was used instead.`, "error");
      } else if (!ok) {
        notify("This device has no voice to play. Pick another voice.", "error");
      }
    } else if (latest.state === "error" && isKokoro) {
      notify(latest.message || "Kokoro could not play. The system voice was used instead.", "error");
    } else if (!ok) {
      notify("This device has no voice to play. Pick another voice.", "error");
    }
    setTesting(false);
  };

  const saveDraft = () => {
    const endpoint = draft.endpoint.trim();
    if (!/^https?:\/\//i.test(endpoint)) {
      notify(
        "Enter the server URL, for example http://localhost:8000 or http://localhost:8000/v1/audio/speech.",
        "error",
      );
      return;
    }
    const speedValue = Number.isFinite(draft.speed) ? Math.min(2, Math.max(0.5, draft.speed)) : 1;
    const existing = draft.id
      ? voice.customVoices.find((item) => item.id === draft.id)
      : undefined;
    const modelShort = draft.model.trim().split("/").filter(Boolean).pop() ?? "";
    const name =
      existing?.name.trim() ||
      modelShort ||
      draft.voice.trim() ||
      endpointHost(endpoint) ||
      "Voice API";
    const next: CustomVoice = {
      id: existing?.id || uid("cv"),
      name,
      endpoint,
      model: draft.model.trim(),
      voice: draft.voice.trim(),
      language: draft.language,
      instructions: draft.instructions,
      refAudio: draft.refAudio,
      refText: draft.refText,
      apiKey: draft.apiKey.trim(),
      speed: speedValue,
    };
    const customVoices = voice.customVoices.some((item) => item.id === next.id)
      ? voice.customVoices.map((item) => (item.id === next.id ? next : item))
      : [...voice.customVoices, next];
    patchVoice({ engine: "custom", customVoices, customVoiceId: next.id });
    notify(existing ? "Voice API saved" : "Voice API added");
  };

  const removeCustom = (entry: CustomVoice) => {
    if (!window.confirm(`Remove “${entry.name}”?`)) return;
    const customVoices = voice.customVoices.filter((item) => item.id !== entry.id);
    const customVoiceId =
      voice.customVoiceId === entry.id ? (customVoices[0]?.id ?? "") : voice.customVoiceId;
    patchVoice({ customVoices, customVoiceId });
    notify("Voice API removed");
  };

  const groups = Array.from(new Set(KOKORO_VOICES.map((entry) => entry.languageLabel)));
  const customDirty = selectedCustom
    ? draft.endpoint.trim() !== selectedCustom.endpoint.trim() ||
      draft.model.trim() !== selectedCustom.model.trim() ||
      draft.voice.trim() !== selectedCustom.voice.trim() ||
      draft.apiKey.trim() !== selectedCustom.apiKey.trim() ||
      Number(draft.speed) !== Number(selectedCustom.speed)
    : Boolean(draft.endpoint.trim());

  return (
    <section className="settings-section voice-settings glass-settings">
      <header className="settings-head">
        <div>
          <h2>Voice</h2>
          <p className="settings-lede">
            Pick how Lantas speaks. Kokoro is a local AI voice that installs once on this Mac.
            You can also connect any OpenAI-compatible voice API, such as Qwen3-TTS. Then use the
            Talk button in the composer.
          </p>
        </div>
        <button
          type="button"
          className={cx("button-primary small voice-play", testing && "is-playing")}
          onClick={() => void preview()}
        >
          <Icon name={testing ? "stop" : "play"} size={12} />
          {testing ? "Stop" : "Play sample"}
        </button>
      </header>

      <Collapsible
        title="Engine"
        hint={engineHint}
        open={open.engine}
        onToggle={() => setOpen((prev) => ({ ...prev, engine: !prev.engine }))}
      >
        <div className="engine-switch has-three" role="radiogroup" aria-label="Voice engine">
          <button
            type="button"
            role="radio"
            aria-checked={isKokoro}
            className={cx("engine-option", isKokoro && "is-active")}
            onClick={() => patchVoice({ engine: "kokoro" })}
          >
            <span className="engine-option-title">
              <Icon name="sparkle" size={14} />
              Kokoro
            </span>
            <span className="engine-option-sub">Local AI · install once · offline</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isCustom}
            className={cx("engine-option", isCustom && "is-active")}
            onClick={() => patchVoice({ engine: "custom" })}
          >
            <span className="engine-option-title">
              <Icon name="server" size={14} />
              OpenAI-compatible API
            </span>
            <span className="engine-option-sub">Qwen3-TTS and any speech server</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isSystem}
            className={cx("engine-option", isSystem && "is-active")}
            onClick={() => patchVoice({ engine: "system" })}
          >
            <span className="engine-option-title">
              <Icon name="volume" size={14} />
              System voices
            </span>
            <span className="engine-option-sub">macOS voices · offline fallback</span>
          </button>
        </div>
      </Collapsible>

      {isKokoro && (
        <>
          <div className={cx("glass-block is-open")}>
            <div className="glass-block-body glass-block-body-first">
              <div className={cx("kokoro-status", `is-${status.state}`)}>
                <div className="kokoro-status-row">
                  <span className="kokoro-status-dot" aria-hidden="true" />
                  <span className="kokoro-status-text">
                    {kokoroReady
                      ? "Ready on this Mac"
                      : status.state === "idle"
                        ? "Not installed yet. Install once to speak with Kokoro offline."
                        : status.message}
                  </span>
                </div>
                {kokoroBusy && (
                  <div className="kokoro-progress" aria-hidden="true">
                    <span style={{ width: `${Math.max(4, Math.min(100, status.progress))}%` }} />
                  </div>
                )}
                {kokoroReady ? (
                  <span className="kokoro-status-detail">
                    Runs on this Mac with kokoro-onnx. No network call when you speak.
                  </span>
                ) : (
                  <div className="kokoro-install-row">
                    <button
                      type="button"
                      className="button-primary small kokoro-install-btn"
                      onClick={() => void installKokoroNow()}
                      disabled={kokoroBusy}
                    >
                      <Icon name={kokoroBusy ? "loader" : "download"} size={12} />
                      {kokoroBusy
                        ? String(status.state) === "installing"
                          ? "Installing…"
                          : "Loading…"
                        : status.state === "error"
                          ? "Retry install"
                          : startingInstall
                            ? "Starting…"
                            : "Install Kokoro"}
                    </button>
                    <span className="kokoro-install-hint">
                      Installs kokoro-onnx on this Mac. One download of about 150 MB, then it
                      works offline. Needs Python 3.10–3.13.
                    </span>
                  </div>
                )}
              </div>
              <label className="settings-field glass-field">
                <span className="field-label">Kokoro voice</span>
                <select
                  className="settings-select glass-select"
                  value={selectedKokoro.id}
                  onChange={(event) => patchVoice({ kokoroVoice: event.target.value })}
                  aria-label="Kokoro voice"
                >
                  {groups.map((label) => (
                    <optgroup key={label} label={label}>
                      {KOKORO_VOICES.filter((entry) => entry.languageLabel === label).map(
                        (entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name} · {entry.gender}
                          </option>
                        ),
                      )}
                    </optgroup>
                  ))}
                </select>
                <span className="field-help">
                  {KOKORO_VOICES.length} voices · {selectedKokoro.name} is{" "}
                  {selectedKokoro.gender.toLowerCase()} {selectedKokoro.languageLabel}.
                </span>
              </label>
            </div>
          </div>
        </>
      )}

      {isCustom && (
        <div className="glass-block is-open custom-voice-block">
          <div className="glass-block-body glass-block-body-first">
            {voice.customVoices.length > 0 && (
              <div className="custom-voice-list" role="radiogroup" aria-label="Saved voice APIs">
                {voice.customVoices.map((item) => {
                  const active = selectedCustom?.id === item.id;
                  const meta = [item.model || "OpenAI-compatible", endpointHost(item.endpoint)]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <div key={item.id} className={cx("custom-voice-item", active && "is-active")}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className="custom-voice-main"
                        onClick={() => patchVoice({ customVoiceId: item.id })}
                      >
                        <span className="custom-voice-dot" aria-hidden="true" />
                        <span className="custom-voice-text">
                          <span className="custom-voice-name">{item.name}</span>
                          <span className="custom-voice-meta">{meta}</span>
                        </span>
                      </button>
                      <div className="custom-voice-row-actions">
                        <button
                          type="button"
                          className="custom-voice-icon"
                          aria-label={`Remove ${item.name}`}
                          title="Remove"
                          onClick={() => removeCustom(item)}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="custom-voice-simple" role="group" aria-label="OpenAI-compatible voice API">
              <label className="custom-voice-field is-wide">
                <span className="field-label">Server URL</span>
                <input
                  className="text-input"
                  type="url"
                  value={draft.endpoint}
                  placeholder="http://localhost:8000 or http://localhost:8000/v1/audio/speech"
                  spellCheck={false}
                  onChange={(event) => patchDraft({ endpoint: event.target.value })}
                />
                <span className="field-help">
                  A base URL like <code>http://localhost:8000</code> is turned into{" "}
                  <code>/v1/audio/speech</code> for you. A full endpoint is used as given.
                </span>
              </label>
              <div className="custom-voice-grid">
                <label className="custom-voice-field">
                  <span className="field-label">Model</span>
                  <input
                    className="text-input"
                    type="text"
                    value={draft.model}
                    placeholder="Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
                    spellCheck={false}
                    onChange={(event) => patchDraft({ model: event.target.value })}
                  />
                </label>
                <label className="custom-voice-field">
                  <span className="field-label">Voice or speaker</span>
                  <input
                    className="text-input"
                    type="text"
                    value={draft.voice}
                    placeholder="Vivian"
                    spellCheck={false}
                    onChange={(event) => patchDraft({ voice: event.target.value })}
                  />
                </label>
                <label className="custom-voice-field">
                  <span className="field-label">API key (optional)</span>
                  <input
                    className="text-input"
                    type="password"
                    value={draft.apiKey}
                    placeholder="Only for a hosted server"
                    autoComplete="off"
                    onChange={(event) => patchDraft({ apiKey: event.target.value })}
                  />
                </label>
                <label className="custom-voice-field">
                  <span className="field-label">Speed</span>
                  <div className="custom-voice-speed">
                    <input
                      className="settings-range"
                      type="range"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={Number.isFinite(draft.speed) ? draft.speed : 1}
                      onChange={(event) => patchDraft({ speed: Number(event.target.value) })}
                      aria-label="Voice API speed"
                    />
                    <span className="settings-mono-value">
                      {(Number.isFinite(draft.speed) ? draft.speed : 1).toFixed(2)}×
                    </span>
                  </div>
                </label>
              </div>
              <div className="custom-voice-save-row">
                <span className="custom-voice-saved-note">
                  {selectedCustom
                    ? `Active: ${selectedCustom.name} at ${endpointHost(selectedCustom.endpoint)}`
                    : "No voice API saved yet."}
                </span>
                <div className="custom-voice-form-actions">
                  {selectedCustom && customDirty && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setDraft(draftFrom(selectedCustom))}
                    >
                      Reset
                    </button>
                  )}
                  {selectedCustom && (
                    <button
                      type="button"
                      className="text-button custom-voice-remove"
                      onClick={() => removeCustom(selectedCustom)}
                    >
                      Remove
                    </button>
                  )}
                  <button
                    type="button"
                    className="button-primary small"
                    onClick={saveDraft}
                    disabled={Boolean(selectedCustom) && !customDirty}
                  >
                    <Icon name="check" size={12} />
                    {selectedCustom ? "Save changes" : "Save voice API"}
                  </button>
                </div>
              </div>
            </div>

            <div className="custom-voice-howto">
              <p>
                <strong>Qwen3-TTS</strong> runs on your own computer. Install it yourself with
                vLLM-Omni, SGLang or Libre WebUI, start the server, then paste its address above.
                Any OpenAI-compatible <code>/v1/audio/speech</code> server works the same way.{" "}
                <a href="https://github.com/QwenLM/Qwen3-TTS" target="_blank" rel="noreferrer">
                  Qwen3-TTS on GitHub
                </a>
              </p>
              <code className="custom-voice-code">
                vllm serve Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice --omni --port 8000
              </code>
            </div>
          </div>
        </div>
      )}

      {isSystem && (
        <div className="glass-block is-open">
          <div className="glass-block-body glass-block-body-first">
            <label className="settings-field glass-field">
              <span className="field-label">System voice</span>
              {loadingVoices ? (
                <span className="field-help">Looking for installed voices…</span>
              ) : (
                <select
                  className="settings-select glass-select"
                  value={voice.voiceId}
                  onChange={(event) => patchVoice({ voiceId: event.target.value })}
                  aria-label="System voice"
                >
                  <option value="">Automatic · best installed voice</option>
                  {!systemInstalled && (
                    <option value={voice.voiceId}>{voice.voiceId} (not installed)</option>
                  )}
                  {voices.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name} · {entry.language}
                      {entry.quality === "premium"
                        ? " · Premium"
                        : entry.quality === "enhanced"
                          ? " · Enhanced"
                          : ""}
                    </option>
                  ))}
                </select>
              )}
              <span className="field-help">
                {voices.length > 0
                  ? `${voices.length} installed · ${natural} natural.`
                  : "No system voice list was found. The default voice still speaks."}{" "}
                This voice also works when Kokoro or the voice API is not ready.
              </span>
            </label>
          </div>
        </div>
      )}

      <Collapsible
        title="Playback"
        hint={`${Number(voice.rate).toFixed(2)}× speed`}
        open={open.playback}
        onToggle={() => setOpen((prev) => ({ ...prev, playback: !prev.playback }))}
      >
        <Toggle
          label="Speak replies in voice chat"
          description="Read the answer aloud when the message came from the microphone."
          checked={voice.speakReplies}
          onChange={(next) => patchVoice({ speakReplies: next })}
        />
        <Toggle
          label="Send when I stop talking"
          description="Off: your words stay in the box so you can edit them."
          checked={voice.autoSend}
          onChange={(next) => patchVoice({ autoSend: next })}
        />
        <div className="settings-field glass-field">
          <span className="field-label">Speaking speed</span>
          <div className="settings-inline">
            <input
              className="settings-range"
              type="range"
              min={0.5}
              max={1.7}
              step={0.05}
              value={voice.rate}
              onChange={(event) => patchVoice({ rate: Number(event.target.value) })}
              aria-label="Speaking speed"
            />
            <span className="settings-mono-value">{Number(voice.rate).toFixed(2)}×</span>
          </div>
        </div>
        {isSystem && (
          <div className="settings-field glass-field">
            <span className="field-label">Pitch</span>
            <div className="settings-inline">
              <input
                className="settings-range"
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={voice.pitch}
                onChange={(event) => patchVoice({ pitch: Number(event.target.value) })}
                aria-label="Voice pitch"
              />
              <span className="settings-mono-value">{Number(voice.pitch).toFixed(2)}</span>
            </div>
          </div>
        )}
        <div className="glass-row-end">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              patchVoice({ voiceId: "", rate: 1, pitch: 1 });
              notify("Voice tuning reset");
            }}
          >
            Reset tuning
          </button>
        </div>
      </Collapsible>

      <Collapsible
        title="Listening"
        hint={voice.language || "en-US"}
        open={open.listening}
        onToggle={() => setOpen((prev) => ({ ...prev, listening: !prev.listening }))}
      >
        <label className="settings-field glass-field">
          <span className="field-label">Listening language</span>
          <select
            className="settings-select glass-select"
            value={voice.language || "en-US"}
            onChange={(event) => patchVoice({ language: event.target.value })}
            aria-label="Listening language"
          >
            {VOICE_LANGUAGES.some((entry) => entry.id === voice.language) ? null : (
              <option value={voice.language}>{voice.language}</option>
            )}
            {VOICE_LANGUAGES.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          <span className="field-help">Used when the microphone turns speech into text.</span>
        </label>
      </Collapsible>

      {onOpenLive && (
        <p className="glass-note">
          Lantas Live uses the same voice settings.{" "}
          <button type="button" className="text-button" onClick={onOpenLive}>
            Open Lantas Live settings
          </button>
        </p>
      )}
    </section>
  );
}
