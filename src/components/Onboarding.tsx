import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { PROVIDERS } from "../lib/data";
import { getComposio, setComposioKey } from "../lib/composio";
import {
  inTauri,
  openExternal,
  openPrivacySettings,
  permissionsStatus,
  requestMacPermission,
  testMacPermission,
  type MacPermissionKind,
  type MacPermissionState,
  type MacPermissionsStatus,
} from "../lib/native";
import { getProvider, isConfigured, testProvider } from "../lib/providers";
import { useStore } from "../lib/store";
import type { ProviderId } from "../lib/types";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";
import { Mascot } from "./Mascot";
import { OnboardingScene } from "./OnboardingScene";
import "../styles-onboarding.css";

/**
 * First-run experience for Lantas.
 *
 * Five short pages: an animated 3D welcome, every macOS permission (never
 * blocking — Next always works), provider API keys, the Composio key, and a
 * visual tour of where things live. Everything can be changed later in
 * Settings, and the whole flow can be replayed from Settings → General.
 */

type Step = "welcome" | "permissions" | "keys" | "composio" | "tour";
type NativeKey = MacPermissionKind;
type RowId = NativeKey | "notifications" | "files" | "automation";
type TestState = "idle" | "testing" | "passed" | "failed";

const STEPS: Array<{ id: Step; label: string }> = [
  { id: "welcome", label: "Welcome" },
  { id: "permissions", label: "Access" },
  { id: "keys", label: "API keys" },
  { id: "composio", label: "Apps" },
  { id: "tour", label: "Tour" },
];

interface Row {
  id: RowId;
  kind?: NativeKey;
  title: string;
  why: string;
  icon: IconName;
}

const ROWS: Row[] = [
  {
    id: "screen",
    kind: "screen",
    title: "Screen Recording",
    why: "See the window you are looking at, so Lantas knows what you mean and where to click.",
    icon: "screen",
  },
  {
    id: "accessibility",
    kind: "accessibility",
    title: "Accessibility",
    why: "Click, type and scroll for you. It stops the moment you touch the mouse.",
    icon: "cursor",
  },
  {
    id: "microphone",
    kind: "microphone",
    title: "Microphone",
    why: "Hear you when you talk to Lantas or Lantas Live.",
    icon: "mic",
  },
  {
    id: "speech",
    kind: "speech",
    title: "Speech Recognition",
    why: "Turn your voice into words on this Mac for wake words and spoken commands.",
    icon: "message",
  },
  {
    id: "notifications",
    title: "Notifications",
    why: "Quiet alerts when a long task finishes or Lantas needs your answer.",
    icon: "alert",
  },
  {
    id: "files",
    title: "Files & folders",
    why: "Read and edit the folder you pick, and run commands inside it.",
    icon: "folder",
  },
  {
    id: "automation",
    title: "Automation",
    why: "Lantas Live can control apps like Finder, Music and your browser when you ask it to.",
    icon: "bolt",
  },
];

const EMPTY: MacPermissionsStatus = {
  supported: true,
  screenRecording: false,
  accessibility: false,
  microphone: "notDetermined",
  speechRecognition: "notDetermined",
};

const HELP: Record<NativeKey, string> = {
  screen:
    "Turn Lantas on under Screen Recording. macOS needs Lantas to quit and reopen after that switch.",
  accessibility:
    "Turn Lantas on in the Accessibility list, then come back here. No relaunch is needed.",
  microphone: "Turn Lantas on in the Microphone list, then test again.",
  speech: "Turn Lantas on in the Speech Recognition list, then test again.",
};

function stateOf(status: MacPermissionsStatus, kind: NativeKey): MacPermissionState {
  if (kind === "accessibility") return status.accessibility ? "authorized" : "denied";
  if (kind === "screen") return status.screenRecording ? "authorized" : "denied";
  if (kind === "microphone") return status.microphone;
  return status.speechRecognition;
}

interface TestEntry {
  state: TestState;
  message: string;
}

const IDLE_TESTS: Record<NativeKey, TestEntry> = {
  screen: { state: "idle", message: "" },
  accessibility: { state: "idle", message: "" },
  microphone: { state: "idle", message: "" },
  speech: { state: "idle", message: "" },
};

const KEY_PROVIDERS: ProviderId[] = [
  "anthropic",
  "openai",
  "openrouter",
  "google",
  "groq",
  "opencode",
];

const KEY_TESTS_INIT: Record<string, { state: "idle" | "testing" | "ok" | "err"; message: string }> = {};

type NotifState = "unsupported" | "default" | "granted" | "denied";

function readNotificationState(): NotifState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  const permission = Notification.permission;
  return permission === "granted" ? "granted" : permission === "denied" ? "denied" : "default";
}

