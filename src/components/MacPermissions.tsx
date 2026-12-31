import { useCallback, useEffect, useMemo, useState } from "react";
import {
  inTauri,
  openPrivacySettings,
  permissionsStatus,
  requestMacPermission,
  resetMacPermission,
  type MacPermissionKind,
  type MacPermissionState,
  type MacPermissionsStatus,
} from "../lib/native";
import { captureNativeScreen } from "../lib/screen";
import { requestScreenControl, screenControlAllowed } from "../lib/screenControl";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";

/**
 * The macOS permission window, drawn the way Freefall's onboarding permission
 * page works: the real status comes from macOS, allowed rows fold into one
 * green line, the next missing permission is open with its button, and every
 * other one waits below it. Each button asks macOS once (so Lantas appears in
 * that switch list) and opens the exact System Settings page.
 *
 * Boring Notch's onboarding pages use the same plain pattern: one icon, a
 * short reason, a privacy note and a single Allow Access button. See
 * THIRD_PARTY_NOTICES.md.
 */

type MacKey = "accessibility" | "screenRecording" | "microphone" | "speechRecognition";

interface PermissionRow {
  key: MacKey;
  kind: MacPermissionKind;
  pane: "accessibility" | "screen" | "microphone" | "speech";
  title: string;
  why: string;
  icon: IconName;
  ask: "open" | "allow";
}

const ROWS: PermissionRow[] = [
  {
    key: "accessibility",
    kind: "accessibility",
    pane: "accessibility",
    title: "Accessibility",
    why: "Press buttons and type for you. Stops the moment you touch the mouse.",
    icon: "cursor",
    ask: "open",
  },
  {
    key: "screenRecording",
    kind: "screen",
    pane: "screen",
    title: "Screen Recording",
    why: "See your screen, so Lantas knows where to click.",
    icon: "screen",
    ask: "open",
  },
  {
    key: "microphone",
    kind: "microphone",
    pane: "microphone",
    title: "Microphone",
    why: "Hear you while you talk to Lantas Live.",
    icon: "mic",
    ask: "allow",
  },
  {
    key: "speechRecognition",
    kind: "speech",
    pane: "speech",
    title: "Speech Recognition",
    why: "Turn your voice into text for Lantas Live.",
    icon: "message",
    ask: "allow",
  },
];

const EMPTY: MacPermissionsStatus = {
  supported: true,
  screenRecording: false,
  accessibility: false,
  microphone: "notDetermined",
  speechRecognition: "notDetermined",
};

function isGranted(status: MacPermissionsStatus, key: MacKey): boolean {
  if (key === "accessibility") return status.accessibility;
  if (key === "screenRecording") return status.screenRecording;
  const state: MacPermissionState = key === "microphone" ? status.microphone : status.speechRecognition;
  return state === "authorized";
}

/**
 * One plain line under a missing permission: what to do after the switch is
 * on. Freefall's stale-grant note is included, because macOS keeps the grant
 * of an older signed copy after an update.
 */
const HELP: Record<MacPermissionKind, string> = {
  accessibility:
    "Turn Lantas on in the Accessibility list. No relaunch is needed. Already on? Remove Lantas with − and add this copy with +.",
  screen:
    "Turn Lantas on under Screen Recording, then quit and reopen Lantas. Already on? Remove Lantas with − and add this copy with +.",
  microphone: "Turn Lantas on in the Microphone list.",
  speech: "Turn Lantas on in the Speech Recognition list.",
};

