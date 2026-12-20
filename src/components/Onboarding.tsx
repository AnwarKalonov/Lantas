import { useCallback, useEffect, useRef, useState } from "react";
import {
  inTauri,
  openPrivacySettings,
  permissionsStatus,
  requestMacPermission,
  testMacPermission,
  type MacPermissionKind,
  type MacPermissionState,
  type MacPermissionsStatus,
} from "../lib/native";
import { useStore } from "../lib/store";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";
import { Mascot } from "./Mascot";

/**
 * First-run pages, in the shape Lantas Live (built from Benson) uses: a short
 * welcome, one page that walks through every macOS permission Lantas needs,
 * and a ready page. Each permission has its own Allow button, then Lantas
 * tests it for real — a capture, the audio engine, event posting — and shows
 * Passed only when the test works. Nobody has to guess which switch is missing.
 */

type Step = "intro" | "welcome" | "permissions" | "ready";
type Key = MacPermissionKind;
type TestState = "idle" | "testing" | "passed" | "failed";

interface Row {
  kind: Key;
  title: string;
  why: string;
  icon: IconName;
  requireRelaunch?: boolean;
}

const ROWS: Row[] = [
  {
    kind: "screen",
    title: "Screen Recording",
    why: "See your screen, so Lantas knows where to click and what you are looking at.",
    icon: "screen",
    requireRelaunch: true,
  },
  {
    kind: "accessibility",
    title: "Accessibility",
    why: "Click, type and scroll for you. It stops the moment you touch the mouse.",
    icon: "cursor",
  },
  {
    kind: "microphone",
    title: "Microphone",
    why: "Hear you when you talk to Lantas Live.",
    icon: "mic",
  },
  {
    kind: "speech",
    title: "Speech Recognition",
    why: "Turn your voice into text for Lantas Live.",
    icon: "message",
  },
];

const EMPTY: MacPermissionsStatus = {
  supported: true,
  screenRecording: false,
  accessibility: false,
  microphone: "notDetermined",
  speechRecognition: "notDetermined",
};

function stateOf(status: MacPermissionsStatus, kind: Key): MacPermissionState {
  if (kind === "accessibility") return status.accessibility ? "authorized" : "denied";
  if (kind === "screen") return status.screenRecording ? "authorized" : "denied";
  if (kind === "microphone") return status.microphone;
  return status.speechRecognition;
}

const HELP: Record<Key, string> = {
  screen:
    "Turn Lantas on under Screen Recording. macOS needs Lantas to quit and reopen after that switch.",
  accessibility:
    "Turn Lantas on in the Accessibility list, then come back here. No relaunch is needed.",
  microphone: "Turn Lantas on in the Microphone list, then test again.",
  speech: "Turn Lantas on in the Speech Recognition list, then test again.",
};

interface TestEntry {
  state: TestState;
  message: string;
}

const IDLE_TESTS: Record<Key, TestEntry> = {
  screen: { state: "idle", message: "" },
  accessibility: { state: "idle", message: "" },
  microphone: { state: "idle", message: "" },
  speech: { state: "idle", message: "" },
};