const TOUR = [
  {
    kicker: "Tour · Ask",
    title: "One place for chat, building and browsing.",
    body: "Your threads and projects sit on the left. Ask in the composer, attach files, or type / to run a command. Compare models is a slash command now: type /compare.",
    points: [
      "Type / for /compare, /init, /plan and your own commands",
      "Everything lives in threads, so you can come back to it",
    ],
  },
  {
    kicker: "Tour · See it happen",
    title: "The work opens beside you, live.",
    body: "Documents, HTML, code and 3D files open in the studio on the right. Edit them in place, or highlight a line and tell Lantas what to change — the selection goes with your message.",
    points: [
      "Live preview for HTML and PDF, a code editor that syncs with VS Code",
      "STL files open in a 3D viewer; OpenSCAD and TRELLIS build new models",
    ],
  },
  {
    kicker: "Tour · Let it act",
    title: "Lantas Live talks, listens and does.",
    body: "Computer opens Lantas Live on your Mac, with the mascot in the top bar instead of a pile of icons. It answers to your wake word and runs instant commands without spending model tokens. It speaks with the macOS voice, or your Kokoro voice when a local bridge is running.",
    points: [
      "Say “Hey Lantas, open Safari” — handled on this Mac, instantly",
      "The small gear beside Computer opens Lantas Live settings",
    ],
  },
  {
    kicker: "Tour · Make it yours",
    title: "Settings that stay out of your way.",
    body: "Open Settings with ⌘, to change your theme, Kokoro voice, permissions, keys and Lantas Live. Sections fold so only the part you need is open. You can replay this tour there whenever you like.",
    points: [
      "Lantas Live: wake word, voice, instant commands",
      "Collapsible sections for Notch, Lantas Live, Providers and more",
    ],
  },
];

