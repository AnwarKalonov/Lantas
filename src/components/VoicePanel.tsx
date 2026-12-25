import { useEffect, useState } from "react";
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

/** One voice picker, a speed slider and a sample. Everything else is optional. */
export function VoicePanel({ onOpenLive }: { onOpenLive?: () => void }) {
  const { state, setSettings, notify } = useStore();
  const voice = state.settings.voice;
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [testing, setTesting] = useState(false);
  const [startingInstall, setStartingInstall] = useState(false);
  const [status, setStatus] = useState<KokoroStatus>(() => getKokoroStatus());
  const [showApi, setShowApi] = useState(false);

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
  const kokoroReady = status.state === "ready";
  const kokoroBusy =
    startingInstall || String(status.state) === "installing" || status.state === "loading";

  // One value for the single Voice picker: "kokoro:<id>", "system:<id>" or "custom:<id>".
  const pickerValue = isKokoro
    ? `kokoro:${selectedKokoro.id}`
    : isCustom
      ? `custom:${selectedCustom?.id ?? ""}`
      : `system:${voice.voiceId || ""}`;

  const chooseVoice = (value: string) => {
    const cut = value.indexOf(":");
    const kind = cut > -1 ? value.slice(0, cut) : "";
    const id = cut > -1 ? value.slice(cut + 1) : value;
    if (kind === "kokoro") patchVoice({ engine: "kokoro", kokoroVoice: id });
    else if (kind === "custom") patchVoice({ engine: "custom", customVoiceId: id });
    else if (kind === "system") patchVoice({ engine: "system", voiceId: id });
  };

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
      notify(error instanceof Error ? error.message : "Kokoro could not install.", "error");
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

  const kokoroGroups = Array.from(new Set(KOKORO_VOICES.map((entry) => entry.languageLabel)));
  const customDirty = selectedCustom
    ? draft.endpoint.trim() !== selectedCustom.endpoint.trim() ||
      draft.model.trim() !== selectedCustom.model.trim() ||
      draft.voice.trim() !== selectedCustom.voice.trim() ||
      draft.apiKey.trim() !== selectedCustom.apiKey.trim()
    : Boolean(draft.endpoint.trim());

  const statusLine = isKokoro
    ? kokoroReady
      ? "Kokoro runs on this Mac. No network call when it speaks."
      : status.state === "idle"
        ? "Kokoro is not installed yet. Install once to speak offline."
        : status.message
    : isCustom
      ? selectedCustom
        ? `${selectedCustom.name} · ${endpointHost(selectedCustom.endpoint)}`
        : "No voice API saved yet. Open Advanced below to add one."
      : loadingVoices
        ? "Looking for installed voices…"
        : "Uses a macOS system voice.";

  return (
    <section className="settings-section voice-settings glass-settings voice-simple">
      <header className="settings-head">
        <div>
          <h2>Voice</h2>
          <p className="settings-lede">
            Pick the voice Lantas reads replies with. The microphone in the chat only types
            what you say into the message box. It never sends or speaks.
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

      <div className="glass-block is-open">
        <div className="glass-block-body glass-block-body-first voice-simple-body">
          <label className="settings-field glass-field">
            <span className="field-label">Voice</span>
            <select
              className="settings-select glass-select"
              value={pickerValue}
              onChange={(event) => chooseVoice(event.target.value)}
              aria-label="Voice"
            >
              <optgroup label="Kokoro · local AI">
                {kokoroGroups.flatMap((label) =>
                  KOKORO_VOICES.filter((entry) => entry.languageLabel === label).map((entry) => (
                    <option key={`kokoro:${entry.id}`} value={`kokoro:${entry.id}`}>
                      {entry.name} · {label}
                    </option>
                  )),
                )}
              </optgroup>
              {(voices.length > 0 || isSystem) && (
                <optgroup label="System voices">
                  {isSystem && voice.voiceId && !voices.some((entry) => entry.id === voice.voiceId) && (
                    <option value={`system:${voice.voiceId}`}>Saved system voice</option>
                  )}
                  {voices.map((entry) => (
                    <option key={`system:${entry.id}`} value={`system:${entry.id}`}>
                      {entry.name}
                      {entry.language ? ` · ${entry.language}` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              {voice.customVoices.length > 0 && (
                <optgroup label="Voice API">
                  {voice.customVoices.map((entry) => (
                    <option key={`custom:${entry.id}`} value={`custom:${entry.id}`}>
                      {entry.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <span className="field-help">{statusLine}</span>
          </label>

          {isKokoro && !kokoroReady && (
            <div className={cx("kokoro-status", `is-${status.state}`)}>
              {kokoroBusy && (
                <div className="kokoro-progress" aria-hidden="true">
                  <span style={{ width: `${Math.max(4, Math.min(100, status.progress))}%` }} />
                </div>
              )}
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
                  One download of about 350 MB, then it works offline. Needs Python 3.10–3.13.
                </span>
              </div>
            </div>
          )}

          <label className="settings-field glass-field">
            <span className="field-label">Speaking speed</span>
            <div className="settings-inline">
              <input
                className="settings-range"
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={Number(voice.rate) || 1}
                onChange={(event) => patchVoice({ rate: Number(event.target.value) })}
                aria-label="Speaking speed"
              />
              <span className="settings-mono-value">{Number(voice.rate || 1).toFixed(2)}×</span>
            </div>
          </label>

          <label className="settings-field glass-field">
            <span className="field-label">Dictation and voice language</span>
            <select
              className="settings-select glass-select"
              value={voice.language || "en-US"}
              onChange={(event) => patchVoice({ language: event.target.value })}
              aria-label="Dictation language"
            >
              {VOICE_LANGUAGES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <span className="field-help">The microphone uses this language to hear you.</span>
          </label>
        </div>
      </div>

      <Toggle
        label="Read replies aloud"
        description="Speak answers when you ask with the notch or Lantas Live."
        checked={voice.speakReplies}
        onChange={(next) => patchVoice({ speakReplies: next })}
      />

      <button
        type="button"
        className="text-button voice-advanced-toggle"
        onClick={() => setShowApi((prev) => !prev)}
        aria-expanded={showApi}
      >
        <Icon name={showApi ? "chevronDown" : "chevronRight"} size={12} />
        Advanced: connect a voice API
      </button>

      {showApi && (
        <div className="glass-block is-open custom-voice-block">
          <div className="glass-block-body glass-block-body-first">
            <div className="custom-voice-simple" role="group" aria-label="OpenAI-compatible voice API">
              <label className="custom-voice-field is-wide">
                <span className="field-label">Server URL</span>
                <input
                  className="text-input"
                  type="url"
                  placeholder="http://localhost:8000/v1/audio/speech"
                  value={draft.endpoint}
                  onChange={(event) => patchDraft({ endpoint: event.target.value })}
                />
                <span className="field-help">
                  Any OpenAI-compatible speech server, such as Qwen3-TTS or Kokoro-FastAPI.
                </span>
              </label>
              <div className="custom-voice-grid">
                <label className="custom-voice-field">
                  <span className="field-label">Model</span>
                  <input
                    className="text-input"
                    type="text"
                    placeholder="tts-1"
                    value={draft.model}
                    onChange={(event) => patchDraft({ model: event.target.value })}
                  />
                </label>
                <label className="custom-voice-field">
                  <span className="field-label">Voice or speaker</span>
                  <input
                    className="text-input"
                    type="text"
                    placeholder="alloy"
                    value={draft.voice}
                    onChange={(event) => patchDraft({ voice: event.target.value })}
                  />
                </label>
                <label className="custom-voice-field">
                  <span className="field-label">API key (optional)</span>
                  <input
                    className="text-input"
                    type="password"
                    placeholder="sk-…"
                    value={draft.apiKey}
                    onChange={(event) => patchDraft({ apiKey: event.target.value })}
                  />
                </label>
              </div>
              <div className="custom-voice-save-row">
                <span className="custom-voice-saved-note">
                  {selectedCustom ? `Using ${selectedCustom.name}.` : "No voice API saved yet."}
                </span>
                <div className="custom-voice-form-actions">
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
                    disabled={!draft.endpoint.trim() || (Boolean(selectedCustom) && !customDirty)}
                  >
                    Save voice API
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
