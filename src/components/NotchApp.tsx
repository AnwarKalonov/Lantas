import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type WheelEvent,
} from "react";
import { playChime } from "../lib/chime";
import {
  inTauri,
  notchAgenda,
  notchAirDrop,
  notchChatToggle,
  notchFocusMain,
  notchMedia,
  notchMediaSeek,
  notchMetrics,
  notchNewThread,
  notchNowPlaying,
  notchOpenApp,
  notchOpenPath,
  notchPointerState,
  notchOpenSettings,
  notchOpenView,
  notchPickFiles,
  notchQuickLook,
  notchRevealPath,
  notchSetEnabled,
  notchSetDrag,
  notchSetExpanded,
  notchSetScale,
  notchSetVolume,
  notchShelfInfo,
  notchStats,
  notchSystemInfo,
  notchVolume,
  notifyUser,
  type NotchAgenda,
  type NotchMedia,
  type NotchStats,
  type NotchSystemInfo,
} from "../lib/native";
import {
  DEMO_AGENDA,
  DEMO_AGENTS,
  DEMO_CPU_HISTORY,
  DEMO_MEDIA,
  DEMO_SHELF,
  DEMO_STATS,
  NOTCH_BUS,
  NOTCH_SHELF_KEY,
  NOTCH_TIMER_KEY,
  formatClock,
  formatDuration,
  readSettings,
  readStoredAgents,
  type NotchAgent,
  type NotchShelfItem,
  type NotchTimerState,
} from "../lib/notch";
import { loadAllWidgets, type NotchWidget } from "../lib/notchWidgets";
import {
  publishNotchAnswer,
  publishNotchDecision,
  subscribeNotchApprovals,
  subscribeNotchDecisions,
  subscribeNotchQuestions,
  type NotchApproval,
  type NotchQuestion,
} from "../lib/notchBridge";
import { playNotchSound, type NotchSoundName } from "../lib/notchSound";
import type { Settings } from "../lib/types";
import { BORING_DEFAULTS } from "../lib/notchBoring";
import { cx } from "../lib/util";
import { Icon, type IconName } from "./Icons";
import { BoringBattery, BoringFace } from "./NotchBoring";
import { NotchAgents } from "./NotchAgents";
import { NotchApprovalCard, NotchQuestionCard } from "./NotchApproval";
import { NotchCharacter, type NotchReaction } from "./NotchCharacter";
import { NotchChat } from "./NotchChat";
import { NotchCoucou, type CoucouSection } from "./NotchCoucou";
import { NotchConnect } from "./NotchConnect";
import { NotchData } from "./NotchData";
import { NotchHome } from "./NotchHome";
import { startRoutineScheduler } from "../lib/live/routines";
import { liveBusy, stopLive } from "../lib/live/session";
import { NotchLive } from "./NotchLive";
import { NotchMirror } from "./NotchMirror";
import { NotchShelf } from "./NotchShelf";
import { NotchToday } from "./NotchToday";
import { NotchWidgets } from "./NotchWidgets";

type TabId =
  | "home"
  | "today"
  | "music"
  | "live"
  | "agents"
  | "shelf"
  | "data"
  | "widgets"
  | "mirror"
  | "connect";

const TABS: { id: TabId; label: string; icon: IconName }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "today", label: "Today", icon: "calendar" },
  { id: "music", label: "Now playing", icon: "music" },
  { id: "live", label: "Live", icon: "mic" },
  { id: "agents", label: "Agents", icon: "bot" },
  { id: "shelf", label: "Shelf", icon: "tray" },
  { id: "data", label: "Stats", icon: "chart" },
  { id: "widgets", label: "Widgets", icon: "grid" },
  { id: "mirror", label: "Mirror", icon: "camera" },
  { id: "connect", label: "Connect", icon: "plug" },
];

/** The pills under the Coucou overview: every notch section, one click away. */
const SECTIONS: CoucouSection[] = [
  { id: "today", label: "Today", icon: "calendar", tint: "#3b82f6" },
  { id: "music", label: "Music", icon: "music", tint: "#ef4444" },
  { id: "shelf", label: "Shelf", icon: "tray", tint: "#f59e0b" },
  { id: "data", label: "Stats", icon: "chart", tint: "#8b5cf6" },
  { id: "widgets", label: "Widgets", icon: "grid", tint: "#14b8a6" },
  { id: "mirror", label: "Mirror", icon: "camera", tint: "#e11d48" },
  { id: "live", label: "Live", icon: "mic", tint: "#22c55e" },
  { id: "connect", label: "Connect", icon: "plug", tint: "#6366f1" },
];

const OPEN_W = 680;
const OPEN_H = 400;
const SECTION_H = 268;

const DEFAULT_MINUTES = 25;

