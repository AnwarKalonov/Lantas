import { useEffect, useState, type CSSProperties } from "react";
import {
  isMacDesktop,
  notchOpen,
  notchSetEnabled,
  notchSetScale,
  notchSetShortcuts,
  notchWidgetsOpenFolder,
} from "../lib/native";
import { acceleratorFromEvent, formatClock, shortcutLabel } from "../lib/notch";
import { useStore } from "../lib/store";
import type { NotchAppearance, NotchCollapsedContent } from "../lib/types";
import { cx } from "../lib/util";
import { Icon } from "./Icons";
import { NotchCharacter } from "./NotchCharacter";

type Target = "notch" | "chat";

const LOOKS: { id: NotchAppearance; label: string; note: string }[] = [
  { id: "graphite", label: "Graphite", note: "True black" },
  { id: "warm", label: "Warm", note: "Soft black" },
  { id: "frost", label: "Frost", note: "Cool ink" },
  { id: "terminal", label: "Terminal", note: "Green ink" },
];

const COLLAPSED_MODES: { id: NotchCollapsedContent; label: string; note: string }[] = [
  { id: "both", label: "Time + agents", note: "Clock and running progress" },
  { id: "time", label: "Time only", note: "Just the clock" },
  { id: "agents", label: "Agents only", note: "Progress while work runs" },
  { id: "clean", label: "Clean", note: "No clock or progress" },
];

const SIZES = [
  { label: "Small", value: 0.85 },
  { label: "Cozy", value: 1 },
  { label: "Large", value: 1.2 },
];

const MIN_SCALE = 0.75;
const MAX_SCALE = 1.35;

