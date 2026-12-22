import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store";
import {
  appBridgeTools,
  buildCapsule,
  capsuleFromDeepLink,
  capsuleFromLocation,
  chooseHybridRoute,
  cleanRoomEnabled,
  confirmFileMove,
  deepLinkForCapsule,
  downloadCapsule,
  dryRunEnabled,
  loadHybrid,
  loadTimeline,
  loadTimelineShot,
  onWakeChange,
  parseCapsule,
  pickScreenLasso,
  pickScreenRegion,
  pressAppControl,
  recordTimeTravel,
  rewindTo,
  rewindToStep,
  runAppleScript,
  runShortcut,
  saveHybrid,
  scrubPii,
  setCleanRoom,
  setDryRun,
  setGhostTakeover,
  startSystemRecorder,
  startWakeRegion,
  startWorkflowRecorder,
  stopSystemRecorder,
  stopWakeRegion,
  webLinkForCapsule,
  workflowToSkill,
  type AppBridgeState,
  type ContextCapsule,
  type HybridState,
  type PickedRegion,
  type PiiResult,
  type RecordedStep,
  type TimelineItem,
} from "../lib/safety";
import { openComputer, syncLiveConfig } from "../lib/liveSync";
import { drawLassoOnScreen, playActivationFx } from "../lib/live/overlay";
import { openWorkbenchContext } from "../lib/workbenchBus";
import { Icon } from "./Icons";
import "../styles-safety.css";