export function MacPermissions({
  heading = true,
  footnote,
  compact = false,
}: {
  heading?: boolean;
  footnote?: string;
  compact?: boolean;
}) {
  const desktop = inTauri();
  const [status, setStatus] = useState<MacPermissionsStatus>(EMPTY);
  const [busy, setBusy] = useState<string>("");
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!inTauri()) return;
    const next = await permissionsStatus();
    if (next) setStatus(next);
  }, []);

  useEffect(() => {
    if (!desktop) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 1200);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [desktop, refresh]);

  const grants = useMemo(
    () => ROWS.map((row) => isGranted(status, row.key)),
    [status],
  );
  const firstMissing = grants.indexOf(false);
  const grantedCount = grants.filter(Boolean).length;

  const ask = async (row: PermissionRow) => {
    if (!desktop) {
      setNote({ kind: "error", text: "System Settings only opens from the Lantas desktop app." });
      return;
    }
    setBusy(row.key);
    setNote(null);
    try {
      if (row.ask === "allow") {
        const state: MacPermissionState = row.key === "microphone" ? status.microphone : status.speechRecognition;
        // Not asked yet: macOS shows its own prompt. Only a denied switch
        // needs System Settings.
        if (state === "notDetermined") {
          const next = await requestMacPermission(row.kind);
          if (next) setStatus(next);
          setNote({
            kind: "info",
            text: `Answer the macOS prompt to allow ${row.title}. The switch turns green when you do.`,
          });
          window.setTimeout(() => void refresh(), 1200);
          return;
        }
        await openPrivacySettings(row.pane);
        setNote({ kind: "info", text: HELP[row.kind] });
        return;
      }
      // Asking (or opening the pane, which asks first) adds Lantas to the
      // System Settings list, so there is a switch to turn on.
      const next = await requestMacPermission(row.kind);
      if (next) setStatus(next);
      await openPrivacySettings(row.pane);
      setNote({ kind: "info", text: HELP[row.kind] });
      window.setTimeout(() => void refresh(), 1200);
    } catch (error) {
      setNote({
        kind: "error",
        text: error instanceof Error ? error.message : "macOS did not answer.",
      });
    } finally {
      setBusy("");
    }
  };

  const reset = async (row: PermissionRow) => {
    if (!desktop) return;
    setBusy(row.key);
    setNote(null);
    try {
      const next = await resetMacPermission(row.kind);
      if (next) setStatus(next);
      await openPrivacySettings(row.pane);
      setNote({
        kind: "info",
        text: `Old ${row.title} entry cleared. Turn Lantas on for this copy. ${HELP[row.kind]}`,
      });
    } catch (error) {
      setNote({
        kind: "error",
        text: error instanceof Error ? error.message : "macOS did not answer.",
      });
    } finally {
      setBusy("");
    }
  };

  const testScreen = async () => {
    if (!desktop) return;
    setBusy("test-screen");
    setNote(null);
    try {
      const frame = await captureNativeScreen();
      setNote({
        kind: frame ? "info" : "error",
        text: frame
          ? "Screen Recording works. Lantas can see the screen."
          : "No frame came back. Allow Lantas in Screen Recording, then test again.",
      });
      void refresh();
    } catch (error) {
      setNote({
        kind: "error",
        text: `macOS blocked the capture. Turn Lantas on in Screen Recording, then quit and reopen Lantas. (${
          error instanceof Error ? error.message : String(error)
        })`,
      });
    } finally {
      setBusy("");
    }
  };

  const testControl = async () => {
    if (!desktop) return;
    setBusy("test-control");
    setNote(null);
    if (await screenControlAllowed()) {
      setNote({ kind: "info", text: "Accessibility works. Lantas can click and type in other apps." });
      setBusy("");
      void refresh();
      return;
    }
    const asked = await requestScreenControl();
    setNote({
      kind: asked ? "info" : "error",
      text: asked
        ? "Accessibility is on."
        : "Accessibility is off. Turn Lantas on in the Accessibility list, then test again.",
    });
    setBusy("");
    void refresh();
  };

  return (
    <section className={cx("macperm", compact && "is-compact")} aria-label="macOS permissions">
      {heading && (
        <header className="macperm-head">
          <h3>macOS permissions</h3>
          <p>
            {grantedCount === ROWS.length
              ? "All allowed. Lantas can see, hear and act. Nothing more to do here."
              : "Let Lantas see, hear and act. Allowed ones fold away. Each button opens the right page in System Settings."}
          </p>
        </header>
      )}

      {!desktop && (
        <p className="macperm-offline">
          macOS permissions are managed by the Lantas desktop app on a Mac. In this preview the list
          is read-only.
        </p>
      )}

      <div className="macperm-list">
        {ROWS.map((row, index) => {
          const done = grants[index];
          const current = index === firstMissing;
          if (done) {
            return (
              <div className="macperm-row is-done" key={row.key}>
                <span className="macperm-icon">
                  <Icon name={row.icon} size={14} />
                </span>
                <span className="macperm-title">{row.title}</span>
                <span className="macperm-tag is-on">
                  <Icon name="check" size={11} />
                  Allowed
                </span>
              </div>
            );
          }
          const state: MacPermissionState =
            row.key === "microphone"
              ? status.microphone
              : row.key === "speechRecognition"
                ? status.speechRecognition
                : "notDetermined";
          const showAllow = row.ask === "allow" && state === "notDetermined";
          const denied = state === "denied" || state === "restricted";
          return (
            <div className={cx("macperm-row is-open", current && "is-next")} key={row.key}>
              <span className="macperm-icon">
                <Icon name={row.icon} size={16} />
              </span>
              <div className="macperm-text">
                <span className="macperm-title">{row.title}</span>
                <span className="macperm-why">{row.why}</span>
                {denied && (
                  <span className="macperm-note">
                    {state === "restricted"
                      ? "Your Mac restricts this permission. Ask your administrator."
                      : HELP[row.kind]}
                  </span>
                )}
              </div>
              <span className={cx("macperm-tag", current && "is-next")}>
                {current ? "Next" : "Not yet"}
              </span>
              <div className="macperm-actions">
                <button
                  type="button"
                  className={cx("button-quiet small", current && !compact && "is-primary")}
                  disabled={!desktop || busy === row.key}
                  onClick={() => void ask(row)}
                >
                  {busy === row.key ? "Asking…" : showAllow ? "Allow" : "Open Settings"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {desktop && (
        <div className="macperm-foot">
          <div className="macperm-tests">
            <button
              type="button"
              className="button-quiet small"
              onClick={() => void testControl()}
              disabled={busy !== ""}
            >
              {busy === "test-control" ? "Checking…" : "Test control"}
            </button>
            <button
              type="button"
              className="button-quiet small"
              onClick={() => void testScreen()}
              disabled={busy !== ""}
            >
              {busy === "test-screen" ? "Testing…" : "Test capture"}
            </button>
            {firstMissing >= 0 && ROWS[firstMissing].ask === "open" && (
              <button
                type="button"
                className="button-quiet small"
                onClick={() => void reset(ROWS[firstMissing])}
                disabled={busy !== ""}
              >
                Reset {ROWS[firstMissing].title}
              </button>
            )}
          </div>
          {note && (
            <p className={cx("macperm-msg", note.kind === "error" && "is-error")} role="status">
              {note.text}
            </p>
          )}
          {footnote && <p className="macperm-footnote">{footnote}</p>}
        </div>
      )}
      {!desktop && footnote && <p className="macperm-footnote">{footnote}</p>}
    </section>
  );
}
