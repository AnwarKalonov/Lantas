import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import {
  DEFAULT_KOKORO_VOICE,
  KOKORO_VOICES,
  kokoroVoice,
  loadVoices,
  speakFromSettings,
  stopSpeaking,
  subscribeKokoroStatus,
  type KokoroStatus,
  type VoiceInfo,
} from "../lib/voice";
import { Icon } from "./Icons";
import { kokoroBundleReady } from "../lib/kokoro";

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

  const isKokoro = voice.engine !== "system";
  const selectedKokoro = kokoroVoice(voice.kokoroVoice || DEFAULT_KOKORO_VOICE);
  const systemInstalled = !voice.voiceId || voices.some((entry) => entry.id === voice.voiceId);
  const natural = voices.filter((entry) => entry.quality !== "default").length;

  const preview = async () => {
    if (testing) {
      await stopSpeaking();
      setTesting(false);
      return;
    }
    setTesting(true);
    const ok = await speakFromSettings(SAMPLE, voice);
    if (status.state === "error" && isKokoro) {
      notify("Kokoro could not load — the system voice was used instead", "error");
    } else if (!ok) {
      notify("This device has no voice to play. Pick another voice.", "error");
    }
    setTesting(false);
  };

  const groups = Array.from(new Set(KOKORO_VOICES.map((entry) => entry.languageLabel)));

  return (
    <section className="settings-section voice-settings glass-settings">
      <header className="settings-head">
        <div>
          <h2>Voice</h2>
          <p className="settings-lede">
            Kokoro is a local neural voice that runs in Lantas with no key. Pick a voice, then talk
            with the Talk button in the composer.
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
        hint={isKokoro ? "Kokoro · local AI" : "System voices"}
        open={open.engine}
        onToggle={() => setOpen((prev) => ({ ...prev, engine: !prev.engine }))}
      >
        <div className="engine-switch" role="radiogroup" aria-label="Voice engine">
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
            aria-checked={!isKokoro}
            className={cx("engine-option", !isKokoro && "is-active")}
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
              max={isKokoro ? 1.7 : 1.7}
              step={0.05}
              value={voice.rate}
              onChange={(event) => patchVoice({ rate: Number(event.target.value) })}
              aria-label="Speaking speed"
            />
            <span className="settings-mono-value">{Number(voice.rate).toFixed(2)}×</span>
          </div>
        </div>
        {!isKokoro && (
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
          Lantas Live uses the voice you pick here.{" "}
          <button type="button" className="text-button" onClick={onOpenLive}>
            Open Lantas Live settings
          </button>
        </p>
      )}
    </section>
  );
}