function ago(ms: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

const STEP_KINDS: RecordedStep["kind"][] = ["click", "right-click", "drag", "type", "key", "secret", "action"];

export function SafetyView() {
  const {
    state,
    notify,
    addSkill,
    setView,
    setMode,
    setBrowserUrl,
    createSession,
    setSettings,
  } = useStore();

  /* 1. Time travel */
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [shots, setShots] = useState<Record<string, string>>({});
  const [openDetail, setOpenDetail] = useState<string | null>(null);
  const refreshTimeline = async () => {
    const items = await loadTimeline();
    setTimeline(items);
    // Load thumbnails for the newest steps that have one.
    const wanted = items.filter((item) => item.screenshot).slice(0, 8);
    for (const item of wanted) {
      if (!item.screenshot || shots[item.screenshot]) continue;
      const data = await loadTimelineShot(item.screenshot);
      if (data) {
        setShots((prev) => ({ ...prev, [item.screenshot as string]: data }));
      }
    }
  };
  useEffect(() => {
    void refreshTimeline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const snapshotNow = async () => {
    if (!state.workspaceRoot) {
      notify("Open a project folder first so Lantas knows which files to save.", "error");
      return;
    }
    const paths = state.workspace
      .filter((file) => typeof file.text === "string")
      .slice(0, 24)
      .map((file) => `${state.workspaceRoot}/${file.path}`);
    if (!paths.length) {
      notify("This folder has no text files to snapshot yet.", "error");
      return;
    }
    setTimelineBusy(true);
    const made = await recordTimeTravel(paths, "Manual snapshot");
    setTimelineBusy(false);
    if (!made) notify("Snapshots need the desktop app.", "error");
    else {
      notify(`Saved a snapshot of ${paths.length} file${paths.length === 1 ? "" : "s"}.`);
      await refreshTimeline();
    }
  };
  const rewindOne = async (item: TimelineItem) => {
    setTimelineBusy(true);
    const message = await rewindTo(item.id);
    setTimelineBusy(false);
    notify(message, message.startsWith("Rewound") ? "default" : "error");
    await refreshTimeline();
  };
  const rewindStep = async (step: number) => {
    setTimelineBusy(true);
    const message = await rewindToStep(step);
    setTimelineBusy(false);
    notify(message, message.startsWith("Rewound") ? "default" : "error");
    await refreshTimeline();
  };

  /* 2. Dry-run ghost overlay */
  const [dryRun, setDryRunState] = useState(dryRunEnabled);
  const [ghostTarget, setGhostTarget] = useState<PickedRegion | null>(null);
  const [moveFrom, setMoveFrom] = useState("");
  const [moveTo, setMoveTo] = useState("");
  const pickGhost = async () => {
    const initial = ghostTarget
      ? { ...ghostTarget, label: "Click target" }
      : null;
    const picked = await pickScreenRegion(initial, "Dry run target: drag the box over the button, then Confirm.");
    if (!picked) {
      notify("Dry run cancelled.");
      return;
    }
    setGhostTarget(picked);
    notify(`Ghost target set to x ${Math.round(picked.x)}, y ${Math.round(picked.y)} (${Math.round(picked.width)}×${Math.round(picked.height)}).`);
  };
  const previewMove = async () => {
    if (!moveFrom.trim() || !moveTo.trim()) {
      notify("Enter a source and a destination path first.", "error");
      return;
    }
    // A move changes only the path; the preview card shows the -/+ paths.
    const ok = await confirmFileMove({
      kind: "move",
      from: moveFrom.trim(),
      to: moveTo.trim(),
      removed: [],
      added: [],
    });
    notify(ok ? "Move preview approved. Approve the move tool call to apply it." : "Move preview cancelled.");
  };

  /* 3. Clean-room PII scrub */
  const [cleanRoom, setCleanRoomState] = useState(cleanRoomEnabled);
  const [piiInput, setPiiInput] = useState(
    "Contact Anwar Kalonov at anwar@example.com, key sk-live-1234567890abcdef, server 192.168.1.20, name: Anwar Kalonov",
  );
  const [piiResult, setPiiResult] = useState<PiiResult | null>(null);
  const testScrub = async () => setPiiResult(await scrubPii(piiInput));

  /* 4. Show Me Once recorder */
  const [recording, setRecording] = useState(false);
  const [recorderMode, setRecorderMode] = useState<"system" | "page" | null>(null);
  const [steps, setSteps] = useState<RecordedStep[]>([]);
  const [skillName, setSkillName] = useState("My workflow");
  const [savedWorkflow, setSavedWorkflow] = useState<{ name: string; instructions: string } | null>(null);
  const stopPageRecorder = useRef<(() => void) | null>(null);
  const recordingRef = useRef(false);
  const recorderModeRef = useRef<"system" | "page" | null>(null);
  recordingRef.current = recording;
  recorderModeRef.current = recorderMode;
  useEffect(
    () => () => {
      stopPageRecorder.current?.();
      // Stop the native tap when the user leaves the Safety page.
      if (recordingRef.current && recorderModeRef.current === "system") void stopSystemRecorder();
    },
    [],
  );
  const startRecorder = async () => {
    setSteps([]);
    setSavedWorkflow(null);
    const system = await startSystemRecorder();
    if (system.ok) {
      setRecorderMode("system");
    } else {
      notify(system.error ?? "Using the in-page recorder.");
      stopPageRecorder.current = startWorkflowRecorder((step) => setSteps((prev) => [...prev, step]));
      setRecorderMode("page");
    }
    setRecording(true);
  };
  const stopRecorder = async () => {
    if (!recording) return;
    setRecording(false);
    if (recorderMode === "system") {
      const captured = await stopSystemRecorder();
      // Drop the click on the Stop recording button itself.
      const cleaned = captured.filter(
        (step, index) => !(index === captured.length - 1 && /Stop recording/i.test(step.target)),
      );
      setSteps((prev) => [...prev, ...cleaned]);
    } else {
      stopPageRecorder.current?.();
      stopPageRecorder.current = null;
    }
    setRecorderMode(null);
  };
  const updateStep = (index: number, patch: Partial<RecordedStep>) => {
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  };
  const removeStep = (index: number) => setSteps((prev) => prev.filter((_, i) => i !== index));
  const saveWorkflow = () => {
    if (!steps.length) {
      notify("Record a task first: click and type on the screen, then press Stop.", "error");
      return;
    }
    const skill = workflowToSkill(skillName, steps);
    addSkill({
      id: `skill-${Date.now()}`,
      name: skill.name,
      description: `Recorded workflow with ${steps.length} step${steps.length === 1 ? "" : "s"}.`,
      instructions: skill.instructions,
      enabled: true,
      source: "custom",
    });
    setSavedWorkflow({ name: skill.name, instructions: skill.instructions });
    notify(`Saved “${skill.name}” as a skill.`);
  };
  const runWorkflow = () => {
    if (!savedWorkflow) return;
    createSession();
    setView("chats");
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("lantas:composer-context", {
          detail: {
            text: `Run this recorded workflow:\n\n${savedWorkflow.instructions}`,
            source: savedWorkflow.name,
            label: "Recorded workflow",
          },
        }),
      );
    }, 120);
  };

  /* 5. App-to-MCP bridge */
  const [bridge, setBridge] = useState<AppBridgeState | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [script, setScript] = useState('tell application "Finder" to get name of front window');
  const [bridgeOutput, setBridgeOutput] = useState("");
  const refreshBridge = async () => {
    setBridgeBusy(true);
    setBridge(await appBridgeTools());
    setBridgeBusy(false);
  };
  useEffect(() => {
    void refreshBridge();
  }, []);
  const runScript = async () => {
    setBridgeBusy(true);
    setBridgeOutput(await runAppleScript(script));
    setBridgeBusy(false);
  };
  const pressControl = async (title: string) => {
    setBridgeBusy(true);
    const output = await pressAppControl(title);
    setBridgeOutput(output);
    setBridgeBusy(false);
    await refreshBridge();
  };

  /* Draw around: circle a target on screen instead of hovering. */
  const [lassoBusy, setLassoBusy] = useState(false);
  const [lassoStatus, setLassoStatus] = useState("");
  const drawLoop = async () => {
    setLassoBusy(true);
    setLassoStatus("Draw a loop around the target, then let go.");
    try {
      const picked = await pickScreenLasso("Draw a loop around what you mean, then release.");
      if (!picked) {
        setLassoStatus("Loop cancelled. Nothing was selected.");
        return;
      }
      void playActivationFx({ kind: "draw" });
      void drawLassoOnScreen(picked.points);
      const [fx, fy, fw, fh] = picked.fractions;
      setLassoStatus(`Circled area: left ${(fx * 100).toFixed(1)}%, top ${(fy * 100).toFixed(1)}%, size ${(fw * 100).toFixed(1)}% × ${(fh * 100).toFixed(1)}% of the display.`);
    } finally {
      setLassoBusy(false);
    }
  };

  /* 6. Wake-on-change */
  const [region, setRegion] = useState({ x: 40, y: 40, width: 200, height: 60 });
  const [wakePrompt, setWakePrompt] = useState("Something changed in the watched region. Look and tell me what changed.");
  const [wakeAuto, setWakeAuto] = useState(true);
  const [wakeThreshold, setWakeThreshold] = useState(1);
  const [wakeWatching, setWakeWatching] = useState(false);
  const [wakeStatus, setWakeStatus] = useState("");
  const [wakeCount, setWakeCount] = useState(0);
  const [wakeLast, setWakeLast] = useState("");
  const unlistenWake = useRef<(() => void) | null>(null);
  const wakeWatchingRef = useRef(false);
  useEffect(
    () => () => {
      unlistenWake.current?.();
      unlistenWake.current = null;
      if (wakeWatchingRef.current) {
        wakeWatchingRef.current = false;
        void stopWakeRegion();
      }
    },
    // Stop the watcher when the page closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const drawWakeRegion = async () => {
    const picked = await pickScreenRegion(
      { ...region, label: "Wake region" },
      "Wake-on-Change: drag a box over the badge, progress bar or other area to watch.",
    );
    if (!picked) {
      notify("Region selection cancelled.");
      return;
    }
    setRegion({
      x: Math.round(picked.x),
      y: Math.round(picked.y),
      width: Math.max(4, Math.round(picked.width)),
      height: Math.max(4, Math.round(picked.height)),
    });
    notify("Wake region updated.");
  };
  const startWake = async () => {
    const result = await startWakeRegion(
      [region.x, region.y, region.width, region.height],
      800,
      Math.max(0.0001, wakeThreshold / 100),
    );
    setWakeStatus(result);
    if (!result.startsWith("Watching")) {
      notify(result, "error");
      return;
    }
    setWakeWatching(true);
    wakeWatchingRef.current = true;
    setWakeCount(0);
    setWakeLast("");
    unlistenWake.current?.();
    unlistenWake.current = await onWakeChange((change) => {
      setWakeCount((count) => count + 1);
      if (typeof change.changed === "number") {
        setWakeLast(`${Math.round(change.changed * 100)}% of pixels changed`);
      }
      if (wakeAuto) window.dispatchEvent(new CustomEvent("lantas:wake-run", { detail: { prompt: wakePrompt } }));
    });
  };
  const stopWake = async () => {
    await stopWakeRegion();
    unlistenWake.current?.();
    unlistenWake.current = null;
    setWakeWatching(false);
    wakeWatchingRef.current = false;
    setWakeStatus("Stopped.");
  };

  /* 7. Hybrid routing */
  const [hybrid, setHybrid] = useState<HybridState>(loadHybrid);
  useEffect(() => {
    const timer = window.setInterval(() => setHybrid(loadHybrid()), 1500);
    return () => window.clearInterval(timer);
  }, []);
  const updateHybrid = (patch: Partial<HybridState>) => {
    setHybrid((prev) => {
      const next = { ...prev, ...patch };
      saveHybrid(next);
      return next;
    });
  };
  const routePreview = (text: string) => {
    const fallback = { provider: state.settings.defaultProvider, model: state.settings.defaultModel };
    return chooseHybridRoute(
      state.settings as unknown as Parameters<typeof chooseHybridRoute>[0],
      text,
      fallback,
    );
  };
  const syncRouting = async () => {
    const ok = await syncLiveConfig(state.settings);
    notify(ok ? "Hybrid routing settings sent to Lantas Live." : "Lantas Live sync needs the desktop app.", ok ? "default" : "error");
  };

  /* 8. Ghost Mode sandbox */
  const [sandboxUrl, setSandboxUrl] = useState("https://example.com");
  const [sandboxSrc, setSandboxSrc] = useState("https://example.com");
  const [manualControl, setManualControl] = useState(false);
  const pauseForManual = () => {
    setManualControl(true);
    setGhostTakeover(true);
    window.dispatchEvent(new CustomEvent("lantas:stop"));
    notify("Agent paused. You have control.");
  };
  const handBackToAgent = () => {
    setManualControl(false);
    setGhostTakeover(false);
    notify("Control handed back to the agent.");
  };
  const openGhostBrowser = () => {
    setBrowserUrl(sandboxUrl);
    setView("chats");
    setMode("browser");
  };

  /* 9. Context Capsules */
  const [capsuleName, setCapsuleName] = useState("Weekly report helper");
  const [capsulePrompt, setCapsulePrompt] = useState("Open the project, read the notes folder and draft a weekly report.");
  const [capsuleUrls, setCapsuleUrls] = useState("https://example.com");
  const [capsulePerms, setCapsulePerms] = useState({ files: true, commands: false, screen: false, control: false });
  const [capsuleSkills, setCapsuleSkills] = useState<string[]>([]);
  const [imported, setImported] = useState<ContextCapsule | null>(null);
  const [importText, setImportText] = useState("");
  const currentCapsule = useMemo(
    () =>
      buildCapsule({
        name: capsuleName,
        prompt: capsulePrompt,
        skills: capsuleSkills,
        permissions: capsulePerms,
        urls: capsuleUrls.split(/\s+/).filter(Boolean),
      }),
    [capsuleName, capsulePrompt, capsulePerms, capsuleSkills, capsuleUrls],
  );
  useEffect(() => {
    const fromLink = capsuleFromLocation();
    if (fromLink) setImported(fromLink);
    try {
      const pending = sessionStorage.getItem("lantas.pending.capsule");
      if (pending) {
        sessionStorage.removeItem("lantas.pending.capsule");
        const hashPayload = pending.includes("#capsule=") ? pending.split("#capsule=")[1] ?? "" : "";
        const parsed = pending.startsWith("lantas://")
          ? capsuleFromDeepLink(pending)
          : capsuleFromDeepLink(`lantas://capsule?data=${hashPayload}`);
        if (parsed) setImported(parsed);
      }
    } catch {
      /* storage is optional */
    }
    const onHash = () => {
      const parsed = capsuleFromLocation();
      if (parsed) setImported(parsed);
    };
    window.addEventListener("hashchange", onHash);
    let off: (() => void) | null = null;
    let cancelled = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("lantas:deep-link", (event) => {
          const parsed = capsuleFromDeepLink(event.payload);
          if (parsed) setImported(parsed);
        }),
      )
      .then((unlisten) => {
        if (cancelled) unlisten();
        else off = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", onHash);
      off?.();
    };
  }, []);
  const importCapsule = (raw?: string) => {
    const parsed = parseCapsule(raw ?? importText);
    if (!parsed) {
      notify("That is not a Lantas capsule file.", "error");
      return;
    }
    setImported(parsed);
  };
  const loadCapsuleFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setImportText(text);
      importCapsule(text);
    };
    reader.readAsText(file);
  };
  const toggleImportedPermission = (key: keyof ContextCapsule["permissions"]) => {
    setImported((prev) =>
      prev ? { ...prev, permissions: { ...prev.permissions, [key]: !prev.permissions[key] } } : prev,
    );
  };
  const useCapsule = () => {
    if (!imported) return;
    setSettings({
      fileAccess: imported.permissions.files,
      terminalAccess: imported.permissions.commands,
      screenAccess: imported.permissions.screen,
      computerControl: imported.permissions.control,
    });
    let restoredSkills = 0;
    for (const name of imported.skills) {
      const existing = state.skills.find((skill) => skill.name === name || skill.id === name);
      if (existing) {
        if (!existing.enabled) addSkill({ ...existing, enabled: true });
        restoredSkills += 1;
      } else {
        addSkill({
          id: `capsule-skill-${Date.now()}-${restoredSkills}`,
          name,
          description: `Imported with the “${imported.name}” capsule.`,
          instructions: `Use the “${imported.name}” recipe steps for ${name}:\n\n${imported.prompt}`,
          enabled: true,
          source: "custom",
        });
        restoredSkills += 1;
      }
    }
    createSession();
    setView("chats");
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("lantas:composer-context", {
          detail: {
            text: [
              imported.prompt,
              imported.urls.length ? `Starter URLs:\n${imported.urls.join("\n")}` : "",
              restoredSkills ? `Use these skills: ${imported.skills.join(", ")}.` : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
            source: imported.name,
            label: "Context Capsule",
          },
        }),
      );
    }, 120);
    notify(`Loaded “${imported.name}”. Permissions were set from the preview card.`);
  };

  return (
    <section className="safety-page">
      <header className="safety-head">
        <h1>Safety &amp; Control</h1>
        <p>
          Undo mistakes, preview actions, mask private data, record workflows, bridge Mac apps, watch
          screen regions, route small jobs locally, sandbox the browser and share recipes.
        </p>
      </header>

      <div className="safety-grid">
        <article className="safety-card safety-wide">
          <h2><Icon name="clock" size={14} /> Time-Travel Undo &amp; Replay</h2>
          <p>Snapshots files before the assistant changes them and records screen actions with screenshots. Click Rewind to Step N to put everything back; no Git needed.</p>
          <div className="safety-row">
            <button type="button" className="safety-btn is-primary" onClick={() => void snapshotNow()} disabled={timelineBusy}>
              <Icon name="download" size={12} /> Snapshot workspace
            </button>
            <button type="button" className="safety-btn" onClick={() => void refreshTimeline()}>
              Refresh
            </button>
          </div>
          <ul className="safety-list safety-timeline">
            {timeline.length === 0 && <li className="safety-muted">No steps recorded yet. File edits, browser clicks and file builds appear here.</li>}
            {timeline.slice(0, 20).map((item, index) => {
              const stepNo = timeline.length - index;
              const shot = item.screenshot ? shots[item.screenshot] : "";
              const detailOpen = openDetail === item.id;
              return (
                <li key={item.id} className="safety-timeline-row">
                  <span className="safety-step-no">Step {stepNo}</span>
                  <span className="safety-step-copy">
                    <strong>{item.label}</strong>
                    <small>
                      {item.kind} · {ago(item.at)} · {item.files?.length ?? 0} file(s)
                      {item.screenshot ? " · screenshot" : ""}
                    </small>
                    {item.detail && (
                      <small className="safety-detail" onClick={() => setOpenDetail(detailOpen ? null : item.id)}>
                        {detailOpen ? item.detail.slice(0, 500) : `${item.detail.slice(0, 100)}${item.detail.length > 100 ? "…" : ""}`}
                      </small>
                    )}
                    {shot && <img className="safety-shot" src={shot} alt={`Step ${stepNo} screenshot`} />}
                  </span>
                  <span className="safety-timeline-actions">
                    {(item.files?.length ?? 0) > 0 && (
                      <button type="button" className="safety-btn" disabled={timelineBusy} onClick={() => void rewindOne(item)}>
                        Rewind this
                      </button>
                    )}
                    <button type="button" className="safety-btn is-primary" disabled={timelineBusy} onClick={() => void rewindStep(stepNo)}>
                      Rewind to Step {stepNo}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </article>

        <article className="safety-card">
          <h2><Icon name="cursor" size={14} /> Dry-Run Ghost Actions</h2>
          <p>Draws a wireframe box over the real target and lets you drag or resize it before the action runs. File moves show their exact path and text diff first.</p>
          <label className="safety-toggle">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(event) => {
                setDryRunState(event.target.checked);
                setDryRun(event.target.checked);
              }}
            />
            <span>Preview clicks and file moves before the agent runs them</span>
          </label>
          <div className="safety-row">
            <button type="button" className="safety-btn is-primary" onClick={() => void pickGhost()}>
              {ghostTarget ? "Adjust ghost target on screen" : "Draw ghost target on screen"}
            </button>
            {ghostTarget && (
              <span className="safety-muted">
                x {Math.round(ghostTarget.x)}, y {Math.round(ghostTarget.y)} · {Math.round(ghostTarget.width)}×{Math.round(ghostTarget.height)}
              </span>
            )}
          </div>
          <div className="safety-move">
            <input placeholder="Move from: ~/Desktop/a.txt" value={moveFrom} onChange={(e) => setMoveFrom(e.target.value)} />
            <span>→</span>
            <input placeholder="Move to: ~/Documents/a.txt" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} />
          </div>
          {moveFrom && moveTo && (
            <div className="safety-diff">
              <span className="safety-diff-del">− {moveFrom}</span>
              <span className="safety-diff-add">+ {moveTo}</span>
              <small>Dry run only. Nothing moves until you approve it.</small>
            </div>
          )}
          <div className="safety-row">
            <button type="button" className="safety-btn" disabled={!moveFrom || !moveTo} onClick={() => void previewMove()}>
              Preview move diff
            </button>
          </div>
        </article>

        <article className="safety-card">
          <h2><Icon name="shield" size={14} /> Clean-Room PII Masking</h2>
          <p>Masks keys, private keys, JWTs, passwords, names, emails, phone, card and IP addresses in prompts. Screenshots are pixelated before cloud upload. Real values are restored only on this Mac.</p>
          <label className="safety-toggle">
            <input
              type="checkbox"
              checked={cleanRoom}
              onChange={(event) => {
                setCleanRoomState(event.target.checked);
                setCleanRoom(event.target.checked);
              }}
            />
            <span>Mask prompts and screenshots to cloud models</span>
          </label>
          <textarea
            rows={3}
            value={piiInput}
            onChange={(event) => setPiiInput(event.target.value)}
            aria-label="Text to mask"
          />
          <div className="safety-row">
            <button type="button" className="safety-btn" onClick={() => void testScrub()}>
              Test mask
            </button>
          </div>
          {piiResult && (
            <div className="safety-result">
              <code>{piiResult.text}</code>
              <small>{piiResult.map.length} item(s) masked · restored only on this Mac</small>
            </div>
          )}
        </article>

        <article className="safety-card safety-wide" data-lantas-rec="1">
          <h2><Icon name="sparkle" size={14} /> Show Me Once Recorder</h2>
          <p>Records real clicks, drags, typing and key presses in any Mac app (plus file and browser steps the agent runs), then turns them into an editable skill. Passwords are hidden as a placeholder step.</p>
          <div className="safety-row">
            <button
              type="button"
              className={recording ? "safety-btn is-danger" : "safety-btn is-primary"}
              onClick={() => void (recording ? stopRecorder() : startRecorder())}
            >
              {recording ? "Stop recording" : "Start recording"}
            </button>
            <input value={skillName} onChange={(event) => setSkillName(event.target.value)} aria-label="Skill name" />
            <button type="button" className="safety-btn" onClick={saveWorkflow} disabled={!steps.length}>
              Save skill
            </button>
            {savedWorkflow && (
              <button type="button" className="safety-btn" onClick={runWorkflow}>
                Run in chat
              </button>
            )}
            <span className="safety-muted">
              {recording
                ? recorderMode === "system"
                  ? "Recording system clicks, drags and keys…"
                  : "Recording in-page clicks and typing…"
                : `${steps.length} step${steps.length === 1 ? "" : "s"}`}
            </span>
          </div>
          <ol className="safety-steps safety-steps-edit">
            {steps.map((step, index) => (
              <li key={index} className="safety-step-edit">
                <select
                  value={step.kind}
                  onChange={(event) => updateStep(index, { kind: event.target.value as RecordedStep["kind"] })}
                  aria-label={`Step ${index + 1} kind`}
                >
                  {STEP_KINDS.map((kind) => (
                    <option key={kind} value={kind}>{kind}</option>
                  ))}
                </select>
                <input
                  value={step.target}
                  onChange={(event) => updateStep(index, { target: event.target.value })}
                  aria-label={`Step ${index + 1} target`}
                />
                <input
                  value={step.value ?? ""}
                  onChange={(event) => updateStep(index, { value: event.target.value })}
                  placeholder="value"
                  aria-label={`Step ${index + 1} value`}
                />
                <button type="button" className="safety-btn" onClick={() => removeStep(index)} aria-label={`Remove step ${index + 1}`}>
                  Remove
                </button>
              </li>
            ))}
            {recording && steps.length === 0 && <li className="safety-muted">Recording… do the task once, then press Stop.</li>}
          </ol>
        </article>

        <article className="safety-card">
          <h2><Icon name="cpu" size={14} /> App-to-MCP Bridge</h2>
          <p>Exposes the front Mac app&apos;s accessibility controls, Shortcuts and AppleScript as zero-config tools. The agent can call the same actions with the app_bridge tool.</p>
          <div className="safety-row">
            <button type="button" className="safety-btn" onClick={() => void refreshBridge()} disabled={bridgeBusy}>
              {bridgeBusy ? "Reading…" : "Refresh front app"}
            </button>
            {bridge?.app && <span className="safety-chip">{bridge.app}{bridge.window ? ` · ${bridge.window}` : ""}</span>}
          </div>
          {bridge && !bridge.ok && <p className="safety-muted">{bridge.error}</p>}
          {bridge?.ok && (
            <>
              <ul className="safety-list safety-bridge-list">
                {(bridge.accessibility ?? []).slice(0, 10).map((control, index) => (
                  <li key={`${control.role}-${control.title}-${index}`}>
                    <span>{control.role} · {control.title}</span>
                    <button
                      type="button"
                      className="safety-btn"
                      disabled={bridgeBusy}
                      onClick={() => void pressControl(control.title)}
                    >
                      Press
                    </button>
                  </li>
                ))}
              </ul>
              <div className="safety-row safety-wrap">
                {(bridge.shortcuts ?? []).slice(0, 8).map((name) => (
                  <button key={name} type="button" className="safety-chip is-button" onClick={() => void runShortcut(name).then((out) => setBridgeOutput(out || `Ran ${name}`))}>
                    {name}
                  </button>
                ))}
              </div>
              <textarea rows={2} value={script} onChange={(event) => setScript(event.target.value)} aria-label="AppleScript" />
              <div className="safety-row">
                <button type="button" className="safety-btn" onClick={() => void runScript()} disabled={bridgeBusy}>
                  Run AppleScript
                </button>
                {bridgeOutput && <code className="safety-inline-out">{bridgeOutput.slice(0, 160)}</code>}
              </div>
            </>
          )}
        </article>

        <article className="safety-card">
          <h2><Icon name="cursor" size={14} /> Draw Around a Target</h2>
          <p>Circle anything on screen with the mouse instead of hovering or naming a spot. The loop is drawn in gradient ink and becomes context for your next message.</p>
          <div className="safety-row safety-wrap">
            <button type="button" className="safety-btn is-primary" onClick={() => void drawLoop()} disabled={lassoBusy}>
              {lassoBusy ? "Waiting for your loop…" : "Draw a loop"}
            </button>
            <span className="safety-muted">or press Ctrl+Alt+D anywhere</span>
          </div>
          {lassoStatus && <p className="safety-muted">{lassoStatus}</p>}
        </article>

        <article className="safety-card">
          <h2><Icon name="eye" size={14} /> Wake-on-Change Screen Triggers</h2>
          <p>Draw a box over any screen area. Lantas compares raw pixels locally and wakes only when enough pixels change.</p>
          <div className="safety-row">
            <button type="button" className="safety-btn is-primary" onClick={() => void drawWakeRegion()} disabled={wakeWatching}>
              Draw region on screen
            </button>
            <span className="safety-muted">{region.width}×{region.height} at {region.x},{region.y}</span>
          </div>
          <div className="safety-fields">
            {(["x", "y", "width", "height"] as const).map((key) => (
              <label key={key}>
                <span>{key}</span>
                <input
                  type="number"
                  value={region[key]}
                  disabled={wakeWatching}
                  onChange={(event) => setRegion((prev) => ({ ...prev, [key]: Number(event.target.value) || 0 }))}
                />
              </label>
            ))}
          </div>
          <label className="safety-toggle">
            <input
              type="number"
              min={0.1}
              max={100}
              step={0.5}
              value={wakeThreshold}
              disabled={wakeWatching}
              onChange={(event) => setWakeThreshold(Math.max(0.1, Math.min(100, Number(event.target.value) || 1)))}
              style={{ width: 72 }}
            />
            <span>% of pixels that must change to trigger</span>
          </label>
          <textarea rows={2} value={wakePrompt} onChange={(event) => setWakePrompt(event.target.value)} aria-label="Wake prompt" />
          <label className="safety-toggle">
            <input type="checkbox" checked={wakeAuto} onChange={(event) => setWakeAuto(event.target.checked)} />
            <span>Start a Lantas turn when the region changes</span>
          </label>
          <div className="safety-row">
            {wakeWatching ? (
              <button type="button" className="safety-btn is-danger" onClick={() => void stopWake()}>Stop watching</button>
            ) : (
              <button type="button" className="safety-btn is-primary" onClick={() => void startWake()}>Start watching</button>
            )}
            <span className="safety-muted">
              {wakeStatus}{wakeCount ? ` · ${wakeCount} change(s)` : ""}{wakeLast ? ` · last: ${wakeLast}` : ""}
            </span>
          </div>
        </article>

        <article className="safety-card">
          <h2><Icon name="settings" size={14} /> Hybrid Model Routing</h2>
          <p>Simple clicks and screen reading go to a small local Ollama model; heavy reasoning and coding stay on cloud models. The counters update after real turns.</p>
          <label className="safety-toggle">
            <input
              type="checkbox"
              checked={hybrid.enabled}
              onChange={(event) => updateHybrid({ enabled: event.target.checked })}
            />
            <span>Route simple tasks locally</span>
          </label>
          <div className="safety-row">
            <input
              value={hybrid.localModel}
              onChange={(event) => updateHybrid({ localModel: event.target.value })}
              aria-label="Local Ollama model"
              placeholder="llama3.2:3b"
            />
            <button
              type="button"
              className="safety-btn"
              onClick={() => {
                const picked = routePreview("click the Save button");
                notify(`Simple task → ${picked.provider}/${picked.model}`);
              }}
            >
              Test route
            </button>
          </div>
          <div className="safety-stats">
            <div><strong>{hybrid.routed}</strong><span>local routes</span></div>
            <div><strong>{hybrid.cloudRouted}</strong><span>cloud routes</span></div>
            <div><strong>${hybrid.savedUsd.toFixed(4)}</strong><span>money saved</span></div>
            <div><strong>{hybrid.savedRamMb.toLocaleString()} MB</strong><span>RAM saved</span></div>
          </div>
          <p className="safety-muted">Saved RAM is the memory a 7B-class local model would need beyond your small local model. Fees use provider token usage.</p>
          <button type="button" className="safety-btn" onClick={() => void syncRouting()}>
            Sync routing to Lantas Live
          </button>
        </article>

        <article className="safety-card safety-wide">
          <h2><Icon name="compass" size={14} /> Ghost Mode Browser Sandbox</h2>
          <p>Runs browser automation in Lantas&apos; own isolated browser view. Pause the agent for a CAPTCHA or login, solve it yourself, then hand control back.</p>
          <div className="safety-row">
            <input value={sandboxUrl} onChange={(event) => setSandboxUrl(event.target.value)} placeholder="https://…" aria-label="Sandbox URL" />
            <button type="button" className="safety-btn" onClick={() => setSandboxSrc(sandboxUrl)}>Load preview</button>
            <button type="button" className="safety-btn is-primary" onClick={openGhostBrowser}>Open isolated Lantas Browser</button>
            <button
              type="button"
              className={manualControl ? "safety-btn is-danger" : "safety-btn"}
              onClick={manualControl ? handBackToAgent : pauseForManual}
            >
              {manualControl ? "Hand control back to agent" : "Pause agent · I take over"}
            </button>
          </div>
          <div className="safety-sandbox">
            <iframe
              title="Ghost Mode preview"
              src={sandboxSrc}
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
              referrerPolicy="no-referrer"
            />
            {manualControl && (
              <div className="safety-takeover">
                <strong>You have control</strong>
                <span>The agent is paused. Browser and screen actions are blocked until you hand control back.</span>
                <button type="button" className="safety-btn is-primary" onClick={handBackToAgent}>
                  Hand back to agent
                </button>
              </div>
            )}
          </div>
          <p className="safety-muted">The inline preview cannot embed sites that block framing. Use “Open isolated Lantas Browser” for real automation in a clean split-pane view.</p>
        </article>

        <article className="safety-card">
          <h2><Icon name="file" size={14} /> Context Capsules</h2>
          <p>Package a prompt, skills, permissions and starter URLs into one <code>.lantas</code> file or deep link. Import shows a permission card you can edit.</p>
          <input value={capsuleName} onChange={(event) => setCapsuleName(event.target.value)} placeholder="Recipe name" aria-label="Capsule name" />
          <textarea rows={3} value={capsulePrompt} onChange={(event) => setCapsulePrompt(event.target.value)} aria-label="Capsule prompt" />
          <input value={capsuleUrls} onChange={(event) => setCapsuleUrls(event.target.value)} placeholder="Starter URLs" aria-label="Capsule URLs" />
          <div className="safety-perms">
            {(["files", "commands", "screen", "control"] as const).map((key) => (
              <label key={key} className="safety-toggle">
                <input
                  type="checkbox"
                  checked={capsulePerms[key]}
                  onChange={(event) => setCapsulePerms((prev) => ({ ...prev, [key]: event.target.checked }))}
                />
                <span>{key}</span>
              </label>
            ))}
          </div>
          {state.skills.length > 0 && (
            <div className="safety-perms safety-skill-pick">
              <span className="safety-muted">Skills:</span>
              {state.skills.slice(0, 8).map((skill) => (
                <label key={skill.id} className="safety-toggle">
                  <input
                    type="checkbox"
                    checked={capsuleSkills.includes(skill.name)}
                    onChange={(event) =>
                      setCapsuleSkills((prev) =>
                        event.target.checked
                          ? [...prev, skill.name]
                          : prev.filter((name) => name !== skill.name),
                      )
                    }
                  />
                  <span>{skill.name}</span>
                </label>
              ))}
            </div>
          )}
          <div className="safety-row safety-wrap">
            <button type="button" className="safety-btn is-primary" onClick={() => downloadCapsule(currentCapsule)}>
              Export .lantas
            </button>
            <button
              type="button"
              className="safety-btn"
              onClick={() => {
                void navigator.clipboard?.writeText(deepLinkForCapsule(currentCapsule)).catch(() => {});
                notify("lantas:// capsule deep link copied.");
              }}
            >
              Copy lantas:// link
            </button>
            <button
              type="button"
              className="safety-btn"
              onClick={() => {
                void navigator.clipboard?.writeText(webLinkForCapsule(currentCapsule)).catch(() => {});
                notify("Web fallback link copied.");
              }}
            >
              Copy web link
            </button>
          </div>
          <div className="safety-row">
            <label className="safety-btn">
              Choose .lantas file
              <input
                type="file"
                accept=".lantas,application/json"
                style={{ display: "none" }}
                onChange={(event) => {
                  loadCapsuleFile(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </label>
          </div>
          <textarea
            rows={2}
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder="Or paste a .lantas file here to preview its permissions"
            aria-label="Import capsule"
          />
          <div className="safety-row">
            <button type="button" className="safety-btn" onClick={() => importCapsule()} disabled={!importText.trim()}>
              Preview import
            </button>
          </div>
          {imported && (
            <div className="safety-import-card">
              <strong>Import “{imported.name}”</strong>
              <p>{imported.prompt}</p>
              <div className="safety-perms">
                {Object.entries(imported.permissions).map(([key, value]) => (
                  <label key={key} className="safety-toggle">
                    <input
                      type="checkbox"
                      checked={value}
                      onChange={() => toggleImportedPermission(key as keyof ContextCapsule["permissions"])}
                    />
                    <span>{key}: {value ? "allow" : "off"}</span>
                  </label>
                ))}
              </div>
              {imported.skills.length > 0 && <small>Skills: {imported.skills.join(", ")}</small>}
              {imported.urls.length > 0 && <small>Starter URLs: {imported.urls.join(", ")}</small>}
              <div className="safety-row">
                <button type="button" className="safety-btn is-primary" onClick={useCapsule}>Use in new chat</button>
                <button type="button" className="safety-btn" onClick={() => setImported(null)}>Dismiss</button>
              </div>
            </div>
          )}
        </article>

        <article className="safety-card">
          <h2><Icon name="layers" size={14} /> Multi-Agent Split-Screen Race</h2>
          <p>Run the same task on two models in parallel isolated workspaces or answer chats. Each side shows live speed, tokens, cost and an accuracy score so you can pick the winner.</p>
          <div className="safety-row">
            <button
              type="button"
              className="safety-btn is-primary"
              onClick={() => {
                setView("chats");
                window.setTimeout(() => window.dispatchEvent(new CustomEvent("lantas:compare")), 40);
              }}
            >
              Open split-screen race
            </button>
            <button type="button" className="safety-btn" onClick={() => void openComputer(state.settings)}>
              Start Lantas Live
            </button>
          </div>
          <p className="safety-muted">Choose Answer race or Workspace sandbox race inside the compare view. Sandbox edits stay in separate in-memory folders until you pick a winner.</p>
        </article>
      </div>

      <button type="button" className="safety-btn safety-panel-link" onClick={() => { setView("chats"); openWorkbenchContext(); }}>
        Open the side panel
      </button>
    </section>
  );
}