function ToggleRow({
  label,
  desc,
  on,
  onClick,
}: {
  label: string;
  desc: string;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="toggle-row" onClick={onClick}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        <span className="toggle-desc">{desc}</span>
      </span>
      <span className={cx("switch", on && "is-on")} aria-hidden="true">
        <span className="switch-knob" />
      </span>
    </button>
  );
}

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

  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(notch.scale) || 1));
  const appearance = (notch.appearance ?? "graphite") as NotchAppearance;
  const look = LOOKS.find((entry) => entry.id === appearance) ?? LOOKS[0];
  const collapsed = (notch.collapsedContent ?? "both") as NotchCollapsedContent;
  const sizeName = scale < 0.93 ? "Small" : scale > 1.08 ? "Large" : "Cozy";
  // The preview is smaller than the real window, so the size range is folded
  // into it: the shape still visibly grows and shrinks as the slider moves.
  const previewScale = 0.86 + (scale - 1) * 0.55;
  const fill = `${((scale - MIN_SCALE) / (MAX_SCALE - MIN_SCALE)) * 100}%`;
  const volume = notch.soundVolume ?? 0.5;

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2600);
    return () => window.clearTimeout(timer);
  }, [saved]);

  // The native side keeps the click area the same size as the drawn shape.
  useEffect(() => {
    if (!native) return;
    void notchSetScale(scale);
  }, [native, scale]);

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
      target === "notch" ? { ...notch, shortcut: next } : { ...notch, chatShortcut: next };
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

  const resetShortcuts = async () => {
    const draft = { ...notch, shortcut: "Alt+Space", chatShortcut: "Alt+Shift+Space" };
    setRecording(null);
    setError(null);
    setSettings({ notch: draft });
    setSaved(true);
    if (!native) return;
    const ok = await notchSetShortcuts(draft.shortcut, draft.chatShortcut);
    if (!ok) {
      setSettings({ notch });
      setSaved(false);
      setError("macOS would not register the default combination — another app may own it.");
    }
  };

  const setSize = (value: number) => {
    const next = Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, value)) * 100) / 100;
    setSettings({ notch: { ...notch, scale: next } });
  };

  return (
    <section className="settings-section notch-settings nnc">
      <div className="nnc-hero" data-appearance={appearance}>
        <div className="nnc-stage" aria-hidden="true">
          <div className="nnc-preview" style={{ transform: `scale(${previewScale})` }}>
            <div className="nnc-notch">
              <span className="nnc-wing">
                <NotchCharacter settings={state.settings} size={15} />
                <span className="nnc-badge">2</span>
              </span>
              <span className="nnc-gap" />
              <span className="nnc-wing is-right">
                <span className="nnc-eq">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{formatClock(new Date())}</span>
              </span>
            </div>
            <div className="nnc-deck">
              <span className="nnc-kicker">The live window shows</span>
              <strong>Your Mac, not a sample</strong>
              <span className="nnc-sub">Music, battery and calendar, read live</span>
              <div className="nnc-bar">
                <span />
              </div>
              <div className="nnc-pills">
                <span>Home</span>
                <span>Chat</span>
                <span>Today</span>
                <span>Agents</span>
              </div>
            </div>
          </div>
        </div>
        <div className="nnc-hero-foot">
          <span className="nnc-chip">
            <span className="nnc-swatch" data-appearance={appearance} />
            {look.label}
          </span>
          <span className="nnc-chip">
            {sizeName} · {Math.round(scale * 100)}%
          </span>
          <span className="nnc-hero-note">Fixed to the top of the Mac</span>
        </div>
      </div>

      <div className="nnc-heading">
        <h2>Notch</h2>
        <p className="settings-lede">
          A real window of the Lantas app, not a picture. It sits on the top edge of the Mac and
          stays above other apps, including a full-screen one. Turn it off and the window is not
          built at all.
        </p>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">Size</span>
            <span className="nnc-card-sub">
              Make the notch smaller or bigger. The window stays put; the shape grows around the
              top edge.
            </span>
          </div>
          <span className="nnc-value">{Math.round(scale * 100)}%</span>
        </div>
        <div className="nnc-sizes" role="group" aria-label="Notch size">
          {SIZES.map((size) => (
            <button
              key={size.label}
              type="button"
              className={cx("nnc-size", Math.abs(scale - size.value) < 0.025 && "is-active")}
              onClick={() => setSize(size.value)}
              aria-pressed={Math.abs(scale - size.value) < 0.025}
            >
              <span className={cx("nnc-size-mark", `is-${size.label.toLowerCase()}`)} />
              {size.label}
            </button>
          ))}
        </div>
        <div className="nnc-slider-row">
          <span>75%</span>
          <input
            type="range"
            className="nnc-range"
            min={MIN_SCALE}
            max={MAX_SCALE}
            step={0.01}
            value={scale}
            style={{ "--fill": fill } as CSSProperties}
            onChange={(event) => setSize(Number(event.target.value))}
            aria-label="Notch size"
          />
          <span>135%</span>
        </div>
        <div className="nnc-card-foot">
          <span>Fine tune with the slider. 100% is the designed shape.</span>
          {Math.abs(scale - 1) > 0.005 && (
            <button type="button" className="nnc-link" onClick={() => setSize(1)}>
              Reset to 100%
            </button>
          )}
        </div>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">Look</span>
            <span className="nnc-card-sub">
              The shape stays native. The look changes the deck and the ink.
            </span>
          </div>
        </div>
        <div className="nnc-looks" role="group" aria-label="Notch look">
          {LOOKS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={cx("nnc-look", appearance === entry.id && "is-active")}
              onClick={() => setSettings({ notch: { ...notch, appearance: entry.id } })}
              aria-pressed={appearance === entry.id}
            >
              <span className="nnc-look-dot" data-look={entry.id}>
                <i />
              </span>
              <span className="nnc-look-name">{entry.label}</span>
              <span className="nnc-look-note">{entry.note}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">Collapsed notch</span>
            <span className="nnc-card-sub">
              What sits beside the camera housing while the panel is closed. Hover opens the panel;
              moving the pointer away folds it again.
            </span>
          </div>
        </div>
        <div className="nnc-closed-grid" role="group" aria-label="Collapsed notch">
          {COLLAPSED_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={cx("nnc-closed", collapsed === mode.id && "is-active")}
              onClick={() => setSettings({ notch: { ...notch, collapsedContent: mode.id } })}
              aria-pressed={collapsed === mode.id}
            >
              <span className={cx("nnc-closed-visual", `is-${mode.id}`)} aria-hidden="true">
                <i className="nnc-closed-mark" />
                <i className="nnc-closed-right" />
              </span>
              <span className="nnc-closed-copy">
                <strong>{mode.label}</strong>
                <span>{mode.note}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">Manners</span>
            <span className="nnc-card-sub">When it shows, and how it answers the pointer.</span>
          </div>
        </div>
        <div className="nnc-rows">
          <ToggleRow
            label="Show the notch"
            desc="A borderless window on the top edge of the Mac. It never takes focus until you click it. Off means no window and no shortcuts."
            on={notch.enabled}
            onClick={() => {
              const next = !notch.enabled;
              setSettings({ notch: { ...notch, enabled: next } });
              if (native) void notchSetEnabled(next);
            }}
          />
          <ToggleRow
            label="Hide when idle"
            desc="Nothing shows until the pointer reaches the notch. Then the compact pill peeks out and waits for a hover or click."
            on={notch.hideWhenIdle}
            onClick={() =>
              setSettings({ notch: { ...notch, hideWhenIdle: !notch.hideWhenIdle } })
            }
          />
          <ToggleRow
            label="Open on hover"
            desc="Rest the pointer on the notch and the panel opens. Move the pointer away and it folds back unless you pinned it."
            on={notch.hoverExpand}
            onClick={() => setSettings({ notch: { ...notch, hoverExpand: !notch.hoverExpand } })}
          />
          <ToggleRow
            label="Drop open when an agent starts"
            desc="The bar opens for a few seconds to show what just started, then tucks away unless you pinned it."
            on={notch.agentAlerts}
            onClick={() => setSettings({ notch: { ...notch, agentAlerts: !notch.agentAlerts } })}
          />
        </div>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">What it shows</span>
            <span className="nnc-card-sub">The character, the live wings and the sounds.</span>
          </div>
        </div>
        <div className="nnc-rows">
          <ToggleRow
            label="Characters"
            desc="Your chosen Lantas mascot sits in the notch, blinks, works while an agent is running and celebrates when a thread finishes."
            on={notch.characters}
            onClick={() => setSettings({ notch: { ...notch, characters: !notch.characters } })}
          />
          <ToggleRow
            label="Live activity in the wings"
            desc="Music, a running timer or a charging battery sits beside the camera housing while the notch is closed."
            on={notch.liveActivity}
            onClick={() =>
              setSettings({ notch: { ...notch, liveActivity: !notch.liveActivity } })
            }
          />
          <ToggleRow
            label="Timer"
            desc="Off by default. When on, Home gets a countdown, the closed notch shows the time left, and a chime and a Mac notification tell you when it ends."
            on={notch.showTimer}
            onClick={() => setSettings({ notch: { ...notch, showTimer: !notch.showTimer } })}
          />
          <ToggleRow
            label="Sounds"
            desc="A short sound when the notch peeks, opens, closes or answers a permission. A dropped file makes the character gulp."
            on={notch.sound ?? true}
            onClick={() => setSettings({ notch: { ...notch, sound: !(notch.sound ?? true) } })}
          />
        </div>
        <div className="nnc-subrow">
          <div className="nnc-subrow-text">
            <span>Sound volume</span>
            <span>{Math.round(volume * 100)}%</span>
          </div>
          <input
            type="range"
            className="nnc-range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            style={{ "--fill": `${volume * 100}%` } as CSSProperties}
            onChange={(event) =>
              setSettings({ notch: { ...notch, soundVolume: Number(event.target.value) } })
            }
            aria-label="Sound volume"
          />
        </div>
        <div className="nnc-subrow is-wrap">
          <div className="nnc-subrow-text is-grow">
            <span>Close by itself</span>
            <span className="nnc-subrow-desc">
              After this many seconds without the pointer, the panel folds back to the peek. A
              pinned panel or a waiting card stays.
            </span>
          </div>
          <span className="nnc-chips" role="group" aria-label="Close by itself">
            {[0, 10, 20, 30, 60].map((seconds) => (
              <button
                key={seconds}
                type="button"
                className={cx("nnc-chip-btn", (notch.autoCollapse ?? 20) === seconds && "is-on")}
                onClick={() => setSettings({ notch: { ...notch, autoCollapse: seconds } })}
                aria-pressed={(notch.autoCollapse ?? 20) === seconds}
              >
                {seconds === 0 ? "Off" : `${seconds}s`}
              </button>
            ))}
          </span>
        </div>
      </div>

      <div className="nnc-card">
        <div className="nnc-card-head">
          <div>
            <span className="nnc-card-title">Keyboard shortcuts</span>
            <span className="nnc-card-sub">
              Both work while any app is in front. One opens the notch, the other opens it straight
              into the chat.
            </span>
          </div>
          <button type="button" className="nnc-link" onClick={() => void resetShortcuts()}>
            Reset both
          </button>
        </div>
        <div className="nnc-keys">
          {(
            [
              { id: "notch" as Target, label: "Open the notch", value: notch.shortcut, icon: "monitor" as const },
              { id: "chat" as Target, label: "Open the chat", value: notch.chatShortcut, icon: "message" as const },
            ]
          ).map((entry) => (
            <div className="nnc-key" key={entry.id}>
              <span className="nnc-key-icon">
                <Icon name={entry.icon} size={14} />
              </span>
              <span className="nnc-key-label">{entry.label}</span>
              <button
                type="button"
                className={cx("nnc-key-record", recording === entry.id && "is-recording")}
                onClick={() => {
                  setRecording(recording === entry.id ? null : entry.id);
                  setError(null);
                  setSaved(false);
                }}
                aria-label={`Record a new shortcut for ${entry.label.toLowerCase()}`}
              >
                {recording === entry.id ? (
                  <span className="nnc-listening">
                    <span className="nnc-pulse" /> Press keys…
                  </span>
                ) : (
                  <kbd>{shortcutLabel(entry.value)}</kbd>
                )}
              </button>
            </div>
          ))}
        </div>
        {error && <p className="notch-setting-error">{error}</p>}
        {saved && !error && (
          <p className="notch-setting-saved">
            <Icon name="check" size={12} /> Shortcuts saved
          </p>
        )}
        {!native && (
          <p className="nnc-foot-note">
            macOS claims the keys in the desktop app. In this browser preview the values are stored
            only.
          </p>
        )}
      </div>

      <div className="nnc-actions">
        <button
          type="button"
          className="nnc-action"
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
          <span className="nnc-action-icon">
            <Icon name="monitor" size={15} />
          </span>
          <span className="nnc-action-text">
            <strong>Open the notch</strong>
            <span>See the real shape on this Mac</span>
          </span>
        </button>
        <button
          type="button"
          className="nnc-action"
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
          <span className="nnc-action-icon">
            <Icon name="message" size={15} />
          </span>
          <span className="nnc-action-text">
            <strong>Open the chat in it</strong>
            <span>Talk from the side chat</span>
          </span>
        </button>
        <button
          type="button"
          className="nnc-action"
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
          <span className="nnc-action-icon">
            <Icon name="folder" size={15} />
          </span>
          <span className="nnc-action-text">
            <strong>Widgets folder</strong>
            <span>~/.lantas/notch/widgets</span>
          </span>
        </button>
      </div>

      <div className="notch-settings-note">
        <Icon name="monitor" size={15} />
        <div>
          <strong>Built for a Mac.</strong>
          <p>
            The bar hugs the camera housing on built-in displays and falls back to the top centre on
            an external monitor. Music follows the Mac's now-playing app, wherever it plays.
            Calendar and Reminders are read through AppleScript, and battery, CPU and memory stay on
            this Mac. The camera only turns on when you open the Mirror.
          </p>
        </div>
      </div>
    </section>
  );
}
