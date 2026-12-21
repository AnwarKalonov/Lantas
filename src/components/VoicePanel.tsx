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
  type KokoroStatus,
  type VoiceInfo,
} from "../lib/voice";
import { Icon } from "./Icons";
import { kokoroBundleReady } from "../lib/kokoro";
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

type PresetFields = Pick<
  CustomVoice,
  "endpoint" | "model" | "voice" | "language" | "instructions" | "refAudio" | "refText"
>;

interface CustomPreset {
  id: string;
  label: string;
  note: string;
  fields: PresetFields;
}

const CUSTOM_PRESETS: CustomPreset[] = [
  {
    id: "qwen-custom",
    label: "Qwen3-TTS CustomVoice",
    note: "Use a built-in speaker such as Vivian or Ryan.",
    fields: {
      endpoint: "http://localhost:8000/v1/audio/speech",
      model: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
      voice: "Vivian",
      language: "English",
      instructions: "",
      refAudio: "",
      refText: "",
    },
  },
  {
    id: "qwen-design",
    label: "Qwen3-TTS VoiceDesign",
    note: "Describe the voice you want in words.",
    fields: {
      endpoint: "http://localhost:8000/v1/audio/speech",
      model: "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
      voice: "",
      language: "English",
      instructions: "A warm, calm female voice with a slight British accent.",
      refAudio: "",
      refText: "",
    },
  },
  {
    id: "qwen-clone",
    label: "Qwen3-TTS Base (clone)",
    note: "Clone a voice from a short reference clip and its transcript.",
    fields: {
      endpoint: "http://localhost:8000/v1/audio/speech",
      model: "Qwen/Qwen3-TTS-12Hz-1.7B-Base",
      voice: "",
      language: "English",
      instructions: "",
      refAudio: "",
      refText: "",
    },
  },
  {
    id: "openai",
    label: "OpenAI-compatible server",
    note: "Any server with a speech endpoint and your own model.",
    fields: {
      endpoint: "http://localhost:8000/v1/audio/speech",
      model: "",
      voice: "",
      language: "English",
      instructions: "",
      refAudio: "",
      refText: "",
    },
  },
];

type Draft = CustomVoice & { preset: string };

