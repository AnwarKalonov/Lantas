import { useEffect, useState } from "react";
import {
  isMacDesktop,
  notchChatShow,
  notchSetShortcut,
  notchWidgetsOpenFolder,
} from "../lib/native";
import {
  acceleratorFromEvent,
  formatClock,
  shortcutLabel,
} from "../lib/notch";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

export function NotchSettings() {
  const { state, setSettings, notify } = useStore();
  const notch = state.settings.notch;
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const native = isMacDesktop();

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2600);
    return () => window.clearTimeout(timer);
  }, [saved]);

  useEffect(() => {
    if (!recording) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setError(null);
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setError("Use a modifier (⌘, ⌥ or ⌃) plus a key.");
        return;
      }
      void applyShortcut(accelerator);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const applyShortcut = async (next: string) => {
    const previous = notch.shortcut;
    if (next === previous) {
      setRecording(false);
      return;
    }
    setSettings({ notch: { ...notch, shortcut: next } });
    setRecording(false);
    setError(null);
    setSaved(true);
    if (!native) return;
    const ok = await notchSetShortcut(next);
    if (!ok) {
      setSettings({ notch: { ...notch, shortcut: previous } });
      void notchSetShortcut(previous);
      setSaved(false);
      setError(
        "macOS would not register that combination — another app may own it. Try another.",
      );
    }
  };

  return (
    <section className="settings-section notch-settings">
      <h2>Notch</h2>
      <p className="settings-lede">
        A native black notch with live music, timers, agents, calendar, shelf, mirror and
        widgets. It opens on hover with a spring, and the chat drops in from the right.
      </p>

      <div
        className="nn-settings-preview"
        data-appearance={notch.appearance ?? "graphite"}
        aria-hidden="true"
      >
        <div className="nn-settings-stage">
          <div className="nn-settings-notch">
            <span className="nn-settings-wing">
              <NotchCharacter settings={state.settings} size={17} />
              <span className="nn-settings-count">2</span>
            </span>
            <span className="nn-settings-gap" />
            <span className="nn-settings-wing is-right">
              <span className="nn-settings-eq">
                <i />
                <i />
                <i />
              </span>
              <span>{formatClock(new Date())}</span>
            </span>
          </div>
          <div className="nn-settings-deck">
            <span className="nn-settings-kicker">Now playing</span>
            <strong>Weightless</strong>
            <span className="nn-settings-artist">Marconi Union</span>
            <div className="nn-settings-progress">
              <span />
            </div>
            <div className="nn-settings-pills">
              <span>Home</span>
              <span>Today</span>
              <span>Agents</span>
              <span>Widgets</span>
            </div>
          </div>
        </div>
        <div className="nn-settings-caption">
          <span>NotchShape geometry</span>
          <span>Spring on hover</span>
          <span>Live activity wings</span>
        </div>
      </div>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, enabled: !notch.enabled } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Show the notch</span>
          <span className="toggle-desc">
            A second, borderless window at the top of the Mac screen. It never takes focus
            until you click it.
          </span>
        </span>
        <span className={cx("switch", notch.enabled && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, agentAlerts: !notch.agentAlerts } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Drop open when an agent starts</span>
          <span className="toggle-desc">
            The bar opens for a few seconds to show what just started, then tucks away unless
            you pinned it.
          </span>
        </span>
        <span className={cx("switch", notch.agentAlerts && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, liveActivity: !notch.liveActivity } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Live activity in the wings</span>
          <span className="toggle-desc">
            Music, a running timer or a charging battery sits beside the camera housing while
            the notch is closed.
          </span>
        </span>
        <span className={cx("switch", notch.liveActivity && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, characters: !notch.characters } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Characters</span>
          <span className="toggle-desc">
            Your chosen Lantas mascot sits in the notch, blinks, works while an agent is
            running and celebrates when a thread finishes.
          </span>
        </span>
        <span className={cx("switch", notch.characters && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <div className="settings-field">
        <span className="field-label">Look</span>
        <p className="settings-lede compact">
          The shape stays native. The look only changes the deck and the ink.
        </p>
        <div className="nn-appearance-row">
          {(
            [
              { id: "graphite", label: "Graphite" },
              { id: "warm", label: "Warm" },
              { id: "frost", label: "Frost" },
              { id: "terminal", label: "Terminal" },
            ] as const
          ).map((look) => (
            <button
              key={look.id}
              type="button"
              className={cx(
                "nn-appearance",
                `is-${look.id}`,
                notch.appearance === look.id && "is-active",
              )}
              onClick={() => setSettings({ notch: { ...notch, appearance: look.id } })}
            >
              <span />
              {look.label}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-field">
        <span className="field-label">Chat shortcut</span>
        <p className="settings-lede compact">
          Works while any app is in front. The chat opens at the right edge; press it again to
          tuck it away.
        </p>
        <div className="notch-shortcut-row">
          <button
            type="button"
            className={cx("notch-shortcut-record", recording && "is-recording")}
            onClick={() => {
              setRecording(true);
              setError(null);
              setSaved(false);
            }}
            aria-label="Record a new chat shortcut"
          >
            {recording ? (
              <span className="notch-shortcut-listening">
                <span className="notch-dot" /> Press keys…
              </span>
            ) : (
              <kbd>{shortcutLabel(notch.shortcut)}</kbd>
            )}
          </button>
          <button
            type="button"
            className="button-primary notch-shortcut-save"
            onClick={() => {
              setRecording((value) => !value);
              setError(null);
            }}
          >
            {recording ? "Cancel" : "Change"}
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => void applyShortcut("Alt+Space")}
          >
            Reset
          </button>
        </div>
        {error && <p className="notch-setting-error">{error}</p>}
        {saved && !error && (
          <p className="notch-setting-saved">
            <Icon name="check" size={12} /> Shortcut saved
          </p>
        )}
        {!native && (
          <p className="settings-lede compact">
            The shortcut is registered by the macOS app. In this browser preview it is stored,
            but macOS cannot claim the keys.
          </p>
        )}
      </div>

      <div className="settings-field">
        <span className="field-label">Try it</span>
        <div className="notch-try-row">
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              if (!native) {
                notify("The notch chat opens in the desktop build");
                return;
              }
              void notchChatShow().then((ok) => {
                if (!ok) notify("Could not open the notch chat", "error");
              });
            }}
          >
            <Icon name="message" size={13} /> Open the side chat
          </button>
          <span className="settings-note">
            {native ? "Uses the shortcut above, not this button." : "Desktop only"}
          </span>
        </div>
      </div>

      <div className="settings-field">
        <span className="field-label">Custom widgets</span>
        <p className="settings-lede compact">
          The Widgets tab reads one JSON file per widget from a folder you own. Drop a file in,
          or make one in the notch; it appears without a restart.
        </p>
        <div className="notch-try-row">
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              if (!native) {
                notify("The widgets folder opens in the Mac app");
                return;
              }
              void notchWidgetsOpenFolder().then((ok) => {
                if (!ok) notify("Could not open the widgets folder", "error");
              });
            }}
          >
            <Icon name="folder" size={13} /> Open widgets folder
          </button>
          <code className="notch-path">~/.lantas/notch/widgets</code>
        </div>
      </div>

      <div className="notch-settings-note">
        <Icon name="monitor" size={15} />
        <div>
          <strong>Built for a Mac.</strong>
          <p>
            The bar hugs the camera housing on built-in displays and falls back to the top
            centre on an external monitor. Music reads Music or Spotify, Calendar and Reminders
            are read through AppleScript, and battery, CPU and memory stay on this Mac. The
            camera only turns on when you open the Mirror.
          </p>
        </div>
      </div>
    </section>
  );
}