function loadTimer(): NotchTimerState {
  const fallback: NotchTimerState = {
    duration: DEFAULT_MINUTES * 60,
    endsAt: null,
    remaining: DEFAULT_MINUTES * 60,
  };
  try {
    const raw = localStorage.getItem(NOTCH_TIMER_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NotchTimerState>;
    const duration = Number(parsed.duration) || fallback.duration;
    if (parsed.endsAt) {
      const left = (parsed.endsAt - Date.now()) / 1000;
      return {
        duration,
        endsAt: left > 0 ? parsed.endsAt : null,
        remaining: Math.max(0, Math.min(duration, left)),
      };
    }
    return {
      duration,
      endsAt: null,
      remaining: Math.max(0, Math.min(duration, Number(parsed.remaining) || 0)),
    };
  } catch {
    return fallback;
  }
}

function readShelf(demo: boolean): NotchShelfItem[] {
  try {
    const raw = localStorage.getItem(NOTCH_SHELF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as NotchShelfItem[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    /* fall through */
  }
  return demo ? DEMO_SHELF : [];
}

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function NotchApp({ initialOpen = false }: { initialOpen?: boolean }) {
  const native = inTauri();
  const demo = !native;
  const reduceMotion = useReducedMotion() ?? false;

  const [settings, setSettings] = useState<Settings | null>(() => readSettings());
  const [now, setNow] = useState(() => new Date());
  const [expanded, setExpanded] = useState(initialOpen);
  const [pinned, setPinned] = useState(initialOpen);
  const [hovering, setHovering] = useState(false);
  const [muted, setMuted] = useState(false);
  /** Preview only: the side chat panel drawn at the right edge of the page. */
  const [sideChatDemo, setSideChatDemo] = useState(
    () => new URLSearchParams(window.location.search).get("sidechat") === "1",
  );
  const [tab, setTab] = useState<TabId>("home");
  const [timer, setTimer] = useState<NotchTimerState>(() =>
    demo
      ? { duration: DEFAULT_MINUTES * 60, endsAt: null, remaining: DEFAULT_MINUTES * 60 }
      : loadTimer(),
  );
  const [agents, setAgents] = useState<NotchAgent[]>(() => (demo ? DEMO_AGENTS : readStoredAgents()));
  const [media, setMedia] = useState<NotchMedia | null>(demo ? DEMO_MEDIA : null);
  const [mediaAt, setMediaAt] = useState(() => Date.now());
  const [stats, setStats] = useState<NotchStats | null>(demo ? DEMO_STATS : null);
  const [systemInfo, setSystemInfo] = useState<NotchSystemInfo | null>(null);
  /** Width of the physical camera housing; 0 when the display has no notch. */
  const [notchWidth, setNotchWidth] = useState(0);
  const [cpuHistory, setCpuHistory] = useState<number[]>(demo ? DEMO_CPU_HISTORY : []);
  const [agenda, setAgenda] = useState<NotchAgenda | null>(demo ? DEMO_AGENDA : null);
  const [agendaLoading, setAgendaLoading] = useState(false);
  const [shelf, setShelf] = useState<NotchShelfItem[]>(() => readShelf(demo));
  const [widgets, setWidgets] = useState<NotchWidget[]>([]);
  const [widgetsLoading, setWidgetsLoading] = useState(false);
  const [widgetsError, setWidgetsError] = useState<string | null>(null);
  const [volume, setVolumeState] = useState<number | null>(demo ? 62 : null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [celebrateUntil, setCelebrateUntil] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  /** Where the pointer is, so the character can follow it with its eyes. */
  const [eye, setEye] = useState({ x: 0, y: 0 });
  const [reaction, setReaction] = useState<NotchReaction>("none");
  /** A permission or question from the main window, answered here. */
  const [approval, setApproval] = useState<NotchApproval | null>(null);
  const [ask, setAsk] = useState<NotchQuestion | null>(null);
  /** The small capsule lingers after the pointer leaves, as Coucou's does. */
  const [peek, setPeek] = useState(false);
  const [greeting, setGreeting] = useState(() => {
    try {
      return sessionStorage.getItem("lantas.notch.greeted") !== "1";
    } catch {
      return true;
    }
  });
  /** The name of the file the character is swallowing. */
  const [gulp, setGulp] = useState<string | null>(null);
  /** When the open panel folds by itself; null when it must stay. */
  const [closeAt, setCloseAt] = useState<number | null>(null);

  // Scheduled routines run while the desktop app is open. The browser demo
  // has no screen agent or model, so its scheduler stays off.
  useEffect(() => {
    if (native) startRoutineScheduler();
  }, [native]);

  // Boring Notch's "Remember last tab": reopen the notch where it was left.
  const restoredTab = useRef(false);
  useEffect(() => {
    if (!settings || restoredTab.current) return;
    restoredTab.current = true;
    if (!settings.notch?.boring?.rememberLastTab) return;
    try {
      const saved = localStorage.getItem("lantas.notch.lastTab");
      if (saved && TABS.some((entry) => entry.id === saved)) setTab(saved as TabId);
    } catch {
      /* private mode */
    }
  }, [settings]);
  useEffect(() => {
    if (!settings?.notch?.boring?.rememberLastTab) return;
    try {
      localStorage.setItem("lantas.notch.lastTab", tab);
    } catch {
      /* private mode */
    }
  }, [tab, settings]);

  const enabled = settings?.notch?.enabled ?? true;
  const hoverExpand = settings?.notch?.hoverExpand ?? true;
  const hideWhenIdle = settings?.notch?.hideWhenIdle ?? false;
  const characters = settings?.notch?.characters ?? true;
  const liveActivity = settings?.notch?.liveActivity ?? true;
  const showTimer = settings?.notch?.showTimer ?? false;
  const soundOn = settings?.notch?.sound ?? true;
  const soundVolume = settings?.notch?.soundVolume ?? 0.5;
  const autoCollapse = settings?.notch?.autoCollapse ?? 20;
  const boring = settings?.notch?.boring ?? BORING_DEFAULTS;
  const appearance = settings?.notch?.appearance ?? "graphite";
  const scale = Math.min(1.35, Math.max(0.75, Number(settings?.notch?.scale) || 1));
  const collapsedContent = settings?.notch?.collapsedContent ?? "both";
  const showClock = collapsedContent === "both" || collapsedContent === "time";
  const showAgents = collapsedContent === "both" || collapsedContent === "agents";
  const running = agents.filter((agent) => agent.running).length;

  const pinnedRef = useRef(pinned);
  const expandedRef = useRef(expanded);
  const hoverOpen = useRef<number | null>(null);
  const hoverClose = useRef<number | null>(null);
  const windowClose = useRef<number | null>(null);
  const liveRef = useRef(false);
  const finishedRef = useRef<number | null>(null);
  const previousRunning = useRef<number | null>(null);
  const lastWheel = useRef(0);
  const volumeTimer = useRef<number | null>(null);
  const volumeRef = useRef(volume);
  const flashTimer = useRef<number | null>(null);
  const tabRef = useRef(tab);

  pinnedRef.current = pinned;
  expandedRef.current = expanded;
  tabRef.current = tab;
  const approvalRef = useRef(approval);
  const askRef = useRef(ask);
  approvalRef.current = approval;
  askRef.current = ask;

  const notice = useCallback((message: string) => {
    setFlash(message);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 2600);
  }, []);

  const sound = useCallback(
    (name: NotchSoundName) => playNotchSound(name, soundVolume, !soundOn || muted),
    [soundOn, soundVolume, muted],
  );

  // The launch greeting is Coucou's hello: the character appears once, says
  // what this is, and folds down to the peek on its own.
  useEffect(() => {
    if (!greeting) return;
    try {
      sessionStorage.setItem("lantas.notch.greeted", "1");
    } catch {
      /* private mode still greets */
    }
    sound("peek");
    const timer = window.setTimeout(() => {
      setGreeting(false);
      setPeek(true);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [greeting, sound]);

  const pokeTimes = useRef<number[]>([]);
  const reactionTimer = useRef<number | null>(null);

  /// A poke squishes the character. Three quick pokes make it dizzy: the same
  /// two answers Coucou gives, and the only ones that need no permission.
  const poke = useCallback(() => {
    const stamp = Date.now();
    pokeTimes.current = [...pokeTimes.current.filter((at) => stamp - at < 900), stamp];
    if (reactionTimer.current) window.clearTimeout(reactionTimer.current);
    if (pokeTimes.current.length >= 3) {
      pokeTimes.current = [];
      setReaction("dizzy");
      sound("dizzy");
      reactionTimer.current = window.setTimeout(() => setReaction("none"), 2200);
      return;
    }
    setReaction("poke");
    sound("pop");
    reactionTimer.current = window.setTimeout(() => setReaction("none"), 420);
  }, [sound]);

  /// A dropped file goes down like Coucou's: the character gulps it, the name
  /// flies up into the notch, and the shelf already has it.
  const swallow = useCallback(
    (name: string) => {
      if (reactionTimer.current) window.clearTimeout(reactionTimer.current);
      setGulp(name);
      setReaction("gulp");
      sound("gulp");
      reactionTimer.current = window.setTimeout(() => {
        setGulp(null);
        setReaction("none");
      }, 1300);
    },
    [sound],
  );

  useEffect(() => {
    let frame = 0;
    let next = { x: 0, y: 0 };
    const onMove = (event: PointerEvent) => {
      next = {
        x: Math.max(-1, Math.min(1, (event.clientX - window.innerWidth / 2) / 220)),
        y: Math.max(-1, Math.min(1, (event.clientY - 46) / 140)),
      };
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setEye(next);
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  /* --------------------------------------------------------------- clock */

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "lantas.app.v2") setSettings(readSettings());
    };
    window.addEventListener("storage", onStorage);
    // Another window owns the settings. A short poll makes a new size or look
    // land while the notch is open instead of waiting ten seconds.
    const poll = window.setInterval(() => setSettings(readSettings()), 1500);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.clearInterval(poll);
    };
  }, []);

  /* -------------------------------------------------------------- window */

  useEffect(() => {
    if (!native) return;
    void notchSetEnabled(enabled);
  }, [native, enabled]);

  useEffect(() => {
    if (!native) return;
    void notchSetScale(scale);
  }, [native, scale]);

  useEffect(() => {
    if (!native || !enabled) return;
    if (expanded) {
      if (windowClose.current) {
        window.clearTimeout(windowClose.current);
        windowClose.current = null;
      }
      void notchSetExpanded(true);
      return;
    }
    if (windowClose.current) window.clearTimeout(windowClose.current);
    // Let the shell finish its spring before the native hover area shrinks back
    // to the bar. The window itself never changes size.
    windowClose.current = window.setTimeout(() => void notchSetExpanded(false), 280);
    return () => {
      if (windowClose.current) {
        window.clearTimeout(windowClose.current);
        windowClose.current = null;
      }
    };
  }, [native, enabled, expanded, scale]);

  /* -------------------------------------------------------------- motion */

  const open = () => {
    if (hoverOpen.current) window.clearTimeout(hoverOpen.current);
    if (hoverClose.current) window.clearTimeout(hoverClose.current);
    setExpanded(true);
    setPeek(true);
    setGreeting(false);
    sound("open");
  };

  const enter = () => {
    const wasHidden = !hovering && !expanded;
    setHovering(true);
    setPeek(true);
    if (wasHidden) sound("peek");
    if (hoverClose.current) window.clearTimeout(hoverClose.current);
    if (!hoverExpand || !boring.openNotchOnHover) return;
    if (!expanded && !hoverOpen.current) {
      // A short rest on the notch opens the panel. Leaving and coming back
      // cancels the wait, so a pointer that is only passing by does not open it.
      // Boring Notch's "Hover delay" (minimumHoverDuration) sets the wait.
      const wait = Math.round(Math.max(0, Math.min(1, boring.minimumHoverDuration)) * 1000);
      hoverOpen.current = window.setTimeout(() => {
        hoverOpen.current = null;
        setExpanded(true);
      }, wait);
    }
  };

  const leave = () => {
    setHovering(false);
    // As Coucou folds to the compact island: the small capsule stays on screen
    // for a while, so a click can bring the panel straight back.
    setPeek(true);
    // A drag in flight owns the panel: closing it would remove the drop target.
    if (dragRef.current) {
      if (hoverOpen.current) {
        window.clearTimeout(hoverOpen.current);
        hoverOpen.current = null;
      }
      return;
    }
    if (hoverOpen.current) {
      window.clearTimeout(hoverOpen.current);
      hoverOpen.current = null;
    }
    if (hoverClose.current) window.clearTimeout(hoverClose.current);
    // Moving the pointer away folds the panel. The short grace lets the pointer
    // cross a gap without closing it; coming back cancels the timer. A pinned
    // panel or a waiting card stays open.
    hoverClose.current = window.setTimeout(() => {
      hoverClose.current = null;
      if (pinnedRef.current || dragRef.current) return;
      const wasOpen = expandedRef.current;
      setExpanded(false);
      setPeek(true);
      if (wasOpen) sound("close");
    }, 260);
  };

  // The native canvas is click-through outside the visible shape. Rust sends
  // this event because a click-through webview never gets pointerenter.
  const enterRef = useRef(enter);
  const leaveRef = useRef(leave);
  enterRef.current = enter;
  leaveRef.current = leave;

  /// True while a file is being dragged over the bar. The drop area stays open
  /// and the hover-out timer is ignored until the drag ends.
  const dragRef = useRef(false);
  const beginDrag = () => {
    if (dragRef.current) return;
    dragRef.current = true;
    void notchSetDrag(true);
    open();
    setTab("shelf");
    // Not pinned here: a drag that leaves without dropping must let the panel
    // close again. Only a real drop keeps it.
  };
  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = false;
    void notchSetDrag(false);
    // The hover-out event already came and was ignored while the drag was on,
    // so ask where the pointer is and close if it left.
    void notchPointerState()
      .then((inside) => {
        if (!inside) leaveRef.current();
      })
      .catch(() => leaveRef.current());
  };

  useEffect(() => {
    if (!native) return;
    let alive = true;
    let stop: (() => void) | undefined;
    void listen<boolean>("lantas:notch-pointer", (event) => {
      if (!alive) return;
      if (event.payload) {
        enterRef.current();
        return;
      }
      // A file drag takes the pointer out of the canvas on its way in, and
      // that must not close the panel the file is about to land on.
      if (dragRef.current) {
        setHovering(false);
        return;
      }
      leaveRef.current();
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [native]);

  useEffect(() => {
    if (!native) return;
    // The native watcher may already know the pointer is on the bar before this
    // page installs its listener. Ask once after mount so hover still works.
    const timer = window.setTimeout(() => {
      void notchPointerState().then((inside) => {
        if (inside) enterRef.current();
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [native]);

  /* --------------------------------------------------- cards and folding */

  // A permission or question from the main window opens the notch by itself
  // and pins it, so a card is never missed while an agent waits.
  useEffect(
    () =>
      subscribeNotchApprovals((request) => {
        setApproval(request);
        if (request) {
          setExpanded(true);
          setPinned(true);
          setGreeting(false);
          sound("open");
        } else {
          setPinned(false);
        }
      }),
    [sound],
  );

  useEffect(
    () =>
      subscribeNotchQuestions((request) => {
        setAsk(request);
        if (request) {
          setExpanded(true);
          setPinned(true);
          setGreeting(false);
          sound("open");
        }
      }),
    [sound],
  );

  // Answered in the main window: the notch card comes down too.
  useEffect(
    () =>
      subscribeNotchDecisions((decision) => {
        if (approvalRef.current?.id !== decision.id) return;
        setApproval(null);
        setPinned(false);
      }),
    [],
  );

  const decide = (allowed: boolean, remember = false) => {
    if (!approval) return;
    publishNotchDecision({ id: approval.id, allowed, remember, at: Date.now() });
    setApproval(null);
    setPinned(false);
    sound(allowed ? "approve" : "deny");
  };

  const reply = (answer: string, skip = false) => {
    if (!ask) return;
    publishNotchAnswer({ id: ask.id, answer, skip, at: Date.now() });
    setAsk(null);
    setPinned(false);
    sound(skip ? "close" : "send");
  };

  // The open panel folds back to the peek after a stretch without a pointer,
  // like Coucou's auto-close. A waiting card and a pinned panel never fold.
  const lastBump = useRef(0);

  useEffect(() => {
    if (!expanded || pinned || hovering || approval || ask || autoCollapse <= 0) {
      setCloseAt(null);
      return;
    }
    setCloseAt(Date.now() + autoCollapse * 1000);
  }, [expanded, pinned, hovering, approval, ask, autoCollapse, tab]);

  useEffect(() => {
    if (closeAt == null || !expanded) return;
    const timer = window.setTimeout(() => {
      if (pinnedRef.current) return;
      setExpanded(false);
      setPeek(true);
      sound("close");
    }, Math.max(0, closeAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [closeAt, expanded, sound]);

  const bump = () => {
    if (!expanded || pinned || autoCollapse <= 0) return;
    const stamp = Date.now();
    if (stamp - lastBump.current < 1200) return;
    lastBump.current = stamp;
    setCloseAt(stamp + autoCollapse * 1000);
  };

  // The peek hides after a minute, as Coucou's compact island does.
  useEffect(() => {
    if (!peek) return;
    const timer = window.setTimeout(() => setPeek(false), 60_000);
    return () => window.clearTimeout(timer);
  }, [peek]);

  const close = () => {
    if (hoverClose.current) {
      window.clearTimeout(hoverClose.current);
      hoverClose.current = null;
    }
    setExpanded(false);
    setPinned(false);
    setPeek(true);
    sound("close");
  };

  const togglePin = () => {
    if (pinned) {
      setPinned(false);
      if (!hovering) setExpanded(false);
    } else {
      setPinned(true);
      setExpanded(true);
    }
  };
  // The key listener below is installed once. It calls through this ref so
  // Ctrl+P always sees the current pinned and hovering values instead of the
  // first render's.
  const togglePinRef = useRef(togglePin);
  togglePinRef.current = togglePin;

  useEffect(() => {
    let lastEsc = 0;
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (meta && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (native) void notchChatToggle();
        else setSideChatDemo((open) => !open);
        return;
      }
      // Coucou's Ctrl+P: keep the open island from folding, or let it fold.
      if (meta && event.key.toLowerCase() === "p") {
        event.preventDefault();
        togglePinRef.current();
        return;
      }
      if (event.key !== "Escape") return;
      // Escape folds a waiting card away without answering it (Coucou #290),
      // then closes the panel. One step back each.
      if (approvalRef.current || askRef.current) {
        event.preventDefault();
        setExpanded(false);
        setPinned(true);
        setPeek(true);
        return;
      }
      // Freefall kill switch: Esc twice stops a running Live run at once.
      if (liveBusy()) {
        event.preventDefault();
        const at = Date.now();
        if (at - lastEsc < 900) {
          lastEsc = 0;
          stopLive("Stopped. You're in control.");
        } else {
          lastEsc = at;
        }
        return;
      }
      close();
    };
    const onBlur = () => {
      if (expandedRef.current && !pinnedRef.current) setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const onWheel = (event: WheelEvent) => {
    const stamp = Date.now();
    if (stamp - lastWheel.current < 180) return;
    if (!expanded && Math.abs(event.deltaY) > 7) {
      lastWheel.current = stamp;
      open();
      return;
    }
    if (expanded && Math.abs(event.deltaX) > 16) {
      lastWheel.current = stamp;
      const index = TABS.findIndex((entry) => entry.id === tabRef.current);
      const direction = event.deltaX > 0 ? 1 : -1;
      const next = TABS[(index + direction + TABS.length) % TABS.length];
      setTab(next.id);
    }
  };

  /* -------------------------------------------------------------- agents */

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const bus = new BroadcastChannel(NOTCH_BUS);
    bus.onmessage = (event: MessageEvent<{ type?: string; agents?: NotchAgent[] }>) => {
      if (event.data?.type !== "agents" || !Array.isArray(event.data.agents)) return;
      liveRef.current = true;
      setAgents(event.data.agents);
    };
    return () => bus.close();
  }, []);

  useEffect(() => {
    if (!native) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    // The system shortcut lives in Rust, which shows the window. The chat has
    // its own window now, so this only ever opens the notch itself.
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("lantas:notch-open", () => {
          setExpanded(true);
          setPinned(true);
        }),
      )
      .then((dispose) => {
        if (cancelled) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [native]);

  useEffect(() => {
    if (demo) return;
    const refresh = () => {
      if (!liveRef.current) setAgents(readStoredAgents());
    };
    const poll = window.setInterval(refresh, 8000);
    return () => window.clearInterval(poll);
  }, [demo]);

  useEffect(() => {
    const count = agents.filter((agent) => agent.running).length;
    if (previousRunning.current !== null) {
      if (count > previousRunning.current && (settings?.notch?.agentAlerts ?? true) && enabled) {
        open();
        window.setTimeout(() => {
          if (!pinnedRef.current) setExpanded(false);
        }, 5200);
      }
      if (count < previousRunning.current) {
        setCelebrateUntil(Date.now() + 4200);
      }
    }
    previousRunning.current = count;
  }, [agents, settings?.notch?.agentAlerts, enabled]);

  useEffect(() => {
    if (selectedId && !agents.some((agent) => agent.id === selectedId)) setSelectedId(null);
  }, [agents, selectedId]);

  /* --------------------------------------------------------------- timer */

  useEffect(() => {
    try {
      localStorage.setItem(NOTCH_TIMER_KEY, JSON.stringify(timer));
    } catch {
      /* A full store never breaks the timer. */
    }
  }, [timer]);

  const timerRemaining = timer.endsAt
    ? Math.max(0, (timer.endsAt - now.getTime()) / 1000)
    : timer.remaining;

  useEffect(() => {
    if (!timer.endsAt || timerRemaining > 0) return;
    if (finishedRef.current === timer.endsAt) return;
    finishedRef.current = timer.endsAt;
    setTimer({ duration: timer.duration, endsAt: null, remaining: 0 });
    playChime(settings?.chimeDone ?? "chime");
    // A WKWebView has no reliable Notification API, so the Mac shows it.
    void notifyUser("Timer finished", `${Math.round(timer.duration / 60)} minutes are up.`);
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("Timer finished", {
        body: `${Math.round(timer.duration / 60)} minutes are up.`,
      });
    }
    setExpanded(true);
  }, [timer.endsAt, timerRemaining, timer.duration, settings?.chimeDone]);

  const startTimer = (minutes?: number) => {
    if (minutes) {
      const seconds = minutes * 60;
      setTimer({ duration: seconds, endsAt: Date.now() + seconds * 1000, remaining: seconds });
      open();
      return;
    }
    if (timer.endsAt) {
      setTimer({
        ...timer,
        endsAt: null,
        remaining: Math.max(0, (timer.endsAt - Date.now()) / 1000),
      });
      return;
    }
    const remainingSeconds = timer.remaining > 0 ? timer.remaining : timer.duration;
    setTimer({ ...timer, endsAt: Date.now() + remainingSeconds * 1000, remaining: remainingSeconds });
  };

  const resetTimer = () => {
    finishedRef.current = null;
    setTimer({ duration: timer.duration, endsAt: null, remaining: timer.duration });
  };

  /* --------------------------------------------------------------- media */

  const loadMedia = useCallback(async () => {
    if (!native) return;
    const next = await notchNowPlaying();
    setMedia(next);
    setMediaAt(Date.now());
  }, [native]);

  useEffect(() => {
    if (!native) return;
    void loadMedia();
    const poll = window.setInterval(() => void loadMedia(), 4000);
    let alive = true;
    let stop: (() => void) | undefined;
    // The native reader pushes on every change, so a track appears at once.
    void listen("lantas:notch-media", () => {
      if (alive) void loadMedia();
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      stop?.();
      window.clearInterval(poll);
    };
  }, [native, loadMedia]);

  const control = async (action: "playpause" | "next" | "previous") => {
    if (!native) {
      if (action === "playpause" && media) {
        setMedia({ ...media, playing: !media.playing });
        setMediaAt(Date.now());
      }
      return;
    }
    await notchMedia(action);
    window.setTimeout(() => void loadMedia(), 320);
  };

  const seek = async (position: number) => {
    if (native) {
      await notchMediaSeek(position);
      window.setTimeout(() => void loadMedia(), 240);
      return;
    }
    if (media) {
      setMedia({ ...media, position });
      setMediaAt(Date.now());
    }
  };

  /* --------------------------------------------------------------- stats */

  useEffect(() => {
    if (!native) return;
    let alive = true;
    const load = async () => {
      const next = await notchStats();
      if (alive && next) setStats(next);
    };
    void load();
    const poll = window.setInterval(() => void load(), 12000);
    return () => {
      alive = false;
      window.clearInterval(poll);
    };
  }, [native]);

  useEffect(() => {
    if (!stats) return;
    setCpuHistory((current) => [...current, stats.cpu].slice(-48));
  }, [stats]);

  useEffect(() => {
    if (!native) return;
    void notchSystemInfo().then((info) => {
      if (info) setSystemInfo(info);
    });
    void notchMetrics().then((metrics) => {
      if (metrics?.notchWidth) setNotchWidth(metrics.notchWidth);
    });
  }, [native]);

  const collapsedWidth = notchWidth
    ? Math.min(380, Math.max(260, notchWidth + 112))
    : 286;

  /* -------------------------------------------------------------- agenda */

  const loadAgenda = useCallback(async () => {
    if (demo) {
      setAgenda(DEMO_AGENDA);
      return;
    }
    setAgendaLoading(true);
    const next = await notchAgenda();
    setAgenda(next);
    setAgendaLoading(false);
  }, [demo]);

  useEffect(() => {
    if (!expanded && tab !== "today") return;
    void loadAgenda();
    const poll = window.setInterval(() => void loadAgenda(), 60000);
    return () => window.clearInterval(poll);
  }, [expanded, tab, loadAgenda]);

  /* -------------------------------------------------------------- volume */

  useEffect(() => {
    if (!native || (!expanded && tab !== "data")) return;
    void notchVolume().then((value) => setVolumeState(value));
  }, [native, expanded, tab]);

  volumeRef.current = volume;

  const onVolume = (value: number) => {
    setVolumeState(value);
    volumeRef.current = value;
    if (!native) return;
    if (volumeTimer.current) window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => void notchSetVolume(value), 120);
  };

  /* ------------------------------------------------------------- widgets */

  const loadWidgets = useCallback(async () => {
    setWidgetsLoading(true);
    const result = await loadAllWidgets(native);
    setWidgets(result.widgets);
    setWidgetsError(result.error);
    setWidgetsLoading(false);
  }, [demo, native]);

  useEffect(() => {
    if (!expanded) return;
    void loadWidgets();
    const poll = window.setInterval(() => void loadWidgets(), 20000);
    return () => window.clearInterval(poll);
  }, [expanded, loadWidgets]);

  /* --------------------------------------------------------------- shelf */

  useEffect(() => {
    try {
      localStorage.setItem(NOTCH_SHELF_KEY, JSON.stringify(shelf));
    } catch {
      /* ignore */
    }
  }, [shelf]);

  const addShelfPaths = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return;
    const stamp = Date.now();
    // Read the real name, size and kind from the file system. The old shelf
    // kept only the name, so every folder looked like a file and every tile
    // said "file".
    const info = await notchShelfInfo(paths);
    const byPath = new Map(info.map((entry) => [entry.path, entry]));
    setShelf((current) => {
      const base = current.filter((item) => !item.demo);
      const seen = new Set(base.map((item) => item.path));
      const added = paths
        .filter((path) => !seen.has(path))
        .map((path, index) => {
          const real = byPath.get(path);
          return {
            id: `shelf-${stamp}-${index}`,
            name: real?.name || baseName(path),
            path,
            size: real?.size,
            kind: real?.dir ? ("folder" as const) : ("file" as const),
            added: real?.added || stamp,
          };
        });
      return [...added, ...base].slice(0, 24);
    });
  }, []);

  const addShelfFromPicker = useCallback(async () => {
    if (!native) {
      notice("The file picker needs the Mac app");
      return;
    }
    const paths = await notchPickFiles();
    if (paths.length === 0) return;
    await addShelfPaths(paths);
    setTab("shelf");
    setExpanded(true);
    setPinned(true);
  }, [native, notice, addShelfPaths]);

  const beginDragRef = useRef(beginDrag);
  const endDragRef = useRef(endDrag);
  beginDragRef.current = beginDrag;
  endDragRef.current = endDrag;

  useEffect(() => {
    if (!native) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload as { type?: string; paths?: string[] };
          // A file dragged over the closed bar opens the shelf under the
          // pointer, so the drop lands on a real target instead of a 44px
          // strip. The native drop area opens at the same time, and the panel
          // stays open until the drag ends.
          if (payload.type === "enter" || payload.type === "over") {
            beginDragRef.current();
            return;
          }
          if (payload.type === "leave") {
            endDragRef.current();
            return;
          }
          if (payload.type !== "drop") return;
          endDragRef.current();
          if (!payload.paths?.length) return;
          addShelfPaths(payload.paths);
          swallow(payload.paths[0]);
          setTab("shelf");
          setExpanded(true);
          setPinned(true);
        }),
      )
      .then((dispose) => {
        if (cancelled) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [native, addShelfPaths, swallow]);

  // Finder drags land on a native AppKit drop view, not on the webview. Rust
  // forwards enter, leave and drop here, and tells the page when a drag out of
  // the shelf has ended.
  useEffect(() => {
    if (!native) return;
    let alive = true;
    const stops: Array<() => void> = [];
    void Promise.all([
      listen<{ phase?: string; paths?: string[] }>("lantas:notch-drag", (event) => {
        if (!alive) return;
        const phase = event.payload?.phase;
        if (phase === "enter") {
          beginDragRef.current();
          return;
        }
        if (phase === "leave") {
          endDragRef.current();
          return;
        }
        if (phase !== "drop") return;
        const paths = event.payload?.paths ?? [];
        if (paths.length === 0) {
          endDragRef.current();
          return;
        }
        void addShelfPaths(paths);
        swallow(paths[0]);
        setTab("shelf");
        setExpanded(true);
        setPinned(true);
        // Keep the drag mark on while the shelf updates, then let the pointer
        // check decide whether the panel may fold again.
        window.setTimeout(() => endDragRef.current(), 60);
      }),
      listen("lantas:notch-drag-end", () => {
        if (alive) endDragRef.current();
      }),
    ]).then((unlisten) => {
      if (alive) stops.push(...unlisten);
      else unlisten.forEach((stop) => stop());
    });
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, [native, addShelfPaths, swallow]);

  useEffect(() => {
    const flushVolume = () => {
      if (volumeTimer.current) {
        window.clearTimeout(volumeTimer.current);
        volumeTimer.current = null;
        if (native && volumeRef.current != null) void notchSetVolume(volumeRef.current);
      }
    };
    return () => {
      flushVolume();
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
      if (hoverOpen.current) window.clearTimeout(hoverOpen.current);
      if (hoverClose.current) window.clearTimeout(hoverClose.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addShelfFiles = (files: File[]) => {
    if (native) return;
    if (files[0]) swallow(files[0].name);
    const stamp = Date.now();
    setShelf((current) => {
      const base = current.filter((item) => !item.demo);
      return [
        ...files.map((file, index) => ({
          id: `file-${stamp}-${index}`,
          name: file.name,
          path: file.name,
          size: file.size,
          kind: "file" as const,
          added: stamp,
          demo: true,
        })),
        ...base,
      ].slice(0, 24);
    });
  };

  const openShelf = (item: NotchShelfItem) => {
    if (native && !item.demo) {
      void notchOpenPath(item.path).then((ok) => {
        if (!ok) notice("Could not open that file");
      });
      return;
    }
    notice("Sample file in the browser preview");
  };

  const airDropShelf = () => {
    if (!native) {
      notice("AirDrop needs the Mac app");
      return;
    }
    void notchAirDrop().then((ok) => {
      if (!ok) notice("Could not open AirDrop");
    });
  };

  const revealShelf = (item: NotchShelfItem) => {
    if (native && !item.demo) {
      void notchRevealPath(item.path);
      return;
    }
    notice("Reveal needs the Mac app");
  };

  const quickLookShelf = (item: NotchShelfItem) => {
    if (native && !item.demo) {
      void notchQuickLook(item.path);
      return;
    }
    notice("Quick Look needs the Mac app");
  };

  /* ------------------------------------------------------------- actions */

  // The chat is its own side panel at the right edge of the screen, never a
  // pane inside the notch. The shortcut toggles it; the + opens a new thread.
  const openChat = () => {
    if (native) {
      void notchChatToggle();
      return;
    }
    setSideChatDemo((open) => !open);
  };

  const newThread = () => {
    if (native) {
      void notchNewThread();
      return;
    }
    notice("New threads open in the Lantas app");
  };

  const openLantas = () => {
    if (native) void notchFocusMain();
    else notice("Open Lantas from the desktop app");
  };

  const openMusic = () => {
    if (native) {
      void notchOpenApp(media?.app === "Spotify" ? "Spotify" : "Music");
    } else {
      notice("Music opens in the Mac app");
    }
  };

  const openCalendar = (name: "Calendar" | "Reminders") => {
    if (native) {
      void notchOpenApp(name).then((ok) => {
        if (!ok) notice(`Could not open ${name}`);
      });
    } else {
      notice(`${name} is read-only in the browser preview`);
    }
  };

  const openWidgetsFolder = () => {
    if (!native) {
      notice("Widgets folder lives on the Mac");
      return;
    }
    void import("../lib/native").then(({ notchWidgetsOpenFolder }) =>
      notchWidgetsOpenFolder().then((ok) => {
        if (!ok) notice("Could not open the widgets folder");
      }),
    );
  };

  const celebrating = celebrateUntil > now.getTime();
  const mood = celebrating
    ? "success"
    : running > 0
      ? "working"
      : agents.length > 0
        ? "idle"
        : "curious";
  const answer: NotchReaction = reaction !== "none" ? reaction : celebrating ? "jump" : "none";
  /** The closed bar can hold the clock, the agent progress, both or neither. */
  const peekShowsAgent = showAgents && running > 0;
  const quietWidth = characters ? 132 : 96;
  const clockWidth = characters ? 150 : 132;
  const peekWidth = peekShowsAgent
    ? showClock
      ? 286
      : 228
    : showClock
      ? clockWidth
      : quietWidth;
  /** Width of the small peek, and of the resting bar when it never hides. */
  const closedWidth = greeting ? 252 : hideWhenIdle ? peekWidth : collapsedWidth;
  const closedHeight = greeting ? 54 : hideWhenIdle ? (hovering || peek ? 40 : 0) : 34;
  const closedRadius = greeting
    ? 20
    : hideWhenIdle
      ? hovering || peek
        ? 18
        : 0
      : boring.cornerRadiusScaling
        ? 14
        : 8;
  const visible = expanded ? "home" : greeting || hovering || peek ? "petit" : "hidden";
  const nextAgent = agents.find((agent) => agent.running) ?? null;
  const countdownLeft = closeAt ? Math.max(0, (closeAt - now.getTime()) / 1000) : 0;
  const countdownSpan = Math.min(6, autoCollapse);
  const countdownShown =
    expanded && !pinned && closeAt != null && countdownSpan > 0 && countdownLeft <= countdownSpan;

  // Boring Notch uses AppKit's spring(response: 0.4, dampingFraction: 0.8) for
  // the open and close. Those numbers, converted for Motion, are stiffness
  // 250 and damping 26 at mass 1: a soft, slightly under-damped move that
  // arrives without a bounce. The content follows a little quicker.
  const spring = reduceMotion
    ? { duration: 0.001 }
    : ({ type: "spring", stiffness: 380, damping: 33, mass: 0.9 } as const);
  const morph = reduceMotion
    ? { duration: 0.001 }
    : ({ type: "spring", stiffness: 250, damping: 26, mass: 1 } as const);

  // "Time only" always shows the clock; "Clean" shows nothing in the wings.
  // With "Time + agents" or "Agents only", live activity (music, battery,
  // timer) can still take the right wing when it is on.
  const nextLive =
    collapsedContent === "clean" ? null : (
      <LiveWing
        active={liveActivity && collapsedContent !== "time"}
        now={now}
        timer={timer}
        showTimer={showTimer}
        media={media}
        charging={Boolean(stats?.charging)}
        battery={stats?.battery ?? null}
        timerRemaining={timerRemaining}
        showClock={showClock}
      />
    );

  return (
    <div
      className={cx(
        "nn-root",
        expanded && "is-open",
        hovering && "is-hovering",
        greeting && "is-greeting",
        demo && "is-demo",
        boring.enableShadow && "bn-shadow",
        boring.extendHoverArea && "bn-hover-wide",
      )}
      data-appearance={appearance}
      data-mode={visible}
      style={
        {
          ...(notchWidth ? { "--nn-notch-width": `${notchWidth}px` } : {}),
          "--nn-zone-w": `${Math.round(collapsedWidth * scale)}px`,
        } as CSSProperties
      }
      onPointerEnter={enter}
      onPointerLeave={leave}
      onPointerMove={bump}
      onPointerDownCapture={bump}
      onWheel={onWheel}
    >
      {demo && visible === "hidden" && (
        <div className="nn-demo-hint" aria-hidden="true">
          Hover the notch
        </div>
      )}

      {demo && (
        <div className="nn-demo-desktop" aria-hidden="true">
          <div className="nn-demo-menubar">
            <span className="nn-demo-apple">
              <Icon name="sparkle" size={10} /> Lantas
            </span>
            <span className="nn-demo-menu">File&nbsp;&nbsp;Edit&nbsp;&nbsp;View&nbsp;&nbsp;Window</span>
            <span className="nn-demo-status">
              {formatClock(now)}
              <Icon name="battery" size={13} />
              {stats?.battery ?? 84}%
            </span>
          </div>
        </div>
      )}

      {/* An empty strip at the notch keeps one hover target while the bar is
          invisible. The native watcher covers the same area. */}
      {!expanded && <div className="nn-hover-zone" aria-hidden="true" />}

      <div className="nn-zoom" style={{ "--nn-scale": scale } as CSSProperties}>
      <motion.div
        className="nn-shell"
        initial={false}
        animate={{ width: expanded ? OPEN_W : closedWidth }}
        transition={morph}
      >
        <motion.div
          className={cx("nn-surface", expanded && "is-open")}
          initial={false}
          animate={{
            height: expanded ? (tab === "home" ? OPEN_H : SECTION_H) : closedHeight,
            // The corner radius rides the same spring as the height, so the
            // two cannot drift apart. A CSS transition here ran on a fixed
            // curve while the size ran on a spring, which read as a wobble.
            borderBottomLeftRadius: expanded ? 24 : closedRadius,
            borderBottomRightRadius: expanded ? 24 : closedRadius,
          }}
          transition={morph}
        >
          <div
            className={cx(
              "nn-idle-bar",
              expanded && "is-hidden",
              hideWhenIdle && !greeting && "is-peek",
              greeting && "is-greet",
            )}
            role="button"
            tabIndex={expanded || !hovering ? -1 : 0}
            onClick={open}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                open();
              }
            }}
          >
            {greeting ? (
              <div className="nn-greet">
                {characters ? (
                  <NotchCharacter
                    settings={settings}
                    mood="success"
                    size={34}
                    eye={eye}
                    reaction="jump"
                    onPoke={poke}
                  />
                ) : (
                  <span className="nn-wing-mark">
                    <Icon name="sparkle" size={12} />
                  </span>
                )}
                <span className="nn-greet-copy">
                  <strong>Hi, I'm Lantas</strong>
                  <span>Click the notch to open</span>
                </span>
              </div>
            ) : hideWhenIdle ? (
              <div className="nn-peek">
                {characters ? (
                  <NotchCharacter
                    settings={settings}
                    mood={mood}
                    size={34}
                    eye={eye}
                    reaction={answer}
                    onPoke={poke}
                  />
                ) : boring.showNotHumanFace ? (
                  <BoringFace size={26} />
                ) : showClock || (showAgents && nextAgent) ? (
                  <span className="nn-wing-mark">
                    <Icon name="sparkle" size={12} />
                  </span>
                ) : null}
                {peekShowsAgent && nextAgent && (
                  <>
                    <span className="nn-peek-pill">
                      <span className="nn-peek-pill-top">
                        <span className="nn-peek-avatar">{nextAgent.agent.slice(0, 1)}</span>
                        <span className="nn-peek-title">{nextAgent.title}</span>
                      </span>
                      <span className="nn-peek-meta">
                        {nextAgent.todosTotal > 0
                          ? `${nextAgent.todosDone}/${nextAgent.todosTotal} steps`
                          : "Working now"}
                        {(nextAgent.added > 0 || nextAgent.removed > 0) && (
                          <span className="nn-peek-diff">
                            <b>+{nextAgent.added}</b>
                            <i>−{nextAgent.removed}</i>
                          </span>
                        )}
                      </span>
                    </span>
                    {running > 1 && <span className="nn-wing-count">+{running - 1}</span>}
                  </>
                )}
                {showClock && <span className="nn-peek-clock">{formatClock(now)}</span>}
              </div>
            ) : (
              <>
                <div className="nn-wing is-left">
                  {characters ? (
                    <NotchCharacter
                      settings={settings}
                      mood={mood}
                      size={21}
                      eye={eye}
                      reaction={answer}
                      onPoke={poke}
                    />
                  ) : boring.showNotHumanFace ? (
                    <BoringFace size={20} />
                  ) : showClock || showAgents ? (
                    <span className="nn-wing-mark">
                      <Icon name="sparkle" size={10} />
                    </span>
                  ) : null}
                  {showAgents && running > 0 && (
                    <span className="nn-wing-count">
                      {nextAgent && nextAgent.todosTotal > 0
                        ? `${nextAgent.todosDone}/${nextAgent.todosTotal}`
                        : running}
                    </span>
                  )}
                </div>
                <div className="nn-camera-gap">
                  {demo && <span className="nn-demo-lens" />}
                </div>
                <div className="nn-wing is-right">{nextLive}</div>
              </>
            )}
          </div>

          <AnimatePresence>
            {expanded && (
              <motion.div
                key="deck"
                className={cx("nn-deck", tab !== "home" && "is-section")}
                // No scale: scaling a panel full of 11pt text makes the text
                // soft for the whole move. A short drop and a fade read
                // cleaner and stay sharp.
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={
                  reduceMotion
                    ? { duration: 0.001 }
                    : {
                        type: "spring",
                        stiffness: 320,
                        damping: 32,
                        mass: 0.9,
                        opacity: { duration: 0.14 },
                      }
                }
              >
                <header className="nn-bar nc-bar">
                  <div className="nn-bar-left nc-bar-left">
                    <button
                      type="button"
                      className={cx("nc-head-btn is-home", tab === "home" && "is-active")}
                      onClick={() => setTab("home")}
                      aria-label="Home"
                      title="Home"
                    >
                      <Icon name="home" size={14} />
                    </button>
                    <button
                      type="button"
                      className={cx("nc-head-btn", sideChatDemo && "is-on")}
                      onClick={openChat}
                      aria-label="Open the side chat"
                      title="Chat, in the side panel (⌘K)"
                    >
                      <Icon name="message" size={14} />
                    </button>
                    <button
                      type="button"
                      className="nc-head-btn"
                      onClick={newThread}
                      aria-label="New thread in Lantas"
                      title="New thread in Lantas"
                    >
                      <Icon name="plus" size={14} />
                    </button>
                    {tab !== "home" && (
                      <span className="nc-section-name">
                        {TABS.find((entry) => entry.id === tab)?.label ?? ""}
                      </span>
                    )}
                  </div>
                  <div className="nn-camera-gap">
                    {demo && <span className="nn-demo-lens" />}
                  </div>
                  <div className="nn-bar-actions nc-bar-actions">
                    {boring.showBatteryIndicator && stats?.battery != null && (
                      <BoringBattery
                        level={stats.battery}
                        charging={Boolean(stats.charging)}
                        showPercentage={boring.showBatteryPercentage}
                        showIcons={boring.showPowerStatusIcons}
                      />
                    )}
                    {boring.showMirror && (
                      <button
                        type="button"
                        className={cx("nn-round", tab === "mirror" && "is-on")}
                        onClick={() => setTab("mirror")}
                        aria-label="Open the mirror"
                        title="Mirror"
                      >
                        <Icon name="camera" size={13} />
                      </button>
                    )}
                    {boring.settingsIconInNotch && (
                      <button
                        type="button"
                        className="nn-round"
                        onClick={() => void notchOpenSettings("notch")}
                        aria-label="Open Lantas settings"
                        title="Settings"
                      >
                        <Icon name="settings" size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={cx("nn-round", muted && "is-on")}
                      onClick={() => {
                        const next = !muted;
                        setMuted(next);
                        if (!next) sound("peek");
                      }}
                      aria-label={muted ? "Unmute notch sounds" : "Mute notch sounds"}
                      aria-pressed={muted}
                      title={muted ? "Unmute sounds" : "Mute sounds"}
                    >
                      <Icon name={muted ? "volumeOff" : "volume"} size={14} />
                    </button>
                  </div>
                </header>

                <div className="nn-pane-wrap">
                  {approval ? (
                    <NotchApprovalCard approval={approval} onDecide={decide} />
                  ) : ask ? (
                    <NotchQuestionCard request={ask} onAnswer={reply} />
                  ) : (
                  <AnimatePresence initial={false}>
                    <motion.div
                      key={tab}
                      className="nn-pane"
                      initial={{ opacity: 0, y: 9, scale: 0.995 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={
                        reduceMotion
                          ? { duration: 0.001 }
                          : {
                              opacity: { duration: 0.13 },
                              y: { type: "spring", stiffness: 520, damping: 40, mass: 0.7 },
                              scale: { duration: 0.18 },
                            }
                      }
                    >
                      {tab === "home" && (
                        <NotchCoucou
                          agents={agents}
                          selectedId={selectedId}
                          onSelect={setSelectedId}
                          settings={settings}
                          characters={characters}
                          mood={mood}
                          eye={eye}
                          reaction={answer}
                          onPoke={poke}
                          onOpenLantas={openLantas}
                          onOpenTab={(id) => setTab(id as TabId)}
                          sections={SECTIONS}
                        />
                      )}
                      {tab === "music" && (
                        <NotchHome
                          media={media}
                          mediaAt={mediaAt}
                          now={now}
                          timer={timer}
                          showTimer={showTimer}
                          running={running}
                          agendaItems={agenda?.items ?? []}
                          onStartTimer={startTimer}
                          onResetTimer={resetTimer}
                          onControl={(action) => void control(action)}
                          onSeek={(position) => void seek(position)}
                          onOpenAgents={() => setTab("agents")}
                          onOpenToday={() => setTab("today")}
                          onOpenMusic={openMusic}
                          lighting={boring.lightingEffect}
                          sliderColor={boring.sliderColor}
                        />
                      )}
                      {tab === "live" && <NotchLive />}
                      {tab === "today" && (
                        <NotchToday
                          agenda={agenda}
                          loading={agendaLoading}
                          now={now}
                          onRefresh={() => void loadAgenda()}
                          onOpenApp={openCalendar}
                        />
                      )}
                      {tab === "agents" && (
                        <NotchAgents
                          agents={agents}
                          running={running}
                          selectedId={selectedId}
                          onSelect={setSelectedId}
                          onOpenLantas={openLantas}
                          settings={settings}
                        />
                      )}
                      {tab === "shelf" && (
                        <NotchShelf
                          items={shelf}
                          native={native}
                          onDropFiles={addShelfFiles}
                          onDragStart={beginDrag}
                          onDragEnd={endDrag}
                          onAddFiles={() => void addShelfFromPicker()}
                          onAirDrop={airDropShelf}
                          onOpen={openShelf}
                          onReveal={revealShelf}
                          onQuickLook={quickLookShelf}
                          onRemove={(item) =>
                            setShelf((current) => current.filter((entry) => entry.id !== item.id))
                          }
                          onClear={() => setShelf([])}
                        />
                      )}
                      {tab === "data" && (
                        <NotchData
                          stats={stats}
                          system={systemInfo}
                          cpuHistory={cpuHistory}
                          volume={volume}
                          onVolume={onVolume}
                        />
                      )}
                      {tab === "widgets" && (
                        <NotchWidgets
                          widgets={widgets}
                          native={native}
                          loading={widgetsLoading}
                          error={widgetsError}
                          stats={stats}
                          system={systemInfo}
                          media={media}
                          agenda={agenda}
                          onRefresh={loadWidgets}
                          onOpenFolder={openWidgetsFolder}
                        />
                      )}
                      {tab === "mirror" && <NotchMirror />}
                      {tab === "connect" && (
                        <NotchConnect
                          settings={settings}
                          running={running}
                          onOpenSettings={(next) => void notchOpenSettings(next)}
                          onOpenView={(next) => void notchOpenView(next)}
                        />
                      )}
                    </motion.div>
                  </AnimatePresence>
                  )}
                </div>

              </motion.div>
            )}
          </AnimatePresence>

          {countdownShown && (
            <span className="nn-countdown" aria-hidden="true">
              <span style={{ width: `${(countdownLeft / countdownSpan) * 100}%` }} />
            </span>
          )}
        </motion.div>
      </motion.div>
      </div>

      {demo && sideChatDemo && (
        <div className="nc-side-demo" role="dialog" aria-label="Side chat">
          <NotchChat variant="window" onClose={() => setSideChatDemo(false)} />
        </div>
      )}

      <AnimatePresence>
        {flash && (
          <motion.div
            className="nn-toast"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
          >
            {flash}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {gulp && (
          <motion.div
            className="nn-gulp"
            initial={{ opacity: 1, y: 16, scale: 0.86 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -34, scale: 0.7 }}
            transition={{ duration: 0.42, ease: [0.32, 0.72, 0, 1] }}
          >
            <Icon name="file" size={11} />
            <span>{gulp}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function LiveWing({
  active,
  now,
  timer,
  showTimer,
  media,
  charging,
  battery,
  timerRemaining,
  showClock,
}: {
  active: boolean;
  now: Date;
  timer: NotchTimerState;
  showTimer: boolean;
  media: NotchMedia | null;
  charging: boolean;
  battery: number | null;
  timerRemaining: number;
  showClock: boolean;
}) {
  const timerActive =
    showTimer &&
    (timer.endsAt !== null || (timerRemaining > 0 && timerRemaining < timer.duration));
  if (!active) return showClock ? <span className="nn-clock">{formatClock(now)}</span> : null;
  if (timerActive) {
    return (
      <span className="nn-live-timer">
        <span className="nn-live-dot" />
        {formatDuration(timerRemaining)}
      </span>
    );
  }
  if (media?.playing) {
    return (
      <span className="nn-live-media">
        {media.artwork && (
          <img
            src={media.artwork}
            alt=""
            draggable={false}
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        )}
        <span className="nn-mini-eq" aria-hidden="true">
          {[0, 1, 2].map((bar) => (
            <span key={bar} style={{ animationDelay: `${bar * 120}ms` }} />
          ))}
        </span>
      </span>
    );
  }
  if (charging && battery != null) {
    return (
      <span className="nn-live-charge">
        <Icon name="bolt" size={11} />
        {battery}%
      </span>
    );
  }
  return showClock ? <span className="nn-clock">{formatClock(now)}</span> : null;
}