function newDraft(preset: CustomPreset): Draft {
  return {
    id: uid("cv"),
    name: "",
    apiKey: "",
    speed: 1,
    ...preset.fields,
    preset: preset.id,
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
  const [status, setStatus] = useState<KokoroStatus>({
    state: "idle",
    progress: 0,
    message: "Kokoro loads when you first speak.",
  });
  const [form, setForm] = useState<Draft | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({
    engine: true,
    playback: true,
    listening: false,
  });

  useEffect(() => subscribeKokoroStatus(setStatus), []);

  useEffect(() => {
    let alive = true;
    void kokoroBundleReady().then((ready) => {
      if (!alive) return;
      setStatus((previous) => {
        if (previous.state !== "idle") return previous;
        return ready
          ? {
              state: "ready",
              progress: 100,
              message: "Kokoro is installed on this Mac and runs offline. It loads the first time you speak.",
            }
          : {
              state: "error",
              progress: 0,
              message: "The bundled Kokoro voice files are missing from this build.",
            };
      });
    });
    return () => {
      alive = false;
    };
  }, []);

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

  const isKokoro = voice.engine === "kokoro";
  const isCustom = voice.engine === "custom";
  const isSystem = voice.engine === "system";
  const selectedKokoro = kokoroVoice(voice.kokoroVoice || DEFAULT_KOKORO_VOICE);
  const selectedCustom =
    voice.customVoices.find((item) => item.id === voice.customVoiceId) ??
    voice.customVoices[0] ??
    null;
  const systemInstalled = !voice.voiceId || voices.some((entry) => entry.id === voice.voiceId);
  const natural = voices.filter((entry) => entry.quality !== "default").length;
  const engineHint = isKokoro
    ? "Kokoro · local AI"
    : isCustom
      ? selectedCustom
        ? `${selectedCustom.name} · custom server`
        : "Custom voice · your server"
      : "System voices";
  const editing = form ? voice.customVoices.some((item) => item.id === form.id) : false;

  const preview = async () => {
    if (testing) {
      await stopSpeaking();
      setTesting(false);
      return;
    }
    if (isCustom && !selectedCustom) {
      notify("Add a custom voice first, then press Play sample.", "error");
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

  const patchDraft = (patch: Partial<Draft>) =>
    setForm((current) => (current ? { ...current, ...patch } : current));

  const applyPreset = (preset: CustomPreset) =>
    setForm((current) =>
      current ? { ...current, ...preset.fields, preset: preset.id } : current,
    );

  const saveDraft = () => {
    if (!form) return;
    const name = form.name.trim();
    const endpoint = form.endpoint.trim();
    if (!name) {
      notify("Give the voice a name.", "error");
      return;
    }
    if (!/^https?:\/\//i.test(endpoint)) {
      notify("Enter the server URL, for example http://localhost:8000/v1/audio/speech.", "error");
      return;
    }
    const speedValue = Number.isFinite(form.speed) ? Math.min(2, Math.max(0.5, form.speed)) : 1;
    const next: CustomVoice = {
      id: form.id || uid("cv"),
      name,
      endpoint,
      model: form.model.trim(),
      voice: form.voice.trim(),
      language: form.language.trim() || "English",
      instructions: form.instructions.trim(),
      refAudio: form.refAudio.trim(),
      refText: form.refText.trim(),
      apiKey: form.apiKey.trim(),
      speed: speedValue,
    };
    const exists = voice.customVoices.some((item) => item.id === next.id);
    const customVoices = exists
      ? voice.customVoices.map((item) => (item.id === next.id ? next : item))
      : [...voice.customVoices, next];
    patchVoice({ engine: "custom", customVoices, customVoiceId: next.id });
    setForm(null);
    notify(exists ? `Updated ${name}` : `Added ${name}`);
  };

  const removeVoice = (id: string) => {
    const target = voice.customVoices.find((item) => item.id === id);
    if (!target) return;
    if (!window.confirm(`Delete “${target.name}”?`)) return;
    const customVoices = voice.customVoices.filter((item) => item.id !== id);
    const customVoiceId =
      voice.customVoiceId === id ? (customVoices[0]?.id ?? "") : voice.customVoiceId;
    patchVoice({ customVoices, customVoiceId });
    if (form?.id === id) setForm(null);
    notify(`Deleted ${target.name}`);
  };

  const groups = Array.from(new Set(KOKORO_VOICES.map((entry) => entry.languageLabel)));
  const activePreset = form
    ? CUSTOM_PRESETS.find((preset) => preset.id === form.preset)
    : undefined;

  return (
    <section className="settings-section voice-settings glass-settings">
      <header className="settings-head">
        <div>
          <h2>Voice</h2>
          <p className="settings-lede">
            Kokoro is a local neural voice that runs in Lantas with no key. You can also add your
            own voice server, such as Qwen3-TTS. Pick a voice, then talk with the Talk button in the
            composer.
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
            <span className="engine-option-sub">On-device model · offline · no key</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={isCustom}
            className={cx("engine-option", isCustom && "is-active")}
            onClick={() => patchVoice({ engine: "custom" })}
          >
            <span className="engine-option-title">
              <Icon name="mic" size={14} />
              Custom voice
            </span>
            <span className="engine-option-sub">Qwen3-TTS · your own server</span>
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
        {isKokoro && (
          <div className={cx("kokoro-status", `is-${status.state}`)}>
            <div className="kokoro-status-row">
              <span className="kokoro-status-dot" aria-hidden="true" />
              <span className="kokoro-status-text">
                {status.state === "ready"
                  ? "Kokoro is installed on this Mac and runs offline."
                  : status.message}
              </span>
            </div>
            {status.state === "loading" && (
              <div className="kokoro-progress" aria-hidden="true">
                <span style={{ width: `${Math.max(4, status.progress)}%` }} />
              </div>
            )}
          </div>
        )}
        {isCustom && (
          <div className="kokoro-status is-ready">
            <div className="kokoro-status-row">
              <span className="kokoro-status-dot" aria-hidden="true" />
              <span className="kokoro-status-text">
                {selectedCustom
                  ? `Lantas speaks through ${selectedCustom.name} at ${endpointHost(selectedCustom.endpoint)}.`
                  : "Add a voice server below. Qwen3-TTS and any OpenAI-compatible speech server work."}
              </span>
            </div>
          </div>
        )}
      </Collapsible>

      {isKokoro ? (
        <div className="glass-block is-open">
          <div className="glass-block-body glass-block-body-first">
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
                    {KOKORO_VOICES.filter((entry) => entry.languageLabel === label).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name} · {entry.gender}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="field-help">
                {KOKORO_VOICES.length} voices · {selectedKokoro.name} is{" "}
                {selectedKokoro.gender.toLowerCase()} {selectedKokoro.languageLabel}. The 82M model and
                every voice ship inside Lantas and run on this device with no network call.
              </span>
            </label>
          </div>
        </div>
      ) : isCustom ? (
        <div className="glass-block is-open custom-voice-block">
          <div className="glass-block-body glass-block-body-first">
            {voice.customVoices.length === 0 ? (
              <p className="custom-voice-empty">
                No custom voices yet. Add a Qwen3-TTS server or any OpenAI-compatible voice server
                below.
              </p>
            ) : (
              <div className="custom-voice-list" role="radiogroup" aria-label="Custom voice">
                {voice.customVoices.map((item) => {
                  const active = selectedCustom?.id === item.id;
                  const meta = [item.model || "OpenAI-compatible", endpointHost(item.endpoint)]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <div
                      key={item.id}
                      className={cx("custom-voice-item", active && "is-active")}
                    >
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
                          aria-label={`Edit ${item.name}`}
                          title="Edit"
                          onClick={() => setForm({ ...item, preset: "" })}
                        >
                          <Icon name="pencil" size={13} />
                        </button>
                        <button
                          type="button"
                          className="custom-voice-icon"
                          aria-label={`Delete ${item.name}`}
                          title="Delete"
                          onClick={() => removeVoice(item.id)}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {form ? (
              <div
                className="custom-voice-editor"
                role="group"
                aria-label={editing ? "Edit custom voice" : "New custom voice"}
              >
                <div className="custom-voice-presets" role="group" aria-label="Voice presets">
                  {CUSTOM_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={cx(
                        "custom-voice-preset",
                        form.preset === preset.id && "is-active",
                      )}
                      onClick={() => applyPreset(preset)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="custom-voice-preset-note">
                  {activePreset?.note ?? "Edit the fields for this server."}
                </p>
                <div className="custom-voice-grid">
                  <label className="custom-voice-field">
                    <span className="field-label">Name</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.name}
                      placeholder="My Qwen voice"
                      onChange={(event) => patchDraft({ name: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Server URL</span>
                    <input
                      className="text-input"
                      type="url"
                      value={form.endpoint}
                      placeholder="http://localhost:8000/v1/audio/speech"
                      spellCheck={false}
                      onChange={(event) => patchDraft({ endpoint: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Model</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.model}
                      placeholder="Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
                      spellCheck={false}
                      onChange={(event) => patchDraft({ model: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Speaker or voice</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.voice}
                      placeholder="Vivian"
                      spellCheck={false}
                      onChange={(event) => patchDraft({ voice: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Language</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.language}
                      placeholder="English"
                      spellCheck={false}
                      onChange={(event) => patchDraft({ language: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Speed multiplier</span>
                    <input
                      className="text-input"
                      type="number"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={form.speed}
                      onChange={(event) =>
                        patchDraft({
                          speed: Number.isFinite(Number(event.target.value))
                            ? Number(event.target.value)
                            : 1,
                        })
                      }
                    />
                  </label>
                  <label className="custom-voice-field is-wide">
                    <span className="field-label">Style instructions</span>
                    <textarea
                      className="text-input"
                      rows={2}
                      value={form.instructions}
                      placeholder="Speak in a calm, warm tone."
                      onChange={(event) => patchDraft({ instructions: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Reference audio URL</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.refAudio}
                      placeholder="https://…/voice.wav"
                      spellCheck={false}
                      onChange={(event) => patchDraft({ refAudio: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field">
                    <span className="field-label">Reference transcript</span>
                    <input
                      className="text-input"
                      type="text"
                      value={form.refText}
                      placeholder="Words spoken in the clip"
                      onChange={(event) => patchDraft({ refText: event.target.value })}
                    />
                  </label>
                  <label className="custom-voice-field is-wide">
                    <span className="field-label">API key (optional)</span>
                    <input
                      className="text-input"
                      type="password"
                      value={form.apiKey}
                      placeholder="Only for a hosted server"
                      autoComplete="off"
                      onChange={(event) => patchDraft({ apiKey: event.target.value })}
                    />
                  </label>
                </div>
                <span className="field-help">
                  The endpoint takes POST with JSON like OpenAI&apos;s speech API. Empty fields are
                  not sent. Reference audio and its transcript clone a voice with a Base model.
                </span>
                <div className="custom-voice-form-actions">
                  <button type="button" className="text-button" onClick={() => setForm(null)}>
                    Cancel
                  </button>
                  <button type="button" className="button-primary small" onClick={saveDraft}>
                    {editing ? "Save changes" : "Save voice"}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="custom-voice-add"
                onClick={() => setForm(newDraft(CUSTOM_PRESETS[0]))}
              >
                <Icon name="plus" size={13} />
                Add voice
              </button>
            )}

            <div className="custom-voice-howto">
              <p>
                <strong>Qwen3-TTS</strong> runs on your own computer. Start a server, then add its
                address above.
              </p>
              <code className="custom-voice-code">
                vllm serve Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice --omni --port 8000
              </code>
              <p>
                vLLM-Omni, SGLang and Libre WebUI work.{" "}
                <a
                  href="https://github.com/QwenLM/Qwen3-TTS"
                  target="_blank"
                  rel="noreferrer"
                >
                  Qwen3-TTS on GitHub
                </a>
              </p>
            </div>
          </div>
        </div>
      ) : (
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
                Kokoro falls back to this voice if the model cannot load.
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
          Lantas Live uses the Kokoro or system voice you pick here. Custom voices play in Lantas
          chat.{" "}
          <button type="button" className="text-button" onClick={onOpenLive}>
            Open Lantas Live settings
          </button>
        </p>
      )}
    </section>
  );
}