function TourMock({ slide }: { slide: number }) {
  const focus = ["composer", "studio", "computer", "settings"][slide] ?? "composer";
  const callouts = [
    "Type / — Compare models lives in the slash menu",
    "Highlight text, then ask Lantas to change it",
    "Lantas Live: the mascot talks; the gear edits its settings",
    "Settings: foldable sections, Kokoro voices, instant commands",
  ];
  return (
    <div className={cx("ob-mock", `ob-mock-s${slide}`)} aria-hidden="true">
      <div className="ob-mock-chrome">
        <span className="ob-mock-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="ob-mock-address">Lantas</span>
        <span className={cx("ob-mock-utility", focus === "settings" && "is-focus")}>
          <Icon name="settings" size={12} />
        </span>
      </div>
      <div className="ob-mock-body">
        <aside className="ob-mock-side">
          <div className="ob-mock-new">
            <Icon name="plus" size={9} /> New thread
          </div>
          <div className="ob-mock-side-row is-on">
            <span className="ob-mock-side-dot" /> Launch page
          </div>
          <div className="ob-mock-side-row">
            <span className="ob-mock-side-dot" /> Tax summary
          </div>
          <div className="ob-mock-side-row">
            <span className="ob-mock-side-dot" /> 3D bracket
          </div>
          <div className="ob-mock-side-sep" />
          <div className="ob-mock-side-label">Projects</div>
          <div className="ob-mock-side-row">
            <Icon name="folder" size={9} /> lantas-site
          </div>
          <div className="ob-mock-side-row">
            <Icon name="folder" size={9} /> cad-parts
          </div>
        </aside>

        <div className={cx("ob-mock-chat", focus === "composer" && "has-focus")}>
          <div className="ob-mock-msg is-user">Build a launch page and a printable stand.</div>
          <div className="ob-mock-msg is-bot">
            <span className="ob-mock-line w80" />
            <span className="ob-mock-line w55" />
            <div className="ob-mock-files">
              <span>
                <Icon name="doc" size={9} /> index.html
              </span>
              <span>
                <Icon name="layers" size={9} /> stand.stl
              </span>
            </div>
          </div>
          <div className="ob-mock-composer-wrap">
            {slide === 0 && (
              <div className="ob-mock-slashmenu">
                <div className="is-on">
                  <code>/compare</code>
                  <span>Compare models</span>
                  <kbd>⏎</kbd>
                </div>
                <div>
                  <code>/init</code>
                  <span>Write AGENTS.md</span>
                </div>
                <div>
                  <code>/plan</code>
                  <span>Draft a plan</span>
                </div>
              </div>
            )}
            <div className={cx("ob-mock-composer", focus === "composer" && "is-focus")}>
              <span className={cx("ob-mock-slash", slide === 0 && "is-lit")}>/</span>
              <span className="ob-mock-typed">{slide === 0 ? "com" : "Ask anything…"}</span>
              <span className="ob-mock-send">
                <Icon name="arrowUp" size={9} />
              </span>
            </div>
            <div className="ob-mock-composer-tools">
              <span className={cx("ob-mock-computer", focus === "computer" && "is-focus")}>
                <Icon name="screen" size={9} /> Computer
              </span>
              <span className={cx("ob-mock-gear", focus === "computer" && "is-focus")}>
                <Icon name="settings" size={10} />
              </span>
              <span className="ob-mock-live-pill">
                <span className="ob-mock-live-mascot">
                  <Mascot
                    size={22}
                    expression="wink"
                    follow={false}
                    interactive={false}
                    ambient={false}
                  />
                </span>
                {slide === 2 ? (
                  <span className="ob-mock-wave">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <span className="ob-mock-live-dot" />
                )}
              </span>
            </div>
          </div>
        </div>

        <aside className={cx("ob-mock-studio", focus === "studio" && "is-focus")}>
          <div className="ob-mock-tabs">
            <span className={slide === 1 ? "is-on" : ""}>report.pdf</span>
            <span>page.html</span>
            <span>stand.stl</span>
          </div>
          <div className="ob-mock-preview">
            {slide === 1 ? (
              <>
                <div className="ob-mock-paper">
                  <span className="ob-mock-h" />
                  <span className="ob-mock-line w80" />
                  <span className="ob-mock-line w95" />
                  <span className="ob-mock-line w70" />
                  <span className="ob-mock-highlight">selected for Lantas</span>
                  <span className="ob-mock-line w85" />
                </div>
                <div className="ob-mock-preview-note">
                  <Icon name="sparkle" size={10} /> Selection goes with your next ask
                </div>
              </>
            ) : slide === 2 ? (
              <div className="ob-mock-live-panel">
                <div className="ob-mock-live-head">
                  <span className="ob-mock-live-avatar">
                    <Mascot
                      size={38}
                      expression="wink"
                      follow={false}
                      interactive={false}
                      ambient={false}
                    />
                  </span>
                  <span className="ob-mock-wave is-big">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
                <div className="ob-mock-live-rows">
                  <span>
                    Wake word <b>“Hey Lantas”</b>
                  </span>
                  <span>
                    “Open app” <b>Safari</b>
                  </span>
                  <span>
                    Voice <b>Kokoro · Heart</b>
                  </span>
                </div>
              </div>
            ) : focus === "settings" ? (
              <div className="ob-mock-settings">
                <div className="ob-mock-setting-head is-open">
                  <Icon name="screen" size={10} /> Notch
                  <Icon name="chevronDown" size={9} />
                </div>
                <div className="ob-mock-setting-lines">
                  <span />
                  <span />
                </div>
                <div className="ob-mock-setting-head is-open">
                  <Icon name="bolt" size={10} /> Lantas Live
                  <Icon name="chevronDown" size={9} />
                </div>
                <div className="ob-mock-setting-lines">
                  <span />
                  <span />
                </div>
                <div className="ob-mock-setting-head">
                  <Icon name="key" size={10} /> Providers
                  <Icon name="chevronRight" size={9} />
                </div>
              </div>
            ) : (
              <>
                <div className="ob-mock-paper">
                  <span className="ob-mock-h" />
                  <span className="ob-mock-line w90" />
                  <span className="ob-mock-line w75" />
                  <span className="ob-mock-line w85" />
                  <span className="ob-mock-line w55" />
                </div>
                <div className="ob-mock-block">
                  <span />
                  <span />
                  <span />
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
      <div className={cx("ob-mock-callout", `is-${focus}`)}>
        <span className="ob-mock-callout-dot" />
        {callouts[slide]}
      </div>
    </div>
  );
}

export function Onboarding({ onDone }: { onDone: (passed: Record<NativeKey, boolean>) => void }) {
  const { state, setSettings, updateProvider, notify } = useStore();
  const settings = state.settings;
  const desktop = inTauri();
  const still = settings.reduceMotion;

  const [step, setStep] = useState<Step>("welcome");
  const [maxStep, setMaxStep] = useState(0);
  const [tourIndex, setTourIndex] = useState(0);
  const [status, setStatus] = useState<MacPermissionsStatus>(EMPTY);
  const [tests, setTests] = useState<Record<NativeKey, TestEntry>>(IDLE_TESTS);
  const [busy, setBusy] = useState<string>("");
  const [note, setNote] = useState("");
  const [notifState, setNotifState] = useState<NotifState>(readNotificationState);
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  const [keyTests, setKeyTests] = useState(KEY_TESTS_INIT);
  const [composioDraft, setComposioDraft] = useState(() => getComposio()?.apiKey ?? "");
  const [composioReveal, setComposioReveal] = useState(false);

  const testsRef = useRef(tests);
  testsRef.current = tests;
  const autoRan = useRef<Set<NativeKey>>(new Set());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The onboarding owns the whole window while it is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const stepIndex = STEPS.findIndex((item) => item.id === step);

  const jumpTo = useCallback((next: Step) => {
    setStep(next);
    setNote("");
    if (next === "tour") setTourIndex(0);
    const index = STEPS.findIndex((item) => item.id === next);
    setMaxStep((current) => Math.max(current, index));
  }, []);

  const refresh = useCallback(async () => {
    if (!desktop) return null;
    const next = await permissionsStatus().catch(() => null);
    if (next && mounted.current) setStatus(next);
    return next;
  }, [desktop]);

  const runTest = useCallback(
    async (kind: NativeKey) => {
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

  // Refresh permission status as soon as the access page opens, then poll while
  // it is visible. When a switch turns on, Lantas tests it without another click.
  useEffect(() => {
    if (step !== "permissions") return;
    if (!desktop) return;
    let stopped = false;
    const check = async () => {
      const next = await refresh();
      if (stopped || !next) return;
      for (const row of ROWS) {
        if (!row.kind) continue;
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
          setTests((prev) => ({ ...prev, [row.kind!]: { state: "idle", message: "" } }));
          autoRan.current.delete(row.kind);
        }
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 1500);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [desktop, refresh, runTest, step]);

  const allowNative = useCallback(
    async (kind: NativeKey) => {
      if (!desktop) {
        setNote("Permissions can only be granted in the Lantas desktop app on a Mac.");
        return;
      }
      setBusy(kind);
      setNote("");
      try {
        const before = stateOf(status, kind);
        const next = await requestMacPermission(kind).catch(() => null);
        const after = next ? stateOf(next, kind) : before;
        if (next) setStatus(next);
        // macOS shows its own prompt the first time. Only when the switch is
        // denied, or the permission has no prompt (Accessibility, Screen
        // Recording), open the exact System Settings page.
        if (
          after !== "authorized" &&
          (before !== "notDetermined" || kind === "accessibility" || kind === "screen")
        ) {
          await openPrivacySettings(kind).catch(() => false);
          setNote(HELP[kind]);
        } else if (after !== "authorized") {
          setNote(
            `Answer the macOS prompt to allow Lantas. The test runs by itself after that.`,
          );
        }
        window.setTimeout(() => void refresh(), 900);
      } catch (error) {
        setNote(error instanceof Error ? error.message : "macOS did not answer.");
      } finally {
        if (mounted.current) setBusy("");
      }
    },
    [desktop, refresh, status],
  );

  const retestNative = useCallback(
    async (kind: NativeKey) => {
      const next = await refresh();
      if (next && stateOf(next, kind) !== "authorized") {
        autoRan.current.delete(kind);
        await allowNative(kind);
        return;
      }
      if (!next && !desktop) {
        setNote("Permissions can only be tested in the Lantas desktop app on a Mac.");
        return;
      }
      autoRan.current.add(kind);
      void runTest(kind);
    },
    [allowNative, desktop, refresh, runTest],
  );

  const askNotifications = async () => {
    const current = readNotificationState();
    if (current === "unsupported") {
      setNote("Notifications can be turned on later in Settings.");
      return;
    }
    if (current === "denied") {
      setNote("Notifications are off for Lantas in System Settings. You can turn them on later.");
      setNotifState("denied");
      return;
    }
    try {
      if (typeof Notification.requestPermission === "function") {
        const answer = await Notification.requestPermission();
        setNotifState(answer === "granted" ? "granted" : answer === "denied" ? "denied" : "default");
      }
    } catch {
      setNote("Notifications can be turned on later in Settings.");
    }
  };

  const filesGranted = settings.fileAccess && settings.terminalAccess;

  const passedMap = useCallback((): Record<NativeKey, boolean> => {
    return {
      screen:
        tests.screen.state === "passed" ||
        stateOf(status, "screen") === "authorized" ||
        settings.screenAccess,
      accessibility:
        tests.accessibility.state === "passed" ||
        stateOf(status, "accessibility") === "authorized" ||
        settings.computerControl,
      microphone:
        tests.microphone.state === "passed" || stateOf(status, "microphone") === "authorized",
      speech: tests.speech.state === "passed" || stateOf(status, "speech") === "authorized",
    };
  }, [settings.computerControl, settings.screenAccess, status, tests]);

  const finish = useCallback(() => {
    const passed = passedMap();
    if (desktop && !Object.values(passed).some(Boolean)) {
      notify("You can allow permissions later in Settings → Permissions");
    }
    onDone(passed);
  }, [desktop, notify, onDone, passedMap]);

  // Escape leaves setup the same way Skip does.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        target.blur();
        return;
      }
      event.preventDefault();
      finish();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finish]);

  const goNext = () => {
    if (step === "welcome") return jumpTo("permissions");
    if (step === "permissions") return jumpTo("keys");
    if (step === "keys") return jumpTo("composio");
    if (step === "composio") return jumpTo("tour");
    if (step === "tour") {
      if (tourIndex < TOUR.length - 1) setTourIndex((index) => index + 1);
      else finish();
    }
  };

  const goBack = () => {
    if (step === "welcome") return;
    if (step === "tour" && tourIndex > 0) {
      setTourIndex((index) => index - 1);
      return;
    }
    const previous = STEPS[Math.max(0, stepIndex - 1)]?.id ?? "welcome";
    setStep(previous);
    setNote("");
  };

  const setProviderKey = (id: ProviderId, value: string) => {
    updateProvider(id, { apiKey: value });
    if (value.trim().length < 8) return;
    const defaultConfig = settings.providers[settings.defaultProvider];
    if (!isConfigured(settings.defaultProvider, defaultConfig)) {
      const meta = getProvider(id);
      const model = meta.models[0];
      if (model) setSettings({ defaultProvider: id, defaultModel: model });
    }
  };

  const runKeyTest = async (id: ProviderId) => {
    const config = settings.providers[id];
    if (!config?.apiKey.trim()) return;
    setKeyTests((prev) => ({ ...prev, [id]: { state: "testing", message: "Testing the key…" } }));
    try {
      const result = await testProvider(id, config);
      if (!mounted.current) return;
      if (result.ok) {
        if (result.models?.length) updateProvider(id, { models: result.models });
        const defaultConfig = settings.providers[settings.defaultProvider];
        if (!isConfigured(settings.defaultProvider, defaultConfig)) {
          const meta = getProvider(id);
          const model = meta.models[0] ?? result.models?.[0];
          if (model) setSettings({ defaultProvider: id, defaultModel: model });
        }
        setKeyTests((prev) => ({ ...prev, [id]: { state: "ok", message: "Connected" } }));
      } else {
        setKeyTests((prev) => ({ ...prev, [id]: { state: "err", message: result.detail } }));
      }
    } catch (error) {
      if (!mounted.current) return;
      setKeyTests((prev) => ({
        ...prev,
        [id]: {
          state: "err",
          message: error instanceof Error ? error.message : "The test did not run.",
        },
      }));
    }
  };

  const onComposioChange = (value: string) => {
    setComposioDraft(value);
    setComposioKey(value);
  };

  const readyCount = ROWS.filter((row) => {
    if (row.id === "notifications") return notifState === "granted";
    if (row.id === "files") return filesGranted;
    if (row.id === "automation") return false;
    if (!row.kind) return false;
    return tests[row.kind].state === "passed" || stateOf(status, row.kind) === "authorized";
  }).length;
  const permissionTotal = ROWS.filter((row) => row.id !== "automation").length;

  const providerReady = (id: ProviderId) =>
    isConfigured(id, settings.providers[id] ?? { apiKey: "", baseUrl: "", enabled: false, models: [] });

  return (
    <div className="ob-shell" role="dialog" aria-modal="true" aria-label="Set up Lantas">
      <div className="ob-atmosphere" aria-hidden="true" />
      <header className="ob-top">
        <button
          type="button"
          className="ob-brand"
          onClick={() => setStep("welcome")}
          aria-label="Lantas welcome"
        >
          <span className="ob-brand-mark">
            <Mascot size={22} expression="idle" follow={false} interactive={false} ambient={false} />
          </span>
          <span className="ob-brand-name">Lantas</span>
        </button>

        <nav className="ob-steps" aria-label="Setup progress">
          <span
            className="ob-steps-rail"
            aria-hidden="true"
            style={{ "--ob-progress": `${(stepIndex / (STEPS.length - 1)) * 100}%` } as CSSProperties}
          />
          {STEPS.map((item, index) => {
            const active = item.id === step;
            const done = index < stepIndex;
            const reachable = index <= maxStep;
            return (
              <button
                key={item.id}
                type="button"
                className={cx("ob-step", active && "is-active", done && "is-done")}
                disabled={!reachable}
                onClick={() => jumpTo(item.id)}
                aria-current={active ? "step" : undefined}
              >
                <span className="ob-step-dot">
                  {done ? <Icon name="check" size={9} /> : <span>{index + 1}</span>}
                </span>
                <span className="ob-step-label">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button type="button" className="ob-skip" onClick={finish}>
          Skip setup
        </button>
      </header>

      <main className={cx("ob-main", `ob-main-${step}`)} key={step}>
        {step === "welcome" && (
          <div className="ob-welcome">
            <div className="ob-hero-copy">
              <p className="ob-kicker">
                <span className="ob-kicker-dot" /> Welcome to Lantas
              </p>
              <h1 className="ob-hero-title">
                <span>Your Mac,</span>
                <span>with a mind of its own.</span>
              </h1>
              <p className="ob-hero-sub">
                Chat, build, browse and let it act on your desktop. A short setup gets your
                permissions, keys and voice ready — then it is yours.
              </p>
              <div className="ob-hero-actions">
                <button type="button" className="ob-primary ob-primary-lg" onClick={goNext}>
                  Get started
                  <Icon name="chevronRight" size={15} />
                </button>
                <span className="ob-hero-meta">About a minute · 5 short steps</span>
              </div>
              <ul className="ob-hero-tags" aria-label="Highlights">
                <li>
                  <Icon name="bolt" size={12} /> Local Kokoro voices
                </li>
                <li>
                  <Icon name="screen" size={12} /> Lantas Live on your Mac
                </li>
                <li>
                  <Icon name="layers" size={12} /> Live studio and 3D
                </li>
              </ul>
            </div>
            <div className="ob-scene-wrap">
              <OnboardingScene still={still} />
            </div>
          </div>
        )}

        {step === "permissions" && (
          <section className="ob-step-wrap">
            <div className="ob-step-head">
              <p className="ob-kicker">
                <span className="ob-kicker-dot" /> Step 2 of 5 · Access
              </p>
              <h1>Give Lantas the keys to your Mac.</h1>
              <p className="ob-lede">
                Allow what you are comfortable with now. Lantas tests each permission for real, and
                you can change any of them later in Settings.
              </p>
            </div>

            <div className="ob-card ob-perm-card">
              <div className="ob-card-row">
                <span className="ob-ready-count">
                  {readyCount} of {permissionTotal} ready
                </span>
                {desktop ? (
                  <button
                    type="button"
                    className="ob-mini-btn"
                    onClick={() => {
                      void refresh();
                      setNote("");
                    }}
                  >
                    <Icon name="refresh" size={12} /> Refresh
                  </button>
                ) : (
                  <span className="ob-preview-tag">Browser preview</span>
                )}
              </div>

              {!desktop && (
                <p className="ob-note">
                  You are looking at the browser preview. macOS permissions can only be granted in
                  the Lantas desktop app; you can still click Next and look around.
                </p>
              )}

              <div className="ob-perm-list">
                {ROWS.map((row) => {
                  const kind = row.kind;
                  const granted =
                    row.id === "notifications"
                      ? notifState === "granted"
                      : row.id === "files"
                        ? filesGranted
                        : row.id === "automation"
                          ? false
                          : kind
                            ? stateOf(status, kind) === "authorized"
                            : false;
                  const test = kind ? tests[kind] : null;
                  const tested = test?.state === "passed";
                  const failed = test?.state === "failed";
                  const testing = test?.state === "testing";
                  const currentState = kind ? stateOf(status, kind) : "notDetermined";
                  return (
                    <div
                      key={row.id}
                      className={cx(
                        "ob-perm-row",
                        granted && "is-granted",
                        tested && "is-tested",
                        testing && "is-busy",
                      )}
                    >
                      <span className="ob-perm-icon" aria-hidden="true">
                        <Icon name={row.icon} size={17} />
                      </span>
                      <div className="ob-perm-main">
                        <div className="ob-perm-title">
                          <span>{row.title}</span>
                          {tested ? (
                            <span className="ob-badge is-ok">
                              <Icon name="check" size={10} /> Tested
                            </span>
                          ) : granted ? (
                            <span className="ob-badge is-ok">
                              <Icon name="check" size={10} /> Allowed
                            </span>
                          ) : failed ? (
                            <span className="ob-badge">Not yet</span>
                          ) : row.id === "automation" ? (
                            <span className="ob-badge is-soft">On demand</span>
                          ) : row.id === "notifications" && notifState === "unsupported" ? (
                            <span className="ob-badge">Later</span>
                          ) : null}
                          {row.id === "screen" && granted && (
                            <span className="ob-badge is-soft">Relaunch may be needed</span>
                          )}
                        </div>
                        <p className="ob-perm-why">{row.why}</p>
                        {failed && test?.message && (
                          <p className="ob-perm-result is-err">{test.message}</p>
                        )}
                        {testing && <p className="ob-perm-result">Checking that it works…</p>}
                      </div>
                      <div className="ob-perm-action">
                        {row.id === "automation" ? (
                          <button
                            type="button"
                            className="ob-row-btn is-soft"
                            disabled={!desktop}
                            onClick={() => {
                              if (desktop) void openPrivacySettings("automation").catch(() => false);
                              else setNote("Automation can only be changed in the Lantas desktop app on a Mac.");
                            }}
                          >
                            {desktop ? "Open Settings" : "Mac only"}
                          </button>
                        ) : row.id === "notifications" ? (
                          <button
                            type="button"
                            className={cx("ob-row-btn", granted && "is-done")}
                            disabled={granted || notifState === "unsupported"}
                            onClick={() => void askNotifications()}
                          >
                            {granted
                              ? "Allowed"
                              : notifState === "unsupported"
                                ? "Later"
                                : notifState === "denied"
                                  ? "Settings"
                                  : "Allow"}
                          </button>
                        ) : row.id === "files" ? (
                          <button
                            type="button"
                            className={cx("ob-row-btn", filesGranted && "is-done")}
                            disabled={filesGranted}
                            onClick={() => setSettings({ fileAccess: true, terminalAccess: true })}
                          >
                            {filesGranted ? "Allowed" : "Allow"}
                          </button>
                        ) : kind && testing ? (
                          <span className="ob-working" aria-label="Testing">
                            <span />
                            <span />
                            <span />
                          </span>
                        ) : kind ? (
                          <button
                            type="button"
                            className={cx(
                              "ob-row-btn",
                              granted && !tested && "is-soft",
                              tested && "is-done",
                            )}
                            disabled={!desktop || busy === kind}
                            onClick={() => void retestNative(kind)}
                          >
                            {busy === kind
                              ? "Waiting…"
                              : !desktop
                                ? "Mac only"
                                : tested
                                  ? "Test again"
                                  : granted
                                    ? "Test"
                                    : currentState === "denied"
                                      ? "Open Settings"
                                      : "Allow"}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {note && <p className="ob-note ob-note-live">{note}</p>}
            </div>

            <div className="ob-actions">
              <button type="button" className="ob-ghost" onClick={goBack}>
                <Icon name="chevronRight" size={13} className="ob-flip" /> Back
              </button>
              <div className="ob-actions-right">
                <span className="ob-actions-hint">You can skip any permission for now.</span>
                <button type="button" className="ob-primary" onClick={goNext}>
                  Next <Icon name="chevronRight" size={14} />
                </button>
              </div>
            </div>
          </section>
        )}

        {step === "keys" && (
          <section className="ob-step-wrap">
            <div className="ob-step-head">
              <p className="ob-kicker">
                <span className="ob-kicker-dot" /> Step 3 of 5 · API keys
              </p>
              <h1>Connect a model provider.</h1>
              <p className="ob-lede">
                Add at least one key to start chatting. Keys stay on this Mac and work for both
                Lantas and Lantas Live — Lantas Live will not ask for a key again.
              </p>
            </div>

            <div className="ob-key-grid">
              {KEY_PROVIDERS.map((id) => {
                const meta = getProvider(id);
                const config = settings.providers[id];
                const value = config?.apiKey ?? "";
                const ready = providerReady(id);
                const test = keyTests[id] ?? { state: "idle" as const, message: "" };
                const docsUrl = `https://${meta.docs.split(/[ ·]/)[0]}`;
                return (
                  <article key={id} className={cx("ob-card ob-key-card", ready && "is-ready")}>
                    <div className="ob-key-head">
                      <div className="ob-key-id">
                        <span className="ob-key-mark" aria-hidden="true">
                          {meta.name.slice(0, 1)}
                        </span>
                        <div>
                          <span className="ob-key-name">{meta.name}</span>
                          <span className="ob-key-desc">{meta.description}</span>
                        </div>
                      </div>
                      {ready && (
                        <span className="ob-badge is-ok">
                          <Icon name="check" size={10} /> Saved
                        </span>
                      )}
                    </div>
                    <div className="ob-key-inputwrap">
                      <span className="ob-key-glyph" aria-hidden="true">
                        <Icon name="key" size={13} />
                      </span>
                      <input
                        type={reveal[id] ? "text" : "password"}
                        className="ob-key-input"
                        value={value}
                        placeholder={`${meta.name} API key`}
                        aria-label={`${meta.name} API key`}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => setProviderKey(id, event.target.value)}
                      />
                      <button
                        type="button"
                        className="ob-key-reveal"
                        onClick={() => setReveal((prev) => ({ ...prev, [id]: !prev[id] }))}
                        aria-label={reveal[id] ? `Hide ${meta.name} key` : `Show ${meta.name} key`}
                      >
                        {reveal[id] ? "Hide" : "Show"}
                      </button>
                    </div>
                    <div className="ob-key-foot">
                      <span
                        className={cx(
                          "ob-key-msg",
                          test.state === "ok" && "is-ok",
                          test.state === "err" && "is-err",
                        )}
                        title={test.message}
                      >
                        {test.state === "testing"
                          ? "Testing the key…"
                          : test.message ||
                            (value.trim() ? "Stored on this Mac." : `Get a key at ${meta.docs.split(" ")[0]}`)}
                      </span>
                      <div className="ob-key-foot-actions">
                        {!value.trim() && (
                          <button
                            type="button"
                            className="ob-inline-link"
                            onClick={() => void openExternal(docsUrl)}
                          >
                            Open
                          </button>
                        )}
                        <button
                          type="button"
                          className="ob-key-test"
                          disabled={!value.trim() || test.state === "testing"}
                          onClick={() => void runKeyTest(id)}
                        >
                          {test.state === "testing"
                            ? "Testing"
                            : test.state === "ok"
                              ? "Test again"
                              : "Test"}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="ob-info-strip">
              <span className="ob-info-icon" aria-hidden="true">
                <Icon name="shield" size={15} />
              </span>
              <p>
                <strong>Lantas Live uses these keys too.</strong> There is no second setup window and
                no key prompt from the helper. Running local models? Ollama, LM Studio and OpenCode
                can be connected later in Settings → Providers.
              </p>
            </div>

            <div className="ob-actions">
              <button type="button" className="ob-ghost" onClick={goBack}>
                <Icon name="chevronRight" size={13} className="ob-flip" /> Back
              </button>
              <div className="ob-actions-right">
                <span className="ob-actions-hint">Add keys now, or skip and add them later.</span>
                <button type="button" className="ob-primary" onClick={goNext}>
                  Next <Icon name="chevronRight" size={14} />
                </button>
              </div>
            </div>
          </section>
        )}

        {step === "composio" && (
          <section className="ob-step-wrap">
            <div className="ob-step-head">
              <p className="ob-kicker">
                <span className="ob-kicker-dot" /> Step 4 of 5 · Apps
              </p>
              <h1>Let Lantas reach your apps.</h1>
              <p className="ob-lede">
                Composio connects Gmail, Calendar, Slack and more with one key. It is optional — you
                can add it now or connect apps later from Marketplace.
              </p>
            </div>

            <div className="ob-composio-grid">
              <div className={cx("ob-card ob-composio-card", composioDraft.trim() && "is-ready")}>
                <div className="ob-key-head">
                  <div className="ob-key-id">
                    <span className="ob-key-mark is-plug" aria-hidden="true">
                      <Icon name="plug" size={16} />
                    </span>
                    <div>
                      <span className="ob-key-name">Composio</span>
                      <span className="ob-key-desc">One key for connected apps</span>
                    </div>
                  </div>
                  {composioDraft.trim() && (
                    <span className="ob-badge is-ok">
                      <Icon name="check" size={10} /> Saved
                    </span>
                  )}
                </div>

                <div className="ob-key-inputwrap">
                  <span className="ob-key-glyph" aria-hidden="true">
                    <Icon name="key" size={13} />
                  </span>
                  <input
                    type={composioReveal ? "text" : "password"}
                    className="ob-key-input"
                    value={composioDraft}
                    placeholder="Composio API key"
                    aria-label="Composio API key"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => onComposioChange(event.target.value)}
                  />
                  <button
                    type="button"
                    className="ob-key-reveal"
                    onClick={() => setComposioReveal((value) => !value)}
                    aria-label={composioReveal ? "Hide Composio key" : "Show Composio key"}
                  >
                    {composioReveal ? "Hide" : "Show"}
                  </button>
                </div>

                <div className="ob-key-foot">
                  <span className={cx("ob-key-msg", composioDraft.trim() && "is-ok")}>
                    {composioDraft.trim()
                      ? "Saved on this Mac."
                      : "Paste a key here — it is saved as you type."}
                  </span>
                  <div className="ob-key-foot-actions">
                    <button
                      type="button"
                      className="ob-inline-link"
                      onClick={() => void openExternal("https://app.composio.dev")}
                    >
                      Get a key
                    </button>
                  </div>
                </div>
              </div>

              <aside className="ob-card ob-composio-side">
                <span className="ob-side-title">What it unlocks</span>
                <ul className="ob-app-list">
                  <li>
                    <span className="ob-app-glyph">M</span>
                    <span>
                      <strong>Gmail & Calendar</strong>
                      Read, search, draft and check your day.
                    </span>
                  </li>
                  <li>
                    <span className="ob-app-glyph">S</span>
                    <span>
                      <strong>Slack & Discord</strong>
                      Catch up on channels and send messages.
                    </span>
                  </li>
                  <li>
                    <span className="ob-app-glyph">G</span>
                    <span>
                      <strong>GitHub, Notion & Linear</strong>
                      Track issues, pages and pull requests.
                    </span>
                  </li>
                </ul>
                <p className="ob-side-foot">
                  Apps are linked one at a time in Marketplace. Your key stays on this Mac and is
                  only sent to Composio.
                </p>
              </aside>
            </div>

            <div className="ob-actions">
              <button type="button" className="ob-ghost" onClick={goBack}>
                <Icon name="chevronRight" size={13} className="ob-flip" /> Back
              </button>
              <div className="ob-actions-right">
                <span className="ob-actions-hint">Optional. You can skip this for now.</span>
                <button type="button" className="ob-primary" onClick={goNext}>
                  Next <Icon name="chevronRight" size={14} />
                </button>
              </div>
            </div>
          </section>
        )}

        {step === "tour" && (
          <section className="ob-step-wrap ob-tour">
            <div className="ob-tour-grid" key={tourIndex}>
              <div className="ob-tour-visual">
                <TourMock slide={tourIndex} />
              </div>
              <div className="ob-tour-copy">
                <p className="ob-kicker">
                  <span className="ob-kicker-dot" /> {TOUR[tourIndex].kicker}
                </p>
                <h1>{TOUR[tourIndex].title}</h1>
                <p className="ob-lede">{TOUR[tourIndex].body}</p>
                <ul className="ob-tour-points">
                  {TOUR[tourIndex].points.map((point) => (
                    <li key={point}>
                      <span className="ob-tour-check" aria-hidden="true">
                        <Icon name="check" size={11} />
                      </span>
                      {point}
                    </li>
                  ))}
                </ul>
                <div className="ob-tour-dots" aria-label={`Tour slide ${tourIndex + 1} of ${TOUR.length}`}>
                  {TOUR.map((item, index) => (
                    <button
                      key={item.kicker}
                      type="button"
                      className={cx("ob-tour-dot", index === tourIndex && "is-on")}
                      onClick={() => setTourIndex(index)}
                      aria-label={`Show tour slide ${index + 1}`}
                      aria-current={index === tourIndex ? "true" : undefined}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="ob-actions ob-tour-actions">
              <button type="button" className="ob-ghost" onClick={goBack}>
                <Icon name="chevronRight" size={13} className="ob-flip" /> Back
              </button>
              <div className="ob-actions-right">
                {tourIndex < TOUR.length - 1 ? (
                  <button type="button" className="ob-primary" onClick={goNext}>
                    Next <Icon name="chevronRight" size={14} />
                  </button>
                ) : (
                  <button type="button" className="ob-primary ob-primary-lg" onClick={finish}>
                    Start using Lantas
                    <Icon name="sparkle" size={15} />
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="ob-foot">
        <span>Setup stays on this Mac. Change anything later in Settings.</span>
        <span className="ob-foot-keys">
          <kbd>⌘,</kbd> Settings
        </span>
      </footer>
    </div>
  );
}
