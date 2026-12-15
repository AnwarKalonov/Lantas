import { useEffect, useState } from "react";
import {
  isMacDesktop,
  notchOpen,
  notchSetEnabled,
  notchSetShortcuts,
  notchWidgetsOpenFolder,
} from "../lib/native";
import { acceleratorFromEvent, formatClock, shortcutLabel } from "../lib/notch";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

type Target = "notch" | "chat";

/**
 * The notch is not a second app: it is a window Lantas opens. This pane is the
 * only place that turns it on, so the toggle here is the single source of
 * truth and the native side remembers it before the window is built.
 */
export function NotchSettings() {
  const { state, setSettings, notify } = useStore();
  const notch = state.settings.notch;
  const [recording, setRecording] = useState<Target | null>(null);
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
        setRecording(null);
        setError(null);
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) {
        setError("Use a modifier (⌘, ⌥ or ⌃) plus a key.");
        return;
      }
      void applyShortcut(recording, accelerator);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const applyShortcut = async (target: Target, next: string) => {
    const previous = { notch: notch.shortcut, chat: notch.chatShortcut };
    const other = target === "notch" ? notch.chatShortcut : notch.shortcut;
    setRecording(null);
    setError(null);
    if (next === other) {
      setError("The notch and the chat need different combinations.");
      return;
    }
    const draft =
      target === "notch"
        ? { ...notch, shortcut: next }
        : { ...notch, chatShortcut: next };
    setSettings({ notch: draft });
    setSaved(true);
    if (!native) return;
    const ok = await notchSetShortcuts(draft.shortcut, draft.chatShortcut);
    if (!ok) {
      setSettings({ notch: { ...notch, ...previous } });
      void notchSetShortcuts(previous.notch, previous.chat);
      setSaved(false);
      setError("macOS would not register that combination — another app may own it.");
    }
  };

  const reset = () => {
    void applyShortcut("notch", "Alt+Space");
    void applyShortcut("chat", "Alt+Shift+Space");
  };

  return (
    <section className="settings-section notch-settings">
      <h2>Notch</h2>
      <p className="settings-lede">
        A real window of the Lantas app, not a picture. It sits at the top of the screen and
        stays above other apps, including a full-screen one. Turn it off and the window is not
        built at all.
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
            <span className="nn-settings-kicker">The live window shows</span>
            <strong>Your Mac, not a sample</strong>
            <span className="nn-settings-artist">Music, battery and calendar, read live</span>
            <div className="nn-settings-progress">
              <span />
            </div>
            <div className="nn-settings-pills">
              <span>Home</span>
              <span>Chat</span>
              <span>Today</span>
              <span>Agents</span>
            </div>
          </div>
        </div>
        <div className="nn-settings-caption">
          <span>Shape preview · the real one is live</span>
          <span>Chat inside the notch</span>
          <span>Off means no window</span>
        </div>
      </div>

      <button
        type="button"
        className="toggle-row"
        onClick={() => {
          const next = !notch.enabled;
          setSettings({ notch: { ...notch, enabled: next } });
          if (native) void notchSetEnabled(next);
        }}
      >
        <span className="toggle-text">
          <span className="toggle-label">Show the notch</span>
          <span className="toggle-desc">
            A borderless window at the top of the Mac screen. It never takes focus until you
            click it. Off means no window and no shortcuts.
          </span>
        </span>
        <span className={cx("switch", notch.enabled && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, hideWhenIdle: !notch.hideWhenIdle } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Hide when idle</span>
          <span className="toggle-desc">
            Nothing shows along the top of the screen until the pointer reaches the notch. Then
            the character peeks out and waits for a click.
          </span>
        </span>
        <span className={cx("switch", notch.hideWhenIdle && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, hoverExpand: !notch.hoverExpand } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Open on hover</span>
          <span className="toggle-desc">
            Rest the pointer on the bar and the panel springs open. Move away and it tucks
            back unless you pinned it.
          </span>
        </span>
        <span className={cx("switch", notch.hoverExpand && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <button
        type="button"
        className="toggle-row"
        onClick={() => setSettings({ notch: { ...notch, sound: !(notch.sound ?? true) } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Sounds</span>
          <span className="toggle-desc">
            A short sound when the notch peeks, opens, closes or answers a permission. A dropped
            file makes the character gulp.
          </span>
        </span>
        <span className={cx("switch", (notch.sound ?? true) && "is-on")} aria-hidden="true">
          <span className="switch-knob" />
        </span>
      </button>

      <div className="toggle-row is-static">
        <span className="toggle-text">
          <span className="toggle-label">Sound volume</span>
          <span className="toggle-desc">{Math.round((notch.soundVolume ?? 0.5) * 100)}%</span>
        </span>
        <input
          type="range"
          className="nn-range"
          min={0}
          max={1}
          step={0.05}
          value={notch.soundVolume ?? 0.5}
          onChange={(event) =>
            setSettings({ notch: { ...notch, soundVolume: Number(event.target.value) } })
          }
          aria-label="Sound volume"
        />
      </div>

      <div className="toggle-row is-static">
        <span className="toggle-text">
          <span className="toggle-label">Close by itself</span>
          <span className="toggle-desc">
            After this many seconds without the pointer, the panel folds back to the peek. A
            pinned panel or a waiting card stays.
          </span>
        </span>
        <span className="nn-choice-row">
          {[0, 10, 20, 30, 60].map((seconds) => (
            <button
              key={seconds}
              type="button"
              className={cx("nn-choice", (notch.autoCollapse ?? 20) === seconds && "is-on")}
              onClick={() => setSettings({ notch: { ...notch, autoCollapse: seconds } })}
            >
              {seconds === 0 ? "Off" : `${seconds}s`}
            </button>
          ))}
        </span>
      </div>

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
        onClick={() => setSettings({ notch: { ...notch, showTimer: !notch.showTimer } })}
      >
        <span className="toggle-text">
          <span className="toggle-label">Timer</span>
          <span className="toggle-desc">
            Off by default. When on, Home gets a countdown, the closed notch shows the time
            left, and a chime and a Mac notification tell you when it ends.
          </span>
        </span>
        <span className={cx("switch", notch.showTimer && "is-on")} aria-hidden="true">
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
        <span className="field-label">Keyboard shortcuts</span>
        <p className="settings-lede compact">
          Both work while any app is in front. One opens the notch, the other opens it
          straight into the chat.
        </p>
        <div className="notch-shortcut-grid">
          {(
            [
              { id: "notch" as Target, label: "Open the notch", value: notch.shortcut },
              { id: "chat" as Target, label: "Open the chat", value: notch.chatShortcut },
            ]
          ).map((entry) => (
            <div className="notch-shortcut-card" key={entry.id}>
              <span className="notch-shortcut-name">{entry.label}</span>
              <button
                type="button"
                className={cx(
                  "notch-shortcut-record",
                  recording === entry.id && "is-recording",
                )}
                onClick={() => {
                  setRecording(recording === entry.id ? null : entry.id);
                  setError(null);
                  setSaved(false);
                }}
                aria-label={`Record a new shortcut for ${entry.label.toLowerCase()}`}
              >
                {recording === entry.id ? (
                  <span className="notch-shortcut-listening">
                    <span className="notch-dot" /> Press keys…
                  </span>
                ) : (
                  <kbd>{shortcutLabel(entry.value)}</kbd>
                )}
              </button>
            </div>
          ))}
          <button type="button" className="text-button notch-shortcut-reset" onClick={reset}>
            Reset both
          </button>
        </div>
        {error && <p className="notch-setting-error">{error}</p>}
        {saved && !error && (
          <p className="notch-setting-saved">
            <Icon name="check" size={12} /> Shortcuts saved
          </p>
        )}
        {!native && (
          <p className="settings-lede compact">
            macOS claims the keys in the desktop app. In this browser preview the values are
            stored only.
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
                window.open("/?notch=1&open=1", "_blank", "noopener");
                return;
              }
              void notchOpen("notch").then((ok) => {
                if (!ok) notify("Could not open the notch", "error");
              });
            }}
          >
            <Icon name="monitor" size={13} /> Open the notch
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              if (!native) {
                window.open("/?notch=1&open=1&chat=1", "_blank", "noopener");
                return;
              }
              void notchOpen("chat").then((ok) => {
                if (!ok) notify("Could not open the notch chat", "error");
              });
            }}
          >
            <Icon name="message" size={13} /> Open the chat in it
          </button>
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
            The bar hugs the camera housing on built-in displays and falls back to the top centre on an external monitor. Music follows the Mac's now-playing app, wherever it plays. Calendar and Reminders are read through AppleScript, and battery, CPU and memory stay on this Mac. The camera only turns on when you open the Mirror.
          </p>
        </div>
      </div>
    </section>
  );
}
