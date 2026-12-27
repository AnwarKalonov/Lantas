/**
 * The notch settings page, inside Lantas Settings.
 *
 * Ported from TheBoredTeam/boring.notch
 * (boringNotch/components/Settings/SettingsView.swift). GPL-3.0; see
 * THIRD_PARTY_NOTICES.md. The sections, labels and controls follow that page;
 * the values live in settings.notch.boring and the Lantas block in General
 * keeps the switches Lantas adds (show the notch, shortcuts, actions).
 *
 * The section list is exported so the Lantas settings bar can list every
 * section as its own entry instead of drawing a second rail inside the page.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import pkg from "../../package.json";
import {
  isMacDesktop,
  notchHelperStatus,
  notchOpen,
  notchRestartHelper,
  notchReveal,
  notchSetEnabled,
  notchSetShortcuts,
  notchWidgetsOpenFolder,
  openExternal,
  type NotchHelperStatus,
} from "../lib/native";
import { acceleratorFromEvent, shortcutLabel } from "../lib/notch";
import { listScreenApps } from "../lib/screenControl";
import {
  BORING_ACCENTS,
  BORING_HIDE_LABELS,
  BORING_HEIGHT_LABELS,
  BORING_MEDIA_LABELS,
  BORING_MIRROR_LABELS,
  BORING_MUSIC_CONTROLS,
  BORING_MUSIC_LABELS,
  BORING_OPTION_KEY_LABELS,
  BORING_SHARE_PROVIDERS,
  BORING_SLIDER_LABELS,
  BORING_SNEAK_PEEK_LABELS,
} from "../lib/notchBoring";
import { useStore } from "../lib/store";
import type {
  BoringHeightMode,
  BoringHideNotchOption,
  BoringMediaController,
  BoringMirrorShape,
  BoringMusicControl,
  BoringNotchSettings,
  BoringOptionKeyAction,
  BoringSliderColor,
  BoringSneakPeekStyle,
} from "../lib/types";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";

export type NotchSectionId =
  | "general"
  | "appearance"
  | "media"
  | "calendar"
  | "hud"
  | "battery"
  | "shelf"
  | "shortcuts"
  | "advanced"
  | "about";

export const NOTCH_SECTIONS: { id: NotchSectionId; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "appearance", label: "Appearance", icon: "eye" },
  { id: "media", label: "Media", icon: "play" },
  { id: "calendar", label: "Calendar", icon: "calendar" },
  { id: "hud", label: "HUDs", icon: "sun" },
  { id: "battery", label: "Battery", icon: "battery" },
  { id: "shelf", label: "Shelf", icon: "tray" },
  { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
  { id: "advanced", label: "Advanced", icon: "wrench" },
  { id: "about", label: "About", icon: "smile" },
];

function Switch({ on }: { on: boolean }) {
  return (
    <span className={cx("switch", on && "is-on")} aria-hidden="true">
      <span className="switch-knob" />
    </span>
  );
}

function Toggle({
  label,
  desc,
  badge,
  on,
  disabled,
  onClick,
}: {
  label: string;
  desc?: string;
  badge?: string;
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={cx("bn-row is-toggle", disabled && "is-disabled")}
      onClick={disabled ? undefined : onClick}
      aria-pressed={on}
      disabled={disabled}
    >
      <span className="bn-row-text">
        <span className="bn-row-label">
          {label}
          {badge ? <span className="bn-badge">{badge}</span> : null}
        </span>
        {desc ? <span className="bn-row-desc">{desc}</span> : null}
      </span>
      <Switch on={on} />
    </button>
  );
}

function SelectRow<T extends string>({
  label,
  value,
  options,
  labels,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  labels?: Record<T, string>;
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  return (
    <label className={cx("bn-row is-select", disabled && "is-disabled")}>
      <span className="bn-row-label">{label}</span>
      <select
        className="bn-select"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels ? labels[option] : option}
          </option>
        ))}
      </select>
    </label>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return (
    <div className={cx("bn-row is-slider", disabled && "is-disabled")}>
      <span className="bn-row-label">
        {label}
        <span className="bn-value">{display}</span>
      </span>
      <input
        type="range"
        className="nnc-range bn-range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ "--fill": fill } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function Group({ title, badge, footer, children }: { title: string; badge?: string; footer?: string; children: ReactNode }) {
  return (
    <section className="bn-group">
      <header className="bn-group-head">
        <h3>{title}</h3>
        {badge ? <span className="bn-badge">{badge}</span> : null}
      </header>
      <div className="bn-group-body">{children}</div>
      {footer ? <p className="bn-group-foot">{footer}</p> : null}
    </section>
  );
}

/** Picks the apps where the notch hides itself until the pointer hits the top edge. */
function HiddenAppsPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [apps, setApps] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    listScreenApps()
      .then((list) => {
        if (live) setApps(list);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const options = apps.filter((app) => !value.includes(app));
  const add = (name: string) => {
    const clean = name.trim();
    if (!clean || value.includes(clean)) return;
    onChange([...value, clean]);
  };

  return (
    <>
      {value.length > 0 && (
        <div className="bn-apps">
          {value.map((app) => (
            <span className="bn-chip" key={app}>
              {app}
              <button
                type="button"
                aria-label={`Show the notch in ${app}`}
                onClick={() => onChange(value.filter((item) => item !== app))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <label className="bn-row is-select">
        <span className="bn-row-label">Add an app</span>
        <select
          className="bn-select"
          value=""
          onChange={(event) => add(event.target.value)}
        >
          <option value="">
            {failed ? "App list not available" : options.length ? "Choose an app…" : "All apps added"}
          </option>
          {options.map((app) => (
            <option key={app} value={app}>
              {app}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/** KeyboardShortcuts.Recorder equivalent for Boring Notch's two shortcuts. */
function Recorder({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const [listening, setListening] = useState(false);
  useEffect(() => {
    if (!listening) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setListening(false);
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) return;
      setListening(false);
      onChange(accelerator);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [listening, onChange]);
  return (
    <div className="bn-row bn-recorder">
      <span className="bn-row-label">{label}</span>
      <span className="bn-recorder-actions">
        {value ? (
          <button type="button" className="bn-link" onClick={() => onChange("")}>
            Clear
          </button>
        ) : null}
        <button
          type="button"
          className={cx("nnc-key-record", listening && "is-recording")}
          onClick={() => setListening((current) => !current)}
        >
          {listening ? (
            <span className="nnc-listening">
              <span className="nnc-pulse" /> Press keys…
            </span>
          ) : (
            <kbd>{value ? shortcutLabel(value) : "Record Shortcut"}</kbd>
          )}
        </button>
      </span>
    </div>
  );
}

/** The Lantas block: the switches Lantas needs to run the notch at all. */
function LantasBlock() {
  const { state, setSettings, notify } = useStore();
  const notch = state.settings.notch;
  const native = isMacDesktop();
  const [recording, setRecording] = useState<"notch" | "chat" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [helper, setHelper] = useState<NotchHelperStatus | null>(null);
  const [working, setWorking] = useState<"show" | "restart" | null>(null);

  // The helper is a separate app. Show whether it is running and whether this
  // build even has it, so "the notch is gone" has a visible reason.
  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    const refresh = () => {
      void notchHelperStatus().then((next) => {
        if (!cancelled) setHelper(next);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [native]);

  const showNotch = async () => {
    if (!native) return;
    setWorking("show");
    try {
      if (!notch.enabled) {
        setSettings({ notch: { ...notch, enabled: true } });
        await notchSetEnabled(true).catch(() => undefined);
      }
      const ok = await notchReveal();
      if (!ok) notify("Could not show the notch. Try Restart notch.", "error");
      setHelper(await notchHelperStatus());
    } finally {
      setWorking(null);
    }
  };

  const restartNotch = async () => {
    if (!native) return;
    setWorking("restart");
    try {
      if (!notch.enabled) {
        setSettings({ notch: { ...notch, enabled: true } });
        await notchSetEnabled(true).catch(() => undefined);
      }
      const ok = await notchRestartHelper();
      if (ok) notify("Notch helper restarted");
      else notify("Could not restart the notch helper", "error");
      setHelper(await notchHelperStatus());
    } finally {
      setWorking(null);
    }
  };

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

  const applyShortcut = async (target: "notch" | "chat", next: string) => {
    const previous = { notch: notch.shortcut, chat: notch.chatShortcut };
    const other = target === "notch" ? notch.chatShortcut : notch.shortcut;
    setRecording(null);
    setError(null);
    if (next === other) {
      setError("The notch and the chat need different combinations.");
      return;
    }
    const draft = target === "notch" ? { ...notch, shortcut: next } : { ...notch, chatShortcut: next };
    setSettings({ notch: draft });
    setSaved(true);
    if (!native) return;
    const ok = await notchSetShortcuts(draft.shortcut, draft.chatShortcut);
    if (!ok) {
      setSettings({ notch: { ...notch, shortcut: previous.notch, chatShortcut: previous.chat } });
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

  const volume = notch.soundVolume ?? 0.5;

  return (
    <>
      <Group title="Lantas" footer="Lantas builds the notch window and its AI tabs. These switches decide whether the window exists and what it carries.">
        <Toggle
          label="Show the notch"
          desc="A borderless window on the top edge of the Mac. It never takes focus until you click it. Off means no window and no shortcuts."
          on={notch.enabled}
          onClick={() => {
            const next = !notch.enabled;
            setSettings({ notch: { ...notch, enabled: next } });
            if (native) {
              void notchSetEnabled(next)
                .then(() => notchHelperStatus())
                .then((status) => {
                  if (status) setHelper(status);
                })
                .catch(() =>
                  notify("Could not switch the notch. Try Restart notch.", "error"),
                );
            }
          }}
        />
        {native && (
          <p
            className={cx(
              "notch-helper-status",
              helper?.running && "is-ok",
              helper && !helper.binaryPresent && "is-bad",
            )}
          >
            {!helper
              ? "Checking the notch helper…"
              : !helper.binaryPresent
                ? "This build has no notch helper app (LantasNotch.app), so the notch cannot show. Reinstall Lantas."
                : helper.running
                  ? "Notch helper: running"
                  : "Notch helper: not running. Press Show notch now to start it."}
          </p>
        )}
        {native && helper?.logTail ? (
          <details className="notch-helper-log">
            <summary>Show notch log</summary>
            <pre>{helper.logTail}</pre>
          </details>
        ) : null}
        <Toggle
          label="Drop open when an agent starts"
          on={notch.agentAlerts}
          onClick={() => setSettings({ notch: { ...notch, agentAlerts: !notch.agentAlerts } })}
        />
        <Toggle
          label="Characters"
          desc="Your chosen Lantas mascot sits in the notch and reacts to agent state."
          on={notch.characters}
          onClick={() => setSettings({ notch: { ...notch, characters: !notch.characters } })}
        />
        <Toggle
          label="Live activity in the wings"
          desc="Music, a running timer or a charging battery sits beside the camera housing while the notch is closed."
          on={notch.liveActivity}
          onClick={() => setSettings({ notch: { ...notch, liveActivity: !notch.liveActivity } })}
        />
        <Toggle
          label="Timer"
          desc="Off by default. When on, Home gets a countdown and the closed notch shows the time left."
          on={notch.showTimer}
          onClick={() => setSettings({ notch: { ...notch, showTimer: !notch.showTimer } })}
        />
        <Toggle
          label="Sounds"
          desc="A short sound when the notch peeks, opens, closes or answers a permission."
          on={notch.sound ?? true}
          onClick={() => setSettings({ notch: { ...notch, sound: !(notch.sound ?? true) } })}
        />
        <div className="bn-row is-slider">
          <span className="bn-row-label">
            Sound volume
            <span className="bn-value">{Math.round(volume * 100)}%</span>
          </span>
          <input
            type="range"
            className="nnc-range bn-range"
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
        <div className="bn-row is-wrap">
          <span className="bn-row-label">
            Close by itself
            <span className="bn-row-desc">
              After this many seconds without the pointer, the panel folds back to the peek.
            </span>
          </span>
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
      </Group>

      <Group title="Lantas shortcuts">
        <div className="bn-row is-wrap">
          <span className="bn-row-label">
            Open the notch
            <span className="bn-row-desc">Tauri accelerator that opens the notch. Default Alt+Space.</span>
          </span>
          <span className="bn-recorder-actions">
            <button
              type="button"
              className={cx("nnc-key-record", recording === "notch" && "is-recording")}
              onClick={() => {
                setRecording(recording === "notch" ? null : "notch");
                setError(null);
                setSaved(false);
              }}
            >
              {recording === "notch" ? (
                <span className="nnc-listening">
                  <span className="nnc-pulse" /> Press keys…
                </span>
              ) : (
                <kbd>{shortcutLabel(notch.shortcut)}</kbd>
              )}
            </button>
          </span>
        </div>
        <div className="bn-row is-wrap">
          <span className="bn-row-label">
            Open the chat
            <span className="bn-row-desc">Toggles the side chat panel at the right edge of the screen. Default Alt+Shift+Space.</span>
          </span>
          <span className="bn-recorder-actions">
            <button
              type="button"
              className={cx("nnc-key-record", recording === "chat" && "is-recording")}
              onClick={() => {
                setRecording(recording === "chat" ? null : "chat");
                setError(null);
                setSaved(false);
              }}
            >
              {recording === "chat" ? (
                <span className="nnc-listening">
                  <span className="nnc-pulse" /> Press keys…
                </span>
              ) : (
                <kbd>{shortcutLabel(notch.chatShortcut)}</kbd>
              )}
            </button>
          </span>
        </div>
        {error && <p className="notch-setting-error">{error}</p>}
        {saved && !error && (
          <p className="notch-setting-saved">
            <Icon name="check" size={12} /> Shortcuts saved
          </p>
        )}
        <div className="bn-actions">
          <button type="button" className="nnc-link" onClick={() => void resetShortcuts()}>
            Reset both
          </button>
          <button
            type="button"
            className="nnc-action is-inline"
            onClick={() => {
              if (!native) {
                window.open("/?notch=1&open=1", "_blank", "noopener");
                return;
              }
              void showNotch();
            }}
          >
            <span className="nnc-action-icon">
              <Icon name="monitor" size={15} />
            </span>
            <span className="nnc-action-text">
              <strong>Open the notch</strong>
              <span>
                {notch.enabled
                  ? "See the real shape on this Mac"
                  : "Turns the notch on and shows it"}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="nnc-action is-inline"
            disabled={!native || working !== null}
            onClick={() => void showNotch()}
          >
            <span className="nnc-action-icon">
              <Icon name="eye" size={15} />
            </span>
            <span className="nnc-action-text">
              <strong>Show notch now</strong>
              <span>Works even while the notch is hidden in apps</span>
            </span>
          </button>
          <button
            type="button"
            className="nnc-action is-inline"
            disabled={!native || working !== null}
            onClick={() => void restartNotch()}
          >
            <span className="nnc-action-icon">
              <Icon name="refresh" size={15} />
            </span>
            <span className="nnc-action-text">
              <strong>Restart notch</strong>
              <span>Starts the notch helper again if it stopped</span>
            </span>
          </button>
          <button
            type="button"
            className="nnc-action is-inline"
            onClick={() => {
              if (!native) {
                window.open("/?notch=chat", "_blank", "noopener");
                return;
              }
              void notchOpen("chat").then((ok) => {
                if (!ok) notify("Could not open the side chat", "error");
              });
            }}
          >
            <span className="nnc-action-icon">
              <Icon name="message" size={15} />
            </span>
            <span className="nnc-action-text">
              <strong>Open the side chat</strong>
              <span>Toggles the chat panel beside the notch</span>
            </span>
          </button>
          <button
            type="button"
            className="nnc-action is-inline"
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
      </Group>
    </>
  );
}

export function NotchBoringSettings({
  section = "general",
}: {
  section?: NotchSectionId;
}) {
  const { state, setSettings, notify } = useStore();
  const notch = state.settings.notch;
  const boring = notch.boring;
  const version = pkg.version;

  const patch = (next: Partial<BoringNotchSettings>) => {
    setSettings({ notch: { ...notch, boring: { ...boring, ...next } } });
  };

  const setHeightMode = (mode: BoringHeightMode) => {
    patch({ notchHeightMode: mode, notchHeight: mode === "matchMenuBar" ? 44 : 38 });
  };

  const setNonNotchHeightMode = (mode: BoringHeightMode) => {
    patch({
      nonNotchHeightMode: mode,
      nonNotchHeight: mode === "matchMenuBar" ? 24 : mode === "matchRealNotchSize" ? 32 : 32,
    });
  };

  const active = NOTCH_SECTIONS.find((entry) => entry.id === section) ?? NOTCH_SECTIONS[0];
  const title = section === "general" ? "Notch" : active.label;

  return (
    <section className="settings-section notch-settings bn-settings">
      <h2>{title}</h2>
      {section === "general" && (
        <p className="settings-lede">
          Notch window, gestures and the Lantas shortcuts. The values are saved in your
          Lantas settings and sent to the notch app.
        </p>
      )}

      <div className="bn-body">
        {section === "general" && (
          <>
            <LantasBlock />

            <Group title="System features">
              <Toggle
                label="Show menu bar icon"
                on={boring.showMenuBarIcon}
                onClick={() => patch({ showMenuBarIcon: !boring.showMenuBarIcon })}
              />
              <Toggle
                label="Launch at login"
                desc="Opens Lantas when you sign in to this Mac."
                on={boring.launchAtLogin}
                onClick={() => patch({ launchAtLogin: !boring.launchAtLogin })}
              />
              <Toggle
                label="Show on all displays"
                on={boring.showOnAllDisplays}
                onClick={() => patch({ showOnAllDisplays: !boring.showOnAllDisplays })}
              />
              <label className={cx("bn-row is-select", boring.showOnAllDisplays && "is-disabled")}>
                <span className="bn-row-label">Preferred display</span>
                <select className="bn-select" value={boring.preferredDisplay} disabled={boring.showOnAllDisplays} onChange={(event) => patch({ preferredDisplay: event.target.value })}>
                  <option value="">Main display</option>
                  {boring.preferredDisplay && boring.preferredDisplay !== "" ? (
                    <option value={boring.preferredDisplay}>{boring.preferredDisplay}</option>
                  ) : null}
                </select>
              </label>
              <Toggle
                label="Automatically switch displays"
                on={boring.automaticallySwitchDisplay}
                disabled={boring.showOnAllDisplays}
                onClick={() =>
                  patch({ automaticallySwitchDisplay: !boring.automaticallySwitchDisplay })
                }
              />
            </Group>

            <Group title="Notch sizing">
              <SelectRow
                label="Notch height on notch displays"
                value={boring.notchHeightMode}
                options={["matchRealNotchSize", "matchMenuBar", "custom"] as const}
                labels={BORING_HEIGHT_LABELS}
                onChange={setHeightMode}
              />
              {boring.notchHeightMode === "custom" && (
                <SliderRow
                  label="Custom notch size"
                  value={boring.notchHeight}
                  min={15}
                  max={45}
                  step={1}
                  display={`${boring.notchHeight.toFixed(0)}`}
                  onChange={(value) => patch({ notchHeight: value })}
                />
              )}
              <SelectRow
                label="Notch height on non-notch displays"
                value={boring.nonNotchHeightMode}
                options={["matchMenuBar", "matchRealNotchSize", "custom"] as const}
                labels={BORING_HEIGHT_LABELS}
                onChange={setNonNotchHeightMode}
              />
              {boring.nonNotchHeightMode === "custom" && (
                <SliderRow
                  label="Custom notch size"
                  value={boring.nonNotchHeight}
                  min={0}
                  max={40}
                  step={1}
                  display={`${boring.nonNotchHeight.toFixed(0)}`}
                  onChange={(value) => patch({ nonNotchHeight: value })}
                />
              )}
            </Group>

            <Group title="Notch behavior">
              <Toggle
                label="Open notch on hover"
                on={boring.openNotchOnHover}
                onClick={() => {
                  const next = !boring.openNotchOnHover;
                  patch({ openNotchOnHover: next, ...(next ? {} : { enableGestures: true }) });
                }}
              />
              <Toggle
                label="Enable haptic feedback"
                on={boring.enableHaptics}
                onClick={() => patch({ enableHaptics: !boring.enableHaptics })}
              />
              <Toggle
                label="Remember last tab"
                desc="Reopens the notch on the tab you used last."
                on={boring.rememberLastTab}
                onClick={() => {
                  const next = !boring.rememberLastTab;
                  patch({ rememberLastTab: next, ...(next ? { alwaysShowTabs: true } : {}) });
                }}
              />
              {boring.openNotchOnHover && (
                <SliderRow
                  label="Hover delay"
                  value={boring.minimumHoverDuration}
                  min={0}
                  max={1}
                  step={0.1}
                  display={`${boring.minimumHoverDuration.toFixed(1)}s`}
                  onChange={(value) => patch({ minimumHoverDuration: value })}
                />
              )}
            </Group>

            <Group
              title="Hide in apps"
              footer="While the notch is hidden it fades away softly instead of vanishing. Move the pointer to the top edge of the screen near the centre to bring it back, press the notch shortcut, or use Show notch now on the General tab. It fades out again when the pointer leaves the notch area. Approvals, questions and finished turns still show a bubble."
            >
              <Toggle
                label="Hide the notch in chosen apps"
                on={boring.hideForApps}
                onClick={() => patch({ hideForApps: !boring.hideForApps })}
              />
              {boring.hideForApps && (
                <HiddenAppsPicker
                  value={boring.hiddenApps}
                  onChange={(apps) => patch({ hiddenApps: apps })}
                />
              )}
              <Toggle
                label="Hide the notch for all apps"
                on={boring.hideForAllApps}
                onClick={() => patch({ hideForAllApps: !boring.hideForAllApps })}
              />
              {boring.hideForAllApps && (
                <>
                  <p className="bn-row-help">
                    The notch stays out of the way in every app. Bring it back by moving the
                    pointer to the top edge near the centre of the screen, by pressing{" "}
                    {shortcutLabel(notch.shortcut)}, or with Show notch now on the General tab.
                  </p>
                  {isMacDesktop() && (
                    <div className="bn-actions">
                      <button
                        type="button"
                        className="nnc-link"
                        onClick={() => {
                          void notchReveal().then((ok) => {
                            if (!ok) notify("Could not show the notch", "error");
                          });
                        }}
                      >
                        Show it now
                      </button>
                      <button
                        type="button"
                        className="nnc-link"
                        onClick={() => patch({ hideForAllApps: false })}
                      >
                        Show in every app again
                      </button>
                    </div>
                  )}
                </>
              )}
            </Group>

            <Group
              title="Gesture control"
              badge="Beta"
              footer="Two-finger swipe up on notch to close, two-finger swipe down on notch to open when Open notch on hover option is disabled."
            >
              <Toggle
                label="Enable gestures"
                on={boring.enableGestures}
                disabled={boring.openNotchOnHover}
                onClick={() => patch({ enableGestures: !boring.enableGestures })}
              />
              {boring.enableGestures && (
                <>
                  <Toggle
                    label="Change media with horizontal gestures"
                    on={false}
                    disabled
                    onClick={() => undefined}
                  />
                  <Toggle
                    label="Close gesture"
                    on={boring.closeGestureEnabled}
                    onClick={() => patch({ closeGestureEnabled: !boring.closeGestureEnabled })}
                  />
                  <SliderRow
                    label="Gesture sensitivity"
                    value={boring.gestureSensitivity}
                    min={100}
                    max={300}
                    step={100}
                    display={
                      boring.gestureSensitivity === 100
                        ? "High"
                        : boring.gestureSensitivity === 200
                          ? "Medium"
                          : "Low"
                    }
                    onChange={(value) => patch({ gestureSensitivity: value })}
                  />
                </>
              )}
            </Group>
          </>
        )}

        {section === "appearance" && (
          <>
            <Group title="General">
              <Toggle
                label="Always show tabs"
                on={boring.alwaysShowTabs}
                onClick={() => {
                  const next = !boring.alwaysShowTabs;
                  patch({ alwaysShowTabs: next, ...(next ? {} : { rememberLastTab: false }) });
                }}
              />
              <Toggle
                label="Show settings icon in notch"
                on={boring.settingsIconInNotch}
                onClick={() => patch({ settingsIconInNotch: !boring.settingsIconInNotch })}
              />
            </Group>

            <Group title="Media">
              <Toggle
                label="Colored spectrogram"
                on={boring.coloredSpectrogram}
                onClick={() => patch({ coloredSpectrogram: !boring.coloredSpectrogram })}
              />
              <Toggle
                label="Player tinting"
                on={boring.playerColorTinting}
                onClick={() => patch({ playerColorTinting: !boring.playerColorTinting })}
              />
              <Toggle
                label="Enable blur effect behind album art"
                on={boring.lightingEffect}
                onClick={() => patch({ lightingEffect: !boring.lightingEffect })}
              />
              <SelectRow
                label="Slider color"
                value={boring.sliderColor}
                options={["white", "albumArt", "accent"] as const}
                labels={BORING_SLIDER_LABELS}
                onChange={(value: BoringSliderColor) => patch({ sliderColor: value })}
              />
            </Group>

            <Group title="Custom music live activity animation" badge="Coming soon">
              <Toggle
                label="Use music visualizer spectrogram"
                on={boring.useMusicVisualizer}
                disabled
                onClick={() => undefined}
              />
              <div className="bn-row is-select is-disabled">
                <span className="bn-row-label">Selected animation</span>
                <span className="bn-note">No custom animation available</span>
              </div>
            </Group>

            <Group title="Custom vizualizers (Lottie)">
              <div className="bn-empty">No custom visualizer</div>
            </Group>

            <Group title="Additional features">
              <Toggle
                label="Enable mirror"
                desc="Shows the camera preview inside the notch."
                on={boring.showMirror}
                onClick={() => patch({ showMirror: !boring.showMirror })}
              />
              <SelectRow
                label="Mirror shape"
                value={boring.mirrorShape}
                options={["rectangle", "circle"] as const}
                labels={BORING_MIRROR_LABELS}
                onChange={(value: BoringMirrorShape) => patch({ mirrorShape: value })}
              />
              <Toggle
                label="Show cool face animation while inactive"
                on={boring.showNotHumanFace}
                onClick={() => patch({ showNotHumanFace: !boring.showNotHumanFace })}
              />
            </Group>
          </>
        )}

        {section === "media" && (
          <>
            <Group
              title="Media Source"
              footer="'Now Playing' was the only option on previous versions and works with all media apps."
            >
              <SelectRow
                label="Music Source"
                value={boring.mediaController}
                options={["nowPlaying", "spotify", "appleMusic", "youtubeMusic"] as const}
                labels={BORING_MEDIA_LABELS}
                onChange={(value: BoringMediaController) => patch({ mediaController: value })}
              />
            </Group>

            <Group title="Media playback live activity">
              <Toggle
                label="Show music live activity"
                on={boring.musicLiveActivityEnabled}
                onClick={() =>
                  patch({ musicLiveActivityEnabled: !boring.musicLiveActivityEnabled })
                }
              />
              <Toggle
                label="Show sneak peek on playback changes"
                on={boring.enableSneakPeek}
                onClick={() => patch({ enableSneakPeek: !boring.enableSneakPeek })}
              />
              <SelectRow
                label="Sneak Peek Style"
                value={boring.sneakPeekStyles}
                options={["standard", "inline"] as const}
                labels={BORING_SNEAK_PEEK_LABELS}
                onChange={(value: BoringSneakPeekStyle) => patch({ sneakPeekStyles: value })}
              />
              <div className="bn-row is-slider">
                <span className="bn-row-label">
                  Media inactivity timeout
                  <span className="bn-value">{boring.waitInterval.toFixed(0)} seconds</span>
                </span>
                <input
                  type="range"
                  className="nnc-range bn-range"
                  min={0}
                  max={10}
                  step={1}
                  value={boring.waitInterval}
                  style={{ "--fill": `${(boring.waitInterval / 10) * 100}%` } as CSSProperties}
                  onChange={(event) => patch({ waitInterval: Math.round(Number(event.target.value)) })}
                />
              </div>
              <label className="bn-row is-select">
                <span className="bn-row-label">
                  Full screen behavior
                  <span className="bn-badge">Beta</span>
                </span>
                <select
                  className="bn-select"
                  value={boring.hideNotchOption}
                  onChange={(event) =>
                    patch({ hideNotchOption: event.target.value as BoringHideNotchOption })
                  }
                >
                  {(["always", "nowPlayingOnly", "never"] as const).map((option) => (
                    <option key={option} value={option}>
                      {BORING_HIDE_LABELS[option]}
                    </option>
                  ))}
                </select>
              </label>
            </Group>

            <Group
              title="Media controls"
              footer="Customize which controls appear in the music player. Volume expands when active."
            >
              <div className="bn-slots">
                {boring.musicControlSlots.map((slot, index) => (
                  <label key={index} className="bn-slot">
                    <span>Slot {index + 1}</span>
                    <select
                      className="bn-select"
                      value={slot}
                      onChange={(event) => {
                        const next = [...boring.musicControlSlots];
                        next[index] = event.target.value as BoringMusicControl;
                        patch({ musicControlSlots: next });
                      }}
                    >
                      {BORING_MUSIC_CONTROLS.map((option) => (
                        <option key={option} value={option}>
                          {BORING_MUSIC_LABELS[option]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <div className="bn-slot-actions">
                  <button
                    type="button"
                    className="bn-link"
                    disabled={boring.musicControlSlots.length >= 9}
                    onClick={() =>
                      patch({
                        musicControlSlots: [...boring.musicControlSlots, "none"],
                      })
                    }
                  >
                    Add slot
                  </button>
                  <button
                    type="button"
                    className="bn-link"
                    disabled={boring.musicControlSlots.length <= 1}
                    onClick={() =>
                      patch({
                        musicControlSlots: boring.musicControlSlots.slice(0, -1),
                      })
                    }
                  >
                    Remove slot
                  </button>
                </div>
              </div>
              <Toggle
                label="Show shuffle and repeat"
                on={boring.showShuffleAndRepeat}
                onClick={() => patch({ showShuffleAndRepeat: !boring.showShuffleAndRepeat })}
              />
              <Toggle
                label="Show lyrics below artist name"
                badge="Beta"
                on={boring.enableLyrics}
                onClick={() => patch({ enableLyrics: !boring.enableLyrics })}
              />
            </Group>
          </>
        )}

        {section === "calendar" && (
          <>
            <Group title="Calendar">
              <Toggle
                label="Show calendar"
                on={boring.showCalendar}
                onClick={() => patch({ showCalendar: !boring.showCalendar })}
              />
              <Toggle
                label="Hide completed reminders"
                on={boring.hideCompletedReminders}
                onClick={() => patch({ hideCompletedReminders: !boring.hideCompletedReminders })}
              />
              <Toggle
                label="Hide all-day events"
                on={boring.hideAllDayEvents}
                onClick={() => patch({ hideAllDayEvents: !boring.hideAllDayEvents })}
              />
              <Toggle
                label="Auto-scroll to next event"
                on={boring.autoScrollToNextEvent}
                onClick={() => patch({ autoScrollToNextEvent: !boring.autoScrollToNextEvent })}
              />
              <Toggle
                label="Always show full event titles"
                on={boring.showFullEventTitles}
                onClick={() => patch({ showFullEventTitles: !boring.showFullEventTitles })}
              />
            </Group>

            <Group
              title="Calendars"
              footer="Lantas reads Apple Calendar through AppleScript. macOS asks for Calendars access the first time; you can change it in System Settings → Privacy & Security → Calendars."
            >
              <SelectRow
                label="Calendars shown"
                value={boring.calendarSelection}
                options={["all", "selected"] as const}
                labels={{ all: "All calendars", selected: "Selected calendars only" }}
                onChange={(value) => patch({ calendarSelection: value })}
              />
              {boring.calendarSelection === "selected" && (
                <div className="bn-empty">
                  {boring.hiddenCalendars.length === 0
                    ? "No calendars hidden"
                    : `${boring.hiddenCalendars.length} calendars hidden`}
                </div>
              )}
            </Group>

            <Group
              title="Reminders"
              footer="Reminders come from the same AppleScript bridge. macOS asks for Reminders access the first time; you can change it in System Settings → Privacy & Security → Reminders."
            >
              <div className="bn-empty">
                {boring.hideCompletedReminders
                  ? "Completed reminders are hidden."
                  : "Completed reminders stay in the list."}
              </div>
            </Group>
          </>
        )}

        {section === "hud" && (
          <>
            <Group title="Replace system HUD">
              <Toggle
                label="Replace system HUD"
                desc="Replaces the standard macOS volume, display brightness, and keyboard brightness HUDs with a custom design."
                on={boring.hudReplacement}
                onClick={() => patch({ hudReplacement: !boring.hudReplacement })}
              />
              <div className="bn-callout">
                <p>Accessibility access is required to replace the system HUD.</p>
                <button
                  type="button"
                  className="bn-btn"
                  onClick={() =>
                    void openExternal(
                      "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                    )
                  }
                >
                  Request Accessibility
                </button>
              </div>
            </Group>

            <Group title="General">
              <SelectRow
                label="Option key behaviour"
                value={boring.optionKeyAction}
                options={["openSettings", "showHUD", "none"] as const}
                labels={BORING_OPTION_KEY_LABELS}
                disabled={!boring.hudReplacement}
                onChange={(value: BoringOptionKeyAction) => patch({ optionKeyAction: value })}
              />
              <SelectRow
                label="Progress bar style"
                value={boring.enableGradient ? "gradient" : "hierarchical"}
                options={["hierarchical", "gradient"] as const}
                labels={{ hierarchical: "Hierarchical", gradient: "Gradient" }}
                disabled={!boring.hudReplacement}
                onChange={(value) => patch({ enableGradient: value === "gradient" })}
              />
              <Toggle
                label="Enable glowing effect"
                on={boring.systemEventIndicatorShadow}
                disabled={!boring.hudReplacement}
                onClick={() =>
                  patch({ systemEventIndicatorShadow: !boring.systemEventIndicatorShadow })
                }
              />
              <Toggle
                label="Tint progress bar with accent color"
                on={boring.systemEventIndicatorUseAccent}
                disabled={!boring.hudReplacement}
                onClick={() =>
                  patch({ systemEventIndicatorUseAccent: !boring.systemEventIndicatorUseAccent })
                }
              />
            </Group>

            <Group title="Open Notch" badge="Beta">
              <Toggle
                label="Show HUD in open notch"
                on={boring.showOpenNotchHUD}
                disabled={!boring.hudReplacement}
                onClick={() => patch({ showOpenNotchHUD: !boring.showOpenNotchHUD })}
              />
              <Toggle
                label="Show percentage"
                on={boring.showOpenNotchHUDPercentage}
                disabled={!boring.hudReplacement || !boring.showOpenNotchHUD}
                onClick={() =>
                  patch({ showOpenNotchHUDPercentage: !boring.showOpenNotchHUDPercentage })
                }
              />
            </Group>

            <Group title="Closed Notch">
              <SelectRow
                label="HUD style"
                value={boring.inlineHUD ? "inline" : "default"}
                options={["default", "inline"] as const}
                labels={{ default: "Default", inline: "Inline" }}
                disabled={!boring.hudReplacement}
                onChange={(value) => {
                  const inline = value === "inline";
                  patch({
                    inlineHUD: inline,
                    ...(inline
                      ? { systemEventIndicatorShadow: false, enableGradient: false }
                      : {}),
                  });
                }}
              />
              <Toggle
                label="Show percentage"
                on={boring.showClosedNotchHUDPercentage}
                disabled={!boring.hudReplacement}
                onClick={() =>
                  patch({ showClosedNotchHUDPercentage: !boring.showClosedNotchHUDPercentage })
                }
              />
            </Group>
          </>
        )}

        {section === "battery" && (
          <>
            <Group title="General">
              <Toggle
                label="Show battery indicator"
                on={boring.showBatteryIndicator}
                onClick={() => patch({ showBatteryIndicator: !boring.showBatteryIndicator })}
              />
              <Toggle
                label="Show power status notifications"
                on={boring.showPowerStatusNotifications}
                onClick={() =>
                  patch({ showPowerStatusNotifications: !boring.showPowerStatusNotifications })
                }
              />
            </Group>
            <Group title="Battery Information">
              <Toggle
                label="Show battery percentage"
                on={boring.showBatteryPercentage}
                onClick={() => patch({ showBatteryPercentage: !boring.showBatteryPercentage })}
              />
              <Toggle
                label="Show power status icons"
                on={boring.showPowerStatusIcons}
                onClick={() => patch({ showPowerStatusIcons: !boring.showPowerStatusIcons })}
              />
            </Group>
          </>
        )}

        {section === "shelf" && (
          <>
            <Group title="General">
              <Toggle
                label="Enable shelf"
                on={boring.boringShelf}
                onClick={() => patch({ boringShelf: !boring.boringShelf })}
              />
              <Toggle
                label="Open shelf by default if items are present"
                on={boring.openShelfByDefault}
                onClick={() => patch({ openShelfByDefault: !boring.openShelfByDefault })}
              />
              <Toggle
                label="Expanded drag detection area"
                on={boring.expandedDragDetection}
                onClick={() => patch({ expandedDragDetection: !boring.expandedDragDetection })}
              />
              <Toggle
                label="Copy items on drag"
                on={boring.copyOnDrag}
                onClick={() => patch({ copyOnDrag: !boring.copyOnDrag })}
              />
              <Toggle
                label="Remove from shelf after dragging"
                on={boring.autoRemoveShelfItems}
                onClick={() => patch({ autoRemoveShelfItems: !boring.autoRemoveShelfItems })}
              />
              <Toggle
                label="Tap to open shelf"
                on={boring.shelfTapToOpen}
                onClick={() => patch({ shelfTapToOpen: !boring.shelfTapToOpen })}
              />
            </Group>

            <Group
              title="Quick Share"
              footer="Choose which service to use when sharing files from the shelf. Click the shelf button to select files, or drag files onto it to share immediately."
            >
              <label className="bn-row is-select">
                <span className="bn-row-label">Quick Share Service</span>
                <select
                  className="bn-select"
                  value={boring.quickShareProvider}
                  onChange={(event) => patch({ quickShareProvider: event.target.value })}
                >
                  {Array.from(new Set([...BORING_SHARE_PROVIDERS, boring.quickShareProvider])).map(
                    (provider) => (
                      <option key={provider} value={provider}>
                        {provider}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <div className="bn-note">
                <span>Currently selected: {boring.quickShareProvider}</span>
                <span>Files dropped on the shelf will be shared via this service</span>
              </div>
            </Group>
          </>
        )}

        {section === "shortcuts" && (
          <>
            <Group
              title="Media"
              footer="Sneak Peek shows the media title and artist under the notch for a few seconds."
            >
              <Recorder
                label="Toggle Sneak Peek:"
                value={boring.toggleSneakPeek}
                onChange={(next) => patch({ toggleSneakPeek: next })}
              />
            </Group>
            <Group title="Notch">
              <Recorder
                label="Toggle Notch Open:"
                value={boring.toggleNotchOpen}
                onChange={(next) => patch({ toggleNotchOpen: next })}
              />
            </Group>
          </>
        )}

        {section === "advanced" && (
          <>
            <Group
              title="Accent color"
              footer="Choose between your system accent color or customize it with your own selection."
            >
              <div className="bn-segment" role="group" aria-label="Accent color source">
                <button
                  type="button"
                  className={cx(!boring.useCustomAccentColor && "is-active")}
                  onClick={() => patch({ useCustomAccentColor: false })}
                  aria-pressed={!boring.useCustomAccentColor}
                >
                  System
                </button>
                <button
                  type="button"
                  className={cx(boring.useCustomAccentColor && "is-active")}
                  onClick={() => patch({ useCustomAccentColor: true })}
                  aria-pressed={boring.useCustomAccentColor}
                >
                  Custom
                </button>
              </div>
              {!boring.useCustomAccentColor ? (
                <div className="bn-accent-row">
                  <span className="bn-accent-dot is-multicolor" aria-hidden="true" />
                  <span className="bn-row-text">
                    <span className="bn-row-label">Using System Accent</span>
                    <span className="bn-row-desc">Your macOS system accent color</span>
                  </span>
                </div>
              ) : (
                <>
                  <div className="bn-accent-presets">
                    <span className="bn-note">Color Presets</span>
                    <div className="bn-swatches">
                      {BORING_ACCENTS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={cx(
                            "bn-swatch",
                            boring.customAccentColor.toLowerCase() === preset.color &&
                              "is-active",
                          )}
                          style={{ background: preset.color }}
                          title={preset.label}
                          aria-label={preset.label}
                          onClick={() => patch({ customAccentColor: preset.color })}
                        />
                      ))}
                    </div>
                  </div>
                  <label className="bn-row is-select">
                    <span className="bn-row-label">
                      Pick a Color
                      <span className="bn-row-desc">Choose any color</span>
                    </span>
                    <input
                      type="color"
                      className="bn-color"
                      value={boring.customAccentColor}
                      onChange={(event) => patch({ customAccentColor: event.target.value })}
                    />
                  </label>
                </>
              )}
            </Group>

            <Group title="Window Appearance">
              <Toggle
                label="Enable window shadow"
                on={boring.enableShadow}
                onClick={() => patch({ enableShadow: !boring.enableShadow })}
              />
              <Toggle
                label="Corner radius scaling"
                on={boring.cornerRadiusScaling}
                onClick={() => patch({ cornerRadiusScaling: !boring.cornerRadiusScaling })}
              />
            </Group>

            <Group title="App icon" badge="Coming soon">
              <div className="bn-appicon">
                <span className="bn-appicon-mark">
                  <Icon name="monitor" size={26} />
                </span>
                <span className="bn-appicon-label">Default</span>
              </div>
            </Group>

            <Group title="Window Behavior">
              <Toggle
                label="Extend hover area"
                on={boring.extendHoverArea}
                onClick={() => patch({ extendHoverArea: !boring.extendHoverArea })}
              />
              <Toggle
                label="Hide title bar"
                on={boring.hideTitleBar}
                onClick={() => patch({ hideTitleBar: !boring.hideTitleBar })}
              />
              <Toggle
                label="Show notch on lock screen"
                on={boring.showOnLockScreen}
                onClick={() => patch({ showOnLockScreen: !boring.showOnLockScreen })}
              />
              <Toggle
                label="Hide from screen recording"
                on={boring.hideFromScreenRecording}
                onClick={() => patch({ hideFromScreenRecording: !boring.hideFromScreenRecording })}
              />
            </Group>
          </>
        )}

        {section === "about" && (
          <>
            <Group title="Version info">
              <div className="bn-row">
                <span className="bn-row-label">Release name</span>
                <span className="bn-note">Flying Rabbit</span>
              </div>
              <div className="bn-row">
                <span className="bn-row-label">Version</span>
                <span className="bn-note">{version}</span>
              </div>
            </Group>

            <div className="bn-about">
              <p className="bn-credit">Lantas Notch</p>
              <p className="bn-credit is-small">
                Open-source licences are listed in THIRD_PARTY_NOTICES.md in the Lantas
                repository.
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
