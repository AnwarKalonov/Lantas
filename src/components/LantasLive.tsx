/**
 * Lantas Live: the voice and screen agent (Freefall's computer control).
 *
 * The orb, listening states, wake-word loop, endpointing with SpeechBoundary
 * and speechDelay, review card and step trace are adapted from OpenSkydive's
 * Live panel (MIT, Copyright (c) 2026 Nafis Faysal); Freefall's dry-run and
 * stop controls, Opensky's quick plan and the routines view from Fazm are
 * folded in. See THIRD_PARTY_NOTICES.md.
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { cx } from "../lib/util";
import { parseSpokenCommands } from "../lib/live/commands";
import {
  SpeechBoundary,
  WAKE_WORD,
  classifySpeech,
  speechDelay,
} from "../lib/live/speech";
import type { LiveMode } from "../lib/live/safety";
import {
  clearLiveActivity,
  clearLiveMarks,
  getLiveState,
  liveBusy,
  liveModelLabel,
  resolveLiveApproval,
  setLiveDryRun,
  setLiveListening,
  setLiveMode,
  setLivePartial,
  setLiveSpeak,
  setLiveWake,
  startLive,
  stopLive,
  stopSpeaking,
  subscribeLive,
  type LiveEntry,
  type LiveState,
} from "../lib/live/session";
import { getRoutinesState, subscribeRoutines } from "../lib/live/routines";
import {
  LiveVoice,
  browserVoiceAvailable,
  liveLocale,
  nativeVoiceAvailable,
  type VoiceEvent,
} from "../lib/live/voice";
import { Icon } from "./Icons";
import { LiveActivity } from "./LiveActivity";
import { LiveRoutines } from "./LiveRoutines";

type LiveView = "agent" | "routines" | "activity";

const MODE_NAME: Record<LiveMode, string> = {
  guide: "Guide",
  review: "Review",
  assist: "Assist",
};

const MODES: { id: LiveMode; label: string; hint: string }[] = [
  { id: "guide", label: "Guide", hint: "Guide marks only. It never clicks or types." },
  { id: "review", label: "Review", hint: "Review asks before every input step." },
  { id: "assist", label: "Assist", hint: "Assist runs safe steps at once and asks for the rest." },
];

const MODE_HINT: Record<LiveMode, string> = {
  guide: "Guide: marks only, never clicks or types.",
  review: "Review: asks before every input step.",
  assist: "Assist: safe steps run, the rest asks.",
};

const EXAMPLES = [
  "Circle the address bar",
  "Explain what’s on my screen",
  "Scroll down",
  "Next tab",
  "Open Safari",
  "Open TextEdit then press command+n",
];

const WAVE_BARS = [0.45, 0.8, 1, 0.65, 0.9, 0.55, 0.35];

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "0 ms";
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function latestStep(entries: LiveEntry[]): LiveEntry | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index].kind !== "heard") return entries[index];
  }
  return null;
}

function statusLine(state: LiveState): string {
  if (state.phase === "listening") return "Listening";
  if (state.phase === "approval") return "Waiting for your answer";
  if (state.phase === "working") return "Working on the screen";
  if (state.phase === "thinking") {
    return state.steps.length ? "Checking the screen" : "Planning the first step";
  }
  if (state.error) return "Could not finish";
  if (state.reply) return `Done${state.totalMs ? ` · ${formatMs(state.totalMs)}` : ""}`;
  return state.dryRun ? "Dry run" : MODE_NAME[state.mode];
}

export function LantasLive() {
  const state = useSyncExternalStore(subscribeLive, getLiveState);
  const routineStore = useSyncExternalStore(subscribeRoutines, getRoutinesState);
  const [view, setView] = useState<LiveView>("agent");
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [level, setLevel] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const canVoice = useMemo(() => nativeVoiceAvailable() || browserVoiceAvailable(), []);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const wakeRef = useRef(state.wake);
  wakeRef.current = state.wake;

  const voiceRef = useRef<LiveVoice | null>(null);
  const voiceTokenRef = useRef(0);
  const boundaryRef = useRef<SpeechBoundary | null>(null);
  const listeningRef = useRef(false);
  const requireWakeRef = useRef(false);
  const latestRef = useRef("");
  const lastPartialAtRef = useRef(0);
  const startedAtRef = useRef(0);
  const fallbackRef = useRef<number | null>(null);
  const restartRef = useRef<number | null>(null);
  const finalizedRef = useRef(true);
  const hasHistoryRef = useRef(false);
  const mountedRef = useRef(true);

  function clearFallback(): void {
    if (fallbackRef.current !== null) {
      window.clearTimeout(fallbackRef.current);
      fallbackRef.current = null;
    }
  }

  function clearRestart(): void {
    if (restartRef.current !== null) {
      window.clearTimeout(restartRef.current);
      restartRef.current = null;
    }
  }

  function resetVoice(): void {
    clearFallback();
    listeningRef.current = false;
    boundaryRef.current = null;
    voiceRef.current = null;
    finalizedRef.current = true;
    setLevel(0);
    setLiveListening(false);
  }

  function cancelListening(message?: string): void {
    clearFallback();
    if (listeningRef.current) {
      const voice = voiceRef.current;
      voiceTokenRef.current += 1;
      resetVoice();
      if (voice) voice.cancel();
    }
    if (message) setNotice(message);
  }

  function submit(clean: string): void {
    const requireWake = requireWakeRef.current;
    const decision = classifySpeech(clean, {
      holding: !requireWake,
      requireWake,
      hasHistory: hasHistoryRef.current,
      wakeWord: WAKE_WORD,
      locale: liveLocale(),
    });
    if (decision.kind === "ignore") {
      if (wakeRef.current) scheduleRestart(180);
      return;
    }
    if (decision.kind === "stop") {
      if (stateRef.current.active) {
        stopLive();
      } else {
        setLiveWake(false);
        wakeRef.current = false;
        clearRestart();
        setNotice("Stopped listening.");
      }
      return;
    }
    hasHistoryRef.current = true;
    void startLive(decision.text, { spoken: true });
  }

  function finalize(text: string): void {
    if (finalizedRef.current) return;
    finalizedRef.current = true;
    voiceTokenRef.current += 1;
    resetVoice();
    const clean = text.trim();
    if (!clean) {
      setNotice("No speech was detected. Try again.");
      return;
    }
    submit(clean);
  }

  function handleVoiceEvent(token: number, event: VoiceEvent): void {
    if (token !== voiceTokenRef.current) return;
    if (event.type === "partial") {
      const text = typeof event.text === "string" ? event.text : "";
      latestRef.current = text;
      lastPartialAtRef.current = performance.now();
      setLivePartial(text);
      return;
    }
    if (event.type === "level") {
      if (typeof event.rms === "number" && boundaryRef.current) {
        boundaryRef.current.observe(event.rms, 0.06, performance.now() / 1000);
        const next = Math.min(1, Math.max(0, event.rms * 9));
        setLevel((previous) => previous * 0.55 + next * 0.45);
      }
      return;
    }
    if (event.type === "final") {
      if (finalizedRef.current) return;
      const text = (event.text && event.text.trim()) || latestRef.current.trim();
      finalize(text);
      return;
    }
    if (event.type === "error") {
      if (finalizedRef.current) return;
      const message = event.message || "Speech recognition failed.";
      voiceTokenRef.current += 1;
      resetVoice();
      setNotice(message);
      return;
    }
    if (event.type === "canceled") {
      if (finalizedRef.current) return;
      voiceTokenRef.current += 1;
      resetVoice();
    }
  }

  function startListening(requireWakeTurn: boolean): void {
    if (!canVoice) {
      setNotice(
        nativeVoiceAvailable()
          ? "Speech is not available right now. Type your request instead."
          : "Voice input needs the Lantas desktop app on macOS. Type your request instead.",
      );
      return;
    }
    const current = stateRef.current;
    if (current.active || listeningRef.current) return;
    clearRestart();
    setNotice("");
    void stopSpeaking();
    latestRef.current = "";
    lastPartialAtRef.current = performance.now();
    startedAtRef.current = performance.now();
    boundaryRef.current = new SpeechBoundary();
    requireWakeRef.current = requireWakeTurn;
    finalizedRef.current = false;
    voiceTokenRef.current += 1;
    const token = voiceTokenRef.current;
    const voice = new LiveVoice((event) => handleVoiceEvent(token, event));
    voiceRef.current = voice;
    listeningRef.current = true;
    setLevel(0);
    setLiveListening(true, "");
    void voice.start().catch(() => {
      if (token !== voiceTokenRef.current) return;
      voiceTokenRef.current += 1;
      resetVoice();
      setNotice("Voice input could not start.");
    });
  }

  function scheduleRestart(delay: number): void {
    clearRestart();
    restartRef.current = window.setTimeout(() => {
      restartRef.current = null;
      if (!mountedRef.current || !wakeRef.current) return;
      const current = stateRef.current;
      if (current.active || listeningRef.current) return;
      if (current.phase === "approval") return;
      startListening(true);
    }, delay);
  }

  function finishListeningByVoice(): void {
    if (!listeningRef.current) return;
    const voice = voiceRef.current;
    if (!voice) {
      finalize(latestRef.current.trim());
      return;
    }
    setNotice("");
    voice.stop();
    clearFallback();
    fallbackRef.current = window.setTimeout(() => {
      fallbackRef.current = null;
      if (finalizedRef.current || !listeningRef.current) return;
      finalize(latestRef.current.trim());
    }, 900);
  }

  function toggleMic(): void {
    if (listeningRef.current) {
      finishListeningByVoice();
      return;
    }
    if (stateRef.current.active) return;
    startListening(false);
  }

  function toggleWake(): void {
    const next = !stateRef.current.wake;
    wakeRef.current = next;
    setLiveWake(next);
    if (next) {
      setNotice("");
      const current = stateRef.current;
      if (!current.active && !listeningRef.current && current.phase !== "approval") {
        startListening(true);
      }
    } else {
      clearRestart();
      if (
        listeningRef.current &&
        requireWakeRef.current &&
        !latestRef.current.trim() &&
        !stateRef.current.active
      ) {
        cancelListening();
      }
    }
  }

  function submitTyped(event: FormEvent): void {
    event.preventDefault();
    const text = draft.trim();
    if (!text || stateRef.current.active) return;
    setDraft("");
    setNotice("");
    if (listeningRef.current) cancelListening();
    hasHistoryRef.current = true;
    void startLive(text, { spoken: false });
  }

  function pickExample(example: string): void {
    setDraft(example);
    setNotice("");
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  // One timer drives both the elapsed clock and the silence endpointing.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (stateRef.current.active) setNow(Date.now());
      if (!listeningRef.current) return;
      const boundary = boundaryRef.current;
      if (!boundary) return;
      const text = latestRef.current.trim();
      const steps = text ? parseSpokenCommands(text) : null;
      const parsed = steps
        ? { count: steps.length, hasText: steps.some((step) => step.action === "type" || step.action === "note") }
        : null;
      const delay = speechDelay(text, parsed);
      const stableFor = (performance.now() - lastPartialAtRef.current) / 1000;
      const tooLong = text.length > 0 && performance.now() - startedAtRef.current > 22000;
      if (boundary.ready(delay, stableFor, false) || tooLong) finishListeningByVoice();
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Always-listen: start again whenever Live is idle (opening the pane, after
  // a reply, after Stop) until the user turns Always off.
  useEffect(() => {
    if (!state.wake) {
      clearRestart();
      return;
    }
    if (state.active || state.phase === "listening" || state.phase === "approval" || listeningRef.current) {
      return;
    }
    scheduleRestart(state.reply ? 600 : 240);
    return () => clearRestart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.wake, state.active, state.phase, state.reply]);

  useEffect(() => {
    if (state.active || state.phase === "listening") setNotice("");
  }, [state.active, state.phase]);

  // A run started outside the form (a scheduled routine, for example) takes
  // the screen back from an open mic.
  useEffect(() => {
    if (state.active && listeningRef.current) cancelListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.active]);

  // A review card always comes to the front, even from Routines or Activity.
  useEffect(() => {
    if (state.approval) setView("agent");
  }, [state.approval]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearRestart();
      clearFallback();
      if (listeningRef.current) {
        voiceTokenRef.current += 1;
        const voice = voiceRef.current;
        listeningRef.current = false;
        voiceRef.current = null;
        boundaryRef.current = null;
        finalizedRef.current = true;
        if (voice) voice.cancel();
        setLiveListening(false);
      }
      void stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const listening = state.phase === "listening";
  const approval = state.approval;
  const model = liveModelLabel();
  const latest = latestStep(state.entries);
  const lastStep = state.steps[state.steps.length - 1];
  const elapsed =
    state.active && state.startedAt ? Math.max(0, Math.floor((now - state.startedAt) / 1000)) : null;
  const status = statusLine(state);
  const footLeft = lastStep
    ? `Seen ${formatMs(lastStep.observe)} · Planned ${formatMs(lastStep.plan)} · Acted ${formatMs(lastStep.act)}`
    : state.dryRun
      ? "Dry run: steps are planned, not run."
      : MODE_HINT[state.mode];
  const footRight = state.steps.length
    ? `${state.steps.length} step${state.steps.length === 1 ? "" : "s"}${
        !state.active && state.totalMs ? ` · ${formatMs(state.totalMs)}` : ""
      }`
    : "Tap the mic or type";

  return (
    <div className="nn-live">
      <div className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="mic" size={12} />
          <span>Live</span>
          {view === "agent" && model ? <span className="nn-live-model">{model}</span> : null}
        </span>
        <div className="nn-pane-actions">
          {view === "agent" ? (
            <>
              <div className="nn-live-modes" role="group" aria-label="Live mode">
                {MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    className={cx("nn-live-mode", state.mode === mode.id && "is-active")}
                    aria-pressed={state.mode === mode.id}
                    title={mode.hint}
                    onClick={() => setLiveMode(mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={cx("nn-live-toggle", state.dryRun && "is-on")}
                aria-pressed={state.dryRun}
                title="Dry run records the steps without clicking or typing"
                onClick={() => setLiveDryRun(!state.dryRun)}
              >
                Dry run
              </button>
              <button
                type="button"
                className={cx("nn-live-icon", state.speak && "is-on")}
                aria-pressed={state.speak}
                aria-label={state.speak ? "Spoken replies are on" : "Spoken replies are off"}
                title={state.speak ? "Spoken replies are on" : "Spoken replies are off"}
                onClick={() => setLiveSpeak(!state.speak)}
              >
                <Icon name={state.speak ? "volume" : "volumeOff"} size={12} />
              </button>
            </>
          ) : view === "activity" ? (
            <button
              type="button"
              className="nn-text-btn"
              onClick={clearLiveActivity}
              disabled={!state.entries.length}
              title="Clear the activity list"
            >
              Clear
            </button>
          ) : (
            <span className="nn-pane-badge">
              {routineStore.routines.filter((routine) => routine.enabled).length} active
            </span>
          )}
        </div>
      </div>

      <div className="nn-live-nav" role="tablist" aria-label="Live views">
        {(
          [
            { id: "agent" as LiveView, label: "Agent", count: 0 },
            { id: "routines" as LiveView, label: "Routines", count: routineStore.routines.length },
            { id: "activity" as LiveView, label: "Activity", count: state.entries.length },
          ]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            className={cx("nn-live-navbtn", view === item.id && "is-active")}
            onClick={() => setView(item.id)}
          >
            {item.label}
            {item.count > 0 ? <span className="nn-live-navcount">{item.count}</span> : null}
          </button>
        ))}
      </div>

      {view === "routines" && <LiveRoutines />}
      {view === "activity" && <LiveActivity state={state} />}

      {view === "agent" &&
        (approval ? (
          <div className="nn-live-approval" role="dialog" aria-label="Approve this step">
            <div className="nn-live-approval-head">
              <span className="nn-live-kicker">Review · {MODE_NAME[state.mode]}</span>
              <strong>{approval.summary}</strong>
              {approval.detail ? <code>{approval.detail}</code> : null}
              {approval.reason ? <p>{approval.reason}</p> : null}
            </div>
            <div className="nn-live-approval-actions">
              <button
                type="button"
                className="nn-btn"
                onClick={() => resolveLiveApproval(approval.id, false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="nn-btn is-primary"
                onClick={() => resolveLiveApproval(approval.id, true)}
              >
                Allow once
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className={cx("nn-live-stage", listening && "is-listening")}>
              <button
                type="button"
                className={cx(
                  "nn-live-orb",
                  listening && "is-listening",
                  state.active && "is-busy",
                )}
                onClick={toggleMic}
                disabled={!canVoice && !listening}
                aria-label={listening ? "Send what you said" : "Talk to Lantas Live"}
                title={
                  listening
                    ? "Send what you said"
                    : canVoice
                      ? "Tap to talk"
                      : "Voice input needs the macOS app"
                }
              >
                {listening ? (
                  <span className="nn-live-wave" aria-hidden="true">
                    {WAVE_BARS.map((weight, index) => (
                      <i
                        key={index}
                        style={{ height: `${Math.round(4 + level * 22 * weight)}px` }}
                      />
                    ))}
                  </span>
                ) : state.active ? (
                  <span className="nn-live-spin" aria-hidden="true" />
                ) : (
                  <Icon name="mic" size={19} />
                )}
              </button>

              <div className="nn-live-read" aria-live="polite">
                <div className="nn-live-status">
                  <span>{status}</span>
                  {elapsed !== null ? <span className="nn-live-elapsed">{elapsed}s</span> : null}
                </div>
                {listening ? (
                  <>
                    <div className="nn-live-partial">
                      {state.partial || "Speak your request."}
                    </div>
                    <div className="nn-live-latest">
                      {requireWakeRef.current
                        ? `Say “${WAKE_WORD}” then your request.`
                        : "Tap the mic again to send."}
                    </div>
                  </>
                ) : state.active ? (
                  <>
                    <div className="nn-live-goal">{state.goal}</div>
                    <div className="nn-live-latest">
                      {latest ? latest.text : "Reading the screen…"}
                    </div>
                  </>
                ) : (
                  <>
                    <div className={cx("nn-live-reply", state.error && "is-error")}>
                      {state.reply || "Ask Lantas to do something on your screen."}
                    </div>
                    {notice ? (
                      <div className="nn-live-notice" role="status">
                        {notice}
                      </div>
                    ) : null}
                  </>
                )}
              </div>

              <div className="nn-live-side">
                {state.active ? (
                  <button
                    type="button"
                    className="nn-btn nn-live-stop"
                    onClick={() => stopLive()}
                    title="Stop the run"
                  >
                    <Icon name="stop" size={10} />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className={cx("nn-live-cont", state.wake && "is-on")}
                    aria-pressed={state.wake}
                    title="Always listen. Say “Lantas” before each request."
                    onClick={toggleWake}
                  >
                    <span className="nn-live-dot" aria-hidden="true" />
                    Always
                  </button>
                )}
              </div>
            </div>

            {!state.active && !listening && (
              <div className="nn-live-chips" aria-label="Example requests">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    className="nn-live-chip"
                    title="Put this example in the box"
                    onClick={() => pickExample(example)}
                  >
                    {example}
                  </button>
                ))}
              </div>
            )}

            {state.tasks.length > 0 && (
              <div className="nn-live-tasks" aria-label="Tasks">
                {state.tasks.map((task) => (
                  <span
                    key={task.id}
                    className={cx(
                      "nn-live-task",
                      task.done && "is-done",
                      task.active && "is-active",
                    )}
                    title={task.text}
                  >
                    <span className="nn-live-task-dot" aria-hidden="true">
                      {task.done ? <Icon name="check" size={8} /> : null}
                    </span>
                    {task.id}. {task.text}
                  </span>
                ))}
              </div>
            )}

            <form className="nn-live-form" onSubmit={submitTyped}>
              <input
                ref={inputRef}
                className="nn-live-input"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  state.active
                    ? "Lantas is working. Press Stop to interrupt."
                    : "Ask Lantas Live, or type “click Save”…"
                }
                disabled={state.active}
                spellCheck={false}
                autoComplete="off"
                aria-label="Request for Lantas Live"
              />
              <button
                type="submit"
                className="nn-btn is-primary"
                disabled={state.active || !draft.trim()}
              >
                Run
              </button>
            </form>

            <div className="nn-live-foot">
              <span className={cx("nn-live-trace", state.held.length > 0 && "is-held")} title={footLeft}>
                {state.held.length > 0 ? `Holding ${state.held.join(" + ")}` : footLeft}
              </span>
              <span className="nn-live-count">
                {state.wake && !state.active && !listening ? "Always on · " : ""}
                {footRight}
                <button
                  type="button"
                  className="nn-live-footbtn"
                  onClick={() => void clearLiveMarks()}
                  title="Clear marks on the screen"
                >
                  Clear marks
                </button>
              </span>
            </div>
          </>
        ))}
    </div>
  );
}

/**
 * Lantas Live as its own window (the menu bar item and the main app open it).
 * It is the same agent that used to sit in the notch's Live tab; the notch is
 * now the real Lantas Notch app, so the agent gets its own window instead.
 */
export function LantasLiveWindow() {
  const lastEscRef = useRef(0);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Freefall kill switch: Esc twice within one second stops a running run
      // at once and releases every held key and mouse button.
      if (!liveBusy()) return;
      event.preventDefault();
      const at = Date.now();
      if (at - lastEscRef.current < 1000) {
        lastEscRef.current = 0;
        stopLive("Stopped. You're in control.");
      } else {
        lastEscRef.current = at;
      }
    };
    const onLeave = () => {
      if (liveBusy()) stopLive("Stopped. You're in control.");
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, []);
  return (
    <div className="nn-root live-window" data-appearance="dark">
      <div className="live-window-card">
        <LantasLive />
      </div>
    </div>
  );
}