export function Onboarding({ onDone }: { onDone: (passed: Record<Key, boolean>) => void }) {
  const { notify } = useStore();
  const desktop = inTauri();
  const [step, setStep] = useState<Step>("intro");
  const [status, setStatus] = useState<MacPermissionsStatus>(EMPTY);
  const [tests, setTests] = useState<Record<Key, TestEntry>>(IDLE_TESTS);
  const [busy, setBusy] = useState<Key | "">("");
  const [note, setNote] = useState("");
  const testsRef = useRef(tests);
  testsRef.current = tests;
  const autoRan = useRef<Set<Key>>(new Set());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The opening welcome lasts a few seconds, then hands over to the first
  // page by itself. Continue skips it right away.
  useEffect(() => {
    if (step !== "intro") return;
    const timer = window.setTimeout(() => setStep("welcome"), 2800);
    return () => window.clearTimeout(timer);
  }, [step]);

  const refresh = useCallback(async () => {
    if (!desktop) return null;
    const next = await permissionsStatus().catch(() => null);
    if (next && mounted.current) setStatus(next);
    return next;
  }, [desktop]);

  const runTest = useCallback(
    async (kind: Key) => {
      if (!desktop) return;
      setTests((prev) => ({ ...prev, [kind]: { state: "testing", message: "Running the test…" } }));
      try {
        const result = await testMacPermission(kind);
        if (!mounted.current) return;
        if (!result) {
          setTests((prev) => ({
            ...prev,
            [kind]: { state: "failed", message: "The test did not run. Try again." },
          }));
          return;
        }
        setStatus(result.status);
        setTests((prev) => ({
          ...prev,
          [kind]: { state: result.passed ? "passed" : "failed", message: result.message },
        }));
      } catch (error) {
        if (!mounted.current) return;
        setTests((prev) => ({
          ...prev,
          [kind]: {
            state: "failed",
            message: error instanceof Error ? error.message : "The test did not run. Try again.",
          },
        }));
      }
    },
    [desktop],
  );

  // While the permission page is open, poll macOS. When a switch turns on,
  // Lantas tests that permission by itself, without another click.
  useEffect(() => {
    if (step !== "permissions" || !desktop) return;
    let stopped = false;
    const check = async () => {
      const next = await refresh();
      if (stopped || !next) return;
      for (const row of ROWS) {
        const granted = stateOf(next, row.kind) === "authorized";
        const entry = testsRef.current[row.kind];
        if (
          granted &&
          !autoRan.current.has(row.kind) &&
          entry.state !== "testing" &&
          entry.state !== "passed"
        ) {
          autoRan.current.add(row.kind);
          void runTest(row.kind);
        }
        if (!granted && entry.state === "passed") {
          setTests((prev) => ({ ...prev, [row.kind]: { state: "idle", message: "" } }));
          autoRan.current.delete(row.kind);
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 1400);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [desktop, refresh, runTest, step]);

  const allow = async (row: Row) => {
    if (!desktop) {
      setNote("Permissions can only be granted in the Lantas desktop app on a Mac.");
      return;
    }
    setBusy(row.kind);
    setNote("");
    try {
      const before = stateOf(status, row.kind);
      const next = await requestMacPermission(row.kind).catch(() => null);
      const after = next ? stateOf(next, row.kind) : before;
      if (next) setStatus(next);
      // macOS shows its own prompt the first time. Only when the switch is
      // denied, or the permission has no prompt (Accessibility, Screen
      // Recording), open the exact System Settings page.
      if (after !== "authorized" && (before !== "notDetermined" || row.kind === "accessibility" || row.kind === "screen")) {
        await openPrivacySettings(row.kind).catch(() => false);
        setNote(HELP[row.kind]);
      } else if (after !== "authorized") {
        setNote(`Answer the macOS prompt to allow ${row.title}. The test runs by itself after that.`);
      }
      window.setTimeout(() => {
        void refresh();
      }, 900);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "macOS did not answer.");
    } finally {
      if (mounted.current) setBusy("");
    }
  };

  const retest = async (row: Row) => {
    const next = await refresh();
    if (next && stateOf(next, row.kind) !== "authorized") {
      autoRan.current.delete(row.kind);
      await allow(row);
      return;
    }
    autoRan.current.add(row.kind);
    void runTest(row.kind);
  };

  const passedCount = ROWS.filter((row) => tests[row.kind].state === "passed").length;
  const allPassed = passedCount === ROWS.length;

  const passedMap = (): Record<Key, boolean> => ({
    screen: tests.screen.state === "passed",
    accessibility: tests.accessibility.state === "passed",
    microphone: tests.microphone.state === "passed",
    speech: tests.speech.state === "passed",
  });

  const finish = (granted: Record<Key, boolean>) => {
    if (!granted.screen && !granted.accessibility && !granted.microphone && !granted.speech) {
      notify("You can allow permissions later in Settings → Permissions");
    }
    onDone(granted);
  };

  return (
    <div className="onb-backdrop" role="dialog" aria-modal="true" aria-label="Set up Lantas">
      <div className="onb-panel">
        {step !== "intro" && (
          <div className="onb-progress" aria-hidden="true">
            <span className={cx("onb-dot", step === "welcome" && "is-on")} />
            <span className={cx("onb-dot", step === "permissions" && "is-on")} />
            <span className={cx("onb-dot", step === "ready" && "is-on")} />
          </div>
        )}

        {step === "intro" && (
          <div className="onb-intro" key="intro">
            <div className="onb-intro-glow" aria-hidden="true" />
            <div className="onb-intro-orb">
              <Mascot size={112} expression="wink" follow />
            </div>
            <h1 className="onb-intro-word">Lantas</h1>
            <p className="onb-intro-line">Chat. Build. Browse. Right on your Mac.</p>
            <div className="onb-intro-track" aria-hidden="true">
              <span className="onb-intro-fill" />
            </div>
            <button
              className="onb-intro-skip"
              type="button"
              onClick={() => setStep("welcome")}
            >
              Continue
            </button>
          </div>
        )}

        {step === "welcome" && (
          <div className="onb-stage" key="welcome">
            <div className="onb-orb">
              <Mascot size={104} expression="wink" follow />
            </div>
            <h1>Welcome to Lantas</h1>
            <p className="onb-lede">
              Your assistant for chat, the browser and the things on your screen. First, let us
              make sure Lantas has the permissions it needs — and test each one for you.
            </p>
            <ul className="onb-points">
              <li>
                <Icon name="check" size={13} /> One page for every permission
              </li>
              <li>
                <Icon name="check" size={13} /> Lantas tests each one and shows Passed
              </li>
              <li>
                <Icon name="check" size={13} /> Takes about a minute
              </li>
            </ul>
            <div className="onb-actions">
              <button className="onb-primary" type="button" onClick={() => setStep("permissions")}>
                Get started
              </button>
            </div>
          </div>
        )}

        {step === "permissions" && (
          <div className="onb-stage" key="permissions">
            <div className="onb-head">
              <div>
                <h1>Allow and test</h1>
                <p className="onb-lede">
                  Turn each one on, then Lantas checks that it really works.
                  <span className="onb-count">
                    {passedCount} of {ROWS.length} passed
                  </span>
                </p>
              </div>
              <button
                className="onb-ghost onb-refresh"
                type="button"
                onClick={() => {
                  void refresh();
                  setNote("");
                }}
              >
                Refresh
              </button>
            </div>

            {!desktop && (
              <p className="onb-note">
                You are viewing the browser preview. Permissions can only be granted in the
                Lantas desktop app on a Mac. You can continue to look around.
              </p>
            )}

            <div className="onb-list">
              {ROWS.map((row) => {
                const granted = stateOf(status, row.kind) === "authorized";
                const test = tests[row.kind];
                return (
                  <div
                    key={row.kind}
                    className={cx(
                      "onb-row",
                      granted && "is-granted",
                      test.state === "passed" && "is-passed",
                      test.state === "failed" && "is-failed",
                    )}
                  >
                    <span className="onb-row-icon" aria-hidden="true">
                      <Icon name={row.icon} size={17} />
                    </span>
                    <div className="onb-row-main">
                      <div className="onb-row-title">
                        <span>{row.title}</span>
                        {test.state === "passed" && (
                          <span className="onb-badge is-passed">
                            <Icon name="check" size={11} /> Passed
                          </span>
                        )}
                        {test.state === "failed" && (
                          <span className="onb-badge is-failed">Not yet</span>
                        )}
                      </div>
                      <p className="onb-row-why">{row.why}</p>
                      {test.state === "testing" && (
                        <p className="onb-row-result is-test">Testing…</p>
                      )}
                      {(test.state === "passed" || test.state === "failed") && test.message && (
                        <p
                          className={cx(
                            "onb-row-result",
                            test.state === "passed" ? "is-ok" : "is-err",
                          )}
                        >
                          {test.message}
                        </p>
                      )}
                    </div>
                    <div className="onb-row-actions">
                      {test.state === "passed" ? (
                        <button
                          className="onb-ghost"
                          type="button"
                          disabled={!desktop}
                          onClick={() => void retest(row)}
                        >
                          Test again
                        </button>
                      ) : test.state === "testing" ? (
                        <span className="onb-working" aria-label="Testing">
                          <span />
                          <span />
                          <span />
                        </span>
                      ) : (
                        <>
                          {test.state === "failed" && granted && (
                            <button
                              className="onb-ghost"
                              type="button"
                              disabled={!desktop}
                              onClick={() => void retest(row)}
                            >
                              Test again
                            </button>
                          )}
                          <button
                            className={cx("onb-allow", granted && "is-soft")}
                            type="button"
                            disabled={!desktop || busy === row.kind}
                            onClick={() => void retest(row)}
                          >
                            {busy === row.kind
                              ? "Waiting…"
                              : granted
                                ? "Test"
                                : "Allow"}
                          </button>
                          {!granted && (
                            <button
                              className="onb-link"
                              type="button"
                              disabled={!desktop}
                              onClick={() => void openPrivacySettings(row.kind)}
                              title="Open the macOS settings page for this permission"
                            >
                              Settings
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {note && <p className="onb-note">{note}</p>}

            <div className="onb-actions onb-actions-split">
              <button className="onb-ghost" type="button" onClick={() => setStep("welcome")}>
                Back
              </button>
              <div className="onb-actions-right">
                <button className="onb-link" type="button" onClick={() => finish(passedMap())}>
                  Skip for now
                </button>
                <button
                  className="onb-primary"
                  type="button"
                  disabled={!allPassed}
                  onClick={() => setStep("ready")}
                >
                  {allPassed ? "Continue" : `Test all ${ROWS.length} to continue`}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === "ready" && (
          <div className="onb-stage" key="ready">
            <div className="onb-orb">
              <Mascot size={104} expression="success" follow />
            </div>
            <h1>You are all set</h1>
            <p className="onb-lede">
              Lantas passed every permission test. You can change any of this later in Settings →
              Permissions.
            </p>
            <div className="onb-passed-list">
              {ROWS.map((row) => (
                <span key={row.kind} className="onb-passed-chip">
                  <Icon name="check" size={12} /> {row.title}
                </span>
              ))}
            </div>
            <div className="onb-actions">
              <button className="onb-primary" type="button" onClick={() => finish(passedMap())}>
                Open Lantas
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
