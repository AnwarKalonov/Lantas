import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { enter, timing, useStill } from "./lib/motion";
import { runAppAction } from "./lib/appActions";
import { createAppControl } from "./lib/appControl";
import { aiDriving } from "./lib/el";
import { getComposio, listConnections } from "./lib/composio";
import { runToolLoop, taskWantsArtifact } from "./lib/agentRuntime";
import { DEMO, runDemoTurn } from "./lib/demo";
import { effectiveMcpServers, projectMcpDetails } from "./lib/mcp";
import { defaultRules, describeAction } from "./lib/permissions";
import { toolResource, type ToolCall, type ToolContext } from "./lib/tools";
import {
  applyBubbleEdits,
  composioBubble,
  notchStepInfo,
  type NotchApprovalBubble,
} from "./lib/notchApproval";
import { brandForTool } from "./lib/brands";
import { getElContext, readPage, setElContext } from "./lib/el";
import { consumeGoogleHash, getGoogleToken } from "./lib/google";
import {
  elScreenshot,
  inTauri,
  isMacDesktop,
  notchBoringApply,
  notchBridgePush,
  notchBubble,
  notchClearApproval,
  notchOpen,
  notchOpenPath,
  notchRevealPath,
  notchSetDone,
  notchSetEnabled,
  notchSetShortcut,
  notchTakeApprovalResponse,
  notchWriteApproval,
} from "./lib/native";
import { liveRoutes, openComputer, syncLiveConfig } from "./lib/liveSync";
import { resolveTaskModel } from "./lib/taskModels";
import {
  isSkyModel,
  looksLikeDesktopCommand,
  runSkyCommand,
  skyConfigured,
  skyPreferredModel,
  skyStartVoice,
  skyStopVoice,
  type SkyApprovalRequest,
} from "./lib/skyLive";

/** A Sky step that costs something becomes the same permission card as a tool. */
function skyApprovalCall(request: SkyApprovalRequest): ToolCall {
  return {
    name: "desktop",
    args: {
      action: "sky",
      ask: request.id,
      steps: request.steps,
      title: request.title,
      detail: request.detail,
      effect: request.kind,
    },
  };
}
/**
 * Runs one Lantas task for Sky (a GitHub download, a connected app, a terminal
 * command, showing files) with the same tools and model as the notch chat.
 */
async function runSkyLantasTask(
  settings: Settings,
  task: string,
  hooks: {
    onStepStart?: (id: string, label: string) => void;
    onStepDone?: (id: string, ok: boolean) => void;
    onShowcase?: (showcase: Showcase) => void;
  },
  approve: (call: ToolCall) => Promise<boolean>,
): Promise<string> {
  const controller = new AbortController();
  const result = await runNotchTurn(
    settings,
    [],
    task,
    controller.signal,
    {
      onText: () => undefined,
      onToolStart: (id, label, call) => {
        const info = call ? notchStepInfo(call.name, call.args) : null;
        hooks.onStepStart?.(id, info ? `${info.verb} ${info.target}`.trim() : label);
      },
      onToolDone: (id, outcome, state) => {
        hooks.onStepDone?.(id, state === "done");
        if (outcome.ok && outcome.showcase) hooks.onShowcase?.(outcome.showcase);
      },
      onNote: () => undefined,
    },
    "",
    { approve },
  );
  if (result.error) return `Failed: ${result.error}`;
  return result.reply.trim() || "Done.";
}

import { chooseHybridRoute, loadHybrid, pickScreenLasso, recordHybridResult } from "./lib/safety";
import { drawLassoOnScreen, playActivationFx } from "./lib/live/overlay";
import { setPointerPrefs } from "./lib/pointerPrefs";
import { instantAnswer } from "./lib/instant";
import { speakFromSettings, stopSpeaking as stopVoiceSpeaking } from "./lib/voice";
import { backToListening as voiceBackToListening, speakVoiceReply } from "./lib/voiceCall";
import { resolveAvatar } from "./lib/mascot";
import {
  NOTCH_BUS,
  agentsFromSessions,
  writeAgentSnapshot,
  type NotchAgent,
} from "./lib/notch";
import {
  newNotchId,
  progressNotchSnapshot,
  pushNotchChat,
  readDiskNotchChat,
  readLocalNotchChat,
  runNotchTurn,
  showcaseForNotch,
  takeNotchChatCancel,
  takeNotchChatRequest,
  type NotchChatMessage,
  type NotchChatSnapshot,
  type NotchChatStep,
} from "./lib/notchChat";
import { openCliInTerminal } from "./lib/terminal";
import { agentClick, agentEnter, agentScroll, agentType } from "./lib/browserAgent";
import {
  buildBrowserSystemPrompt,
  buildHistoryContext,
  buildSystemPrompt,
  parseImage,
} from "./lib/chat";
import { canSeeImages, isConfigured } from "./lib/providers";
import { applyThemeVars } from "./lib/themes";
import type { ChatTurn } from "./lib/providers";
import {
  chromeChatReply,
  chromeChatStatus,
  chromeSendRaw,
  chromeStatus,
  type ChromeCatalogProvider,
} from "./lib/chrome";
import { runBrowserTurn } from "./lib/browserTurn";
import {
  beginBrowserActivity,
  dismissBrowserActivity,
  finishBrowserActivity,
  updateBrowserActivity,
} from "./lib/browserActivity";
import { useStore } from "./lib/store";
import {
  acquireScreen,
  captureFrame,
  currentScreen,
  releaseScreen,
} from "./lib/screen";
import {
  addWorkspaceFolder,
  clearExtraWorkspaceFolders,
  deleteWorkspacePath,
  createProjectFolder,
  openWorkspaceFolder,
  readWorkspaceAt,
  readWorkspacePath,
  readWorkspaceWithExtras,
  watchWorkspaceTree,
  writeWorkspacePath,
} from "./lib/workspace";
import { looksLikePath } from "./lib/paths";
import { asksForTodoList, todosFromReply } from "./lib/todos";
import { playChime } from "./lib/chime";
import { gitStatus } from "./lib/git";
import { getLinkedRepo, publishLinkedRepo } from "./lib/githubFlow";
import { previewExtensionCandidate } from "./lib/previewExtensions";
import { recordAudit } from "./lib/audit";
import { askUser } from "./lib/userAsk";
import type { ChromeEvent } from "./lib/chrome";
import type {
  Todo,
  AgentId,
  Attachment,
  CompareSide,
  Message,
  Mode,
  Part,
  ProviderId,
  Session,
  Settings,
  Showcase,
  ViewId,
  WorkspaceFile,
} from "./lib/types";
import { cx, titleFrom, uid } from "./lib/util";
import { BrowserView } from "./components/BrowserView";
import { BrowserActivityDock } from "./components/BrowserActivityDock";
import { AgentQuestion } from "./components/AgentQuestion";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AssistantUiDemo } from "./components/AssistantUiDemo";
import { setEngineModel } from "./lib/browserSidecar";
import { CommandPalette } from "./components/CommandPalette";
import { CompareView } from "./components/CompareView";
import type { CompareSetupProps } from "./components/CompareSetup";
import { Workbench } from "./components/Workbench";
import {
  WORKBENCH_EVENT,
  openWorkbenchArtifact,
  openWorkbenchFile,
  rememberPendingWorkbenchOpen,
  sendSelectionToComposer,
} from "./lib/workbenchBus";
import { Home } from "./components/Home";
import {
  finishRun,
  loadRoutines,
  recoverInterruptedRuns,
  startRun,
  tickRoutines,
  type Routine,
} from "./lib/routines";
import { SessionView } from "./components/SessionView";
import { Onboarding } from "./components/Onboarding";
import { PermissionsSheet } from "./components/PermissionsSheet";
import { ApprovalCard } from "./components/ApprovalCard";
import {
  clearNotchApproval,
  publishNotchApproval,
  publishNotchDecision,
  serveAppControl,
  subscribeNotchDecisions,
  type NotchApproval,
} from "./lib/notchBridge";
import {
  normalizeSettingsTab,
  SettingsModal,
  type SettingsTab,
} from "./components/SettingsModal";
import { SkillsView } from "./components/SkillsView";
import { ClipboardView } from "./components/ClipboardView";
import { IntegrationsView } from "./components/IntegrationsView";
import { RoutinesView } from "./components/RoutinesView";
import { SafetyView } from "./components/SafetyView";
import { firstUserText, generateChatTitle, shouldAutoTitle } from "./lib/chatTitles";
import {
  findAction,
  isEditableTarget,
  loadKeybinds,
  subscribeKeybinds,
} from "./lib/keybinds";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { MiniBrowser, type MiniPreview } from "./components/MiniBrowser";
import { PROVIDERS, SLASH_COMMANDS } from "./lib/data";

const THEME_ORDER = ["dark", "light", "system"] as const;

/** Only configured providers are offered to the Chrome panel; the rest are shown as disconnected. */
function chromeCatalog(settings: Settings): ChromeCatalogProvider[] {
  return PROVIDERS.map((meta) => {
    const config = settings.providers[meta.id];
    return {
      id: meta.id,
      name: meta.name,
      configured: isConfigured(meta.id, config),
      models: Array.from(new Set([...config.models, ...meta.models])).filter(Boolean),
    };
  });
}

/** Commands that become an instruction instead of running in the shell. */
const PROMPT_COMMANDS: Record<string, string> = {
  "/init":
    "Read this repository and write a concise AGENTS.md: what the project does, how to install, run, test and lint it, the directory map, and the conventions a new contributor must follow. Show me the file before writing anything.",
  "/review":
    "Review my current changes like a senior engineer. List real defects (correctness, security, data loss, race conditions) with file:line, worst first. Skip style opinions. If nothing is wrong, say so plainly.",
  "/fix":
    "Find the failing thing, explain the cause in one or two sentences, then fix the cause with the smallest change. Re-run the relevant check and report what passed.",
  "/test":
    "Run the project's tests, read the failures, and fix the cause rather than the assertion. Report the command and its real output.",
  "/plan":
    "Do not edit files. Produce a plan: the goal, the files you will touch, the risks, the verification step, and the order of work. Wait for my go-ahead.",
  "/diff":
    "Show the diff of your last change, then explain each hunk in one line.",
  "/commit":
    "Commit the current changes with a short, specific message about why the change was made. Do not push.",
  "/explain":
    "Explain how this part of the codebase works, top-down, with the real file and line references. No speculation.",
};

const INTRO_SEEN_KEY = "lantas.intro.v130";

/**
 * The real query and the pages a finished browser step touched, for the
 * assistant-ui WebSearch card. Research notes list pages as "1. https://…";
 * a read result starts with "URL: …" and "Title: …". Old or unrelated steps
 * return null so they stay plain timeline rows.
 */
function browserWebInfo(
  args: Record<string, unknown>,
  outcome: { ok: boolean; content?: string; resource?: string },
): { query?: string; sources?: Array<{ title: string; url: string }> } | null {
  if (!outcome.ok) return null;
  const action = String(args.action ?? "").trim().toLowerCase();
  const content = String(outcome.content ?? "");
  const sources: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const add = (rawUrl: string, title?: string) => {
    const url = rawUrl.trim().replace(/[),.;]+$/, "");
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    let host = url;
    try {
      host = new URL(url).hostname.replace(/^www\./i, "");
    } catch {
      /* keep the raw URL */
    }
    sources.push({ title: (title || host).slice(0, 120), url });
  };
  if (["research", "browse", "deep_research", "search", "web_search"].includes(action)) {
    const query =
      String(args.query ?? args.q ?? args.url ?? args.target ?? "").trim() || "Web research";
    for (const line of content.split(/\n+/)) {
      const numbered = /^\s*\d+\.\s+(https?:\/\/\S+)/i.exec(line);
      if (numbered) add(numbered[1]);
    }
    if (!sources.length) {
      for (const match of content.matchAll(/https?:\/\/[^\s)\]>"']+/gi)) add(match[0]);
    }
    return { query, sources: sources.slice(0, 6) };
  }
  if (["read", "read_page", "fetch_url", "open", "open_url", "navigate"].includes(action)) {
    const target =
      String(args.url ?? args.target ?? args.link ?? args.query ?? "").trim() ||
      String(outcome.resource ?? "");
    const title = /^Title:\s*(.+)$/im.exec(content)?.[1]?.trim();
    const url =
      /^URL:\s*(https?:\/\/\S+)/im.exec(content)?.[1] ??
      (/^https?:\/\//i.test(target) ? target : "");
    if (url) add(url, title);
    if (sources.length) return { query: title || target || sources[0].url, sources };
  }
  return null;
}

export function App() {
  const still = useStill();
  const {
    state,
    activeSession,
    createSession,
    selectSession,
    deleteSession,
    renameSession,
    addProject,
    removeProject,
    addMcp,
    updateMcp,
    deleteMcp,
    addSkill,
    updateSkill,
    deleteSkill,
    addMessage,
    patchMessage,
    updateSession,
    setSettings,
    setMode,
    setBrowserUrl,
    setView,
    setWorkspace,
    patchWorkspaceFile,
    removeWorkspaceFile,
    stageChange,
    undo,
    redo,
    toggleSidebar,
    togglePanel,
    setPanelOpen,
    notify,
    toast,
  } = useStore();

  const [paletteOpen, setPaletteOpen] = useState(false);
  // Built-in assistant-ui demo chat: opens from ?demo=ui or the launcher.
  const [demoOpen, setDemoOpen] = useState(
    () => new URLSearchParams(window.location.search).get("demo") === "ui",
  );
  // The latest state, readable after an awaited routine turn. The interval
  // that fires routines and the runner both read through refs, so they keep
  // working without re-subscribing on every render.
  const stateRef = useRef(state);
  stateRef.current = state;

  // Context Capsule deep links: lantas://capsule?data=... or #capsule=...
  // Remember the link so the Safety page can show the permission preview card.
  useEffect(() => {
    const remember = (link: string) => {
      try {
        sessionStorage.setItem("lantas.pending.capsule", link);
      } catch {
        /* storage is optional */
      }
    };
    const onHash = () => {
      if (window.location.hash.startsWith("#capsule=")) {
        remember(window.location.href);
        setView("safety");
      }
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    let off: (() => void) | null = null;
    let cancelled = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("lantas:deep-link", (event) => {
          remember(event.payload);
          setView("safety");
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
  }, [setView]);

  const [routineRunning, setRoutineRunning] = useState<Record<string, boolean>>({});
  const activeRoutines = useRef<Set<string>>(new Set());
  /** ?onboarding=1 replays the first-run pages without clearing local data. */
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    // The demo opens straight on the home screen: no keys, no permissions tour.
    if (DEMO) return false;
    if (new URLSearchParams(window.location.search).get("onboarding") === "1") return true;
    if (!state.settings.onboardingDone) return true;
    // The new cinematic intro plays once for people who used an older build.
    try {
      return localStorage.getItem(INTRO_SEEN_KEY) !== "1";
    } catch {
      return false;
    }
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [helpOpen, setHelpOpen] = useState(false);
  /** A page the agent opened beside the current surface, not in a new tab. */
  const [miniPreview, setMiniPreview] = useState<MiniPreview | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  /** The setup card is showing; the chat itself has not changed. */
  const [compareArmed, setCompareArmed] = useState(false);
  const [compareStart, setCompareStart] = useState<{
    sides: [CompareSide, CompareSide];
    question: string;
    mode: "answer" | "sandbox";
  } | null>(null);
  const compareSeed = useMemo(() => {
    const lastUser = activeSession?.messages.filter((message) => message.role === "user").at(-1);
    const text = lastUser?.parts.find((part) => part.kind === "text");
    return text && text.kind === "text" ? text.text.slice(0, 4_000) : "";
  }, [activeSession]);
  const [pendingAction, setPendingAction] = useState<{
    message: string;
    apply: () => void;
    sessionId: string;
  } | null>(null);
  /** A follow-up typed while Lantas is working. It sends when the turn ends. */
  const [queuedSend, setQueuedSend] = useState<{
    sessionId: string;
    text: string;
    attachments: Attachment[];
  } | null>(null);
  const [approval, setApproval] = useState<{
    call: ToolCall;
    resource: string;
    label: string;
    /** Set when the request comes from a chat turn, so the card sits in the thread. */
    sessionId?: string;
    messageId?: string;
  } | null>(null);
  const approvalResolve = useRef<((allowed: boolean) => void) | null>(null);
  /** Where the inline permission card lives, so the answer marks it settled. */
  const approvalPartRef = useRef(
    new Map<string, { sessionId: string; messageId: string; partId: string }>(),
  );
  /** The request mirrored in the notch, so its card comes down with this one. */
  const approvalIdRef = useRef<string | null>(null);
  const approvalRef = useRef(approval);
  approvalRef.current = approval;
  /** The pending approval card for the notch, if the notch is showing it now. */
  const notchApprovalRef = useRef<{
    id: string;
    request: NotchApproval;
    bubble: NotchApprovalBubble | null;
    label: string;
  } | null>(null);
  /** The card's payload whatever surface shows it, so focus can move it. */
  const pendingApprovalRef = useRef<{
    id: string;
    request: NotchApproval;
    bubble: NotchApprovalBubble | null;
    label: string;
  } | null>(null);
  /** Lets code defined before requestApproval (Sky voice) ask for approval. */
  const requestApprovalRef = useRef<
    ((call: ToolCall, resource: string) => Promise<boolean>) | null
  >(null);
  const allowedRulesRef = useRef(state.settings.allowedRules ?? []);
  allowedRulesRef.current = state.settings.allowedRules ?? [];
  /** Actions allowed for the rest of this turn, before settings round-trip. */
  const autoAllowed = useRef(new Set<string>());
  /** Minutes the agent had been working when the continue prompt opened. */
  const [limitAsk, setLimitAsk] = useState<number | null>(null);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const limitResolve = useRef<((more: boolean) => void) | null>(null);
  /**
   * A long task runs first and asks later: five minutes in, then ten, then
   * twenty. The prompt was tied to six tool rounds, which interrupted work
   * that was only a minute old.
   */
  const limitClock = useRef<{ start: number; next: number } | null>(null);
  const runs = useRef<Record<string, AbortController>>({});

  const streaming = Boolean(activeSession?.messages.at(-1)?.streaming);

  const openSettings = useCallback((tab: SettingsTab = "general") => {
    setSettingsTab(normalizeSettingsTab(tab));
    setSettingsOpen(true);
  }, []);

  // Shared app control: the assistant can manage chats, projects, permissions,
  // settings and MCP servers from the main chat and from the notch.
  const appControl = useMemo(
    () =>
      createAppControl({
        state: () => {
          const live = stateRef.current;
          return {
            sessions: live.sessions,
            projects: live.projects,
            settings: live.settings,
            mcpServers: live.mcpServers,
            skills: live.skills,
            activeId: live.activeId,
          };
        },
        deleteSession,
        renameSession,
        selectSession,
        removeProject,
        addProject,
        updateSession,
        setSettings,
        addMcp,
        updateMcp,
        deleteMcp,
        addSkill,
        updateSkill,
        deleteSkill,
        newChat: (title) => {
          const live = stateRef.current;
          return createSession(
            live.settings.defaultAgent,
            live.settings.defaultProvider,
            live.settings.defaultModel,
            title ? { title } : undefined,
          );
        },
        createProjectFolder: (name, parent) => createProjectFolder(name, parent),
        projectOpened: async (root, name) => {
          const next = await readWorkspaceAt(root).catch(() => null);
          setWorkspace(name, next?.files ?? [], root);
          const live = stateRef.current;
          if (live.activeId) {
            updateSession(live.activeId, (session) => ({ ...session, project: root }));
          }
          setSettings({ fileAccess: true, terminalAccess: true });
        },
        openSettings: (tab) => openSettings(tab as never),
      }),
    [
      deleteSession,
      renameSession,
      selectSession,
      removeProject,
      addProject,
      updateSession,
      setSettings,
      addMcp,
      updateMcp,
      deleteMcp,
      addSkill,
      updateSkill,
      deleteSkill,
      createSession,
      setWorkspace,
      openSettings,
    ],
  );
  const appControlRef = useRef(appControl);
  appControlRef.current = appControl;
  // The side chat is a separate webview: app actions it asks for (install a
  // skill, connect an MCP server, manage chats) run here on the real store.
  useEffect(
    () => serveAppControl((action, params) => appControlRef.current(action, params, null)),
    [],
  );
  // The notch thread lives here as well as on disk, so the main chat can hand
  // a computer command to the notch (Sky) and stream the same exchange in both
  // places, and Sky voice can update the notch thread directly.
  const notchSnapshotRef = useRef<NotchChatSnapshot | null>(null);

  // The first run shows the onboarding pages, which grant and test the macOS
  // permissions. The older consent sheet only appears after that, and never
  // on top of the onboarding.
  useEffect(() => {
    if (!DEMO && state.settings.onboardingDone && !state.settings.permissionsReviewed) {
      setPermissionsOpen(true);
    }
  }, [state.settings.onboardingDone, state.settings.permissionsReviewed]);

  const finishOnboarding = useCallback(
    (passed: Record<"screen" | "accessibility" | "microphone" | "speech", boolean>) => {
      setOnboardingOpen(false);
      try {
        localStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {
        /* private mode: the tour just shows again next launch */
      }
      setSettings({
        onboardingDone: true,
        permissionsReviewed: true,
        // Skipping a permission keeps the current setting; granting one turns
        // it on. Files and commands are chosen on the same page.
        screenAccess: passed.screen || state.settings.screenAccess,
        computerControl: passed.accessibility || state.settings.computerControl,
      });
    },
    [setSettings, state.settings.computerControl, state.settings.screenAccess],
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const resolved =
        state.settings.theme === "system"
          ? query.matches
            ? "light"
            : "dark"
          : state.settings.theme;
      document.documentElement.dataset.theme = resolved;
      // A custom theme or UI look writes its tokens on <html>; clearing them
      // removes the inline variables so the built-in themes show again.
      applyThemeVars(resolved, state.settings.themePack ?? null, state.settings.ui ?? {});
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [state.settings.theme, state.settings.themePack, state.settings.ui]);

  useEffect(() => {
    document.documentElement.classList.toggle("reduce-motion", state.settings.reduceMotion);
  }, [state.settings.reduceMotion]);

  // Accent ink, chat text size, and the Lantas Live sync file follow settings.
  useEffect(() => {
    document.documentElement.dataset.accent = state.settings.accent || "mono";
    document.documentElement.dataset.chatSize = state.settings.chatSize || "default";
    void syncLiveConfig(state.settings);
  }, [state.settings]);

  // Reopen the project from the last session. Only the path is persisted, so
  // the tree is always read fresh from disk.
  // The watcher callback is long-lived; read the latest files through a ref so
  // it can tell an external edit from the agent's own write.
  const workspaceRef = useRef(state.workspace);
  workspaceRef.current = state.workspace;
  const restoredRoot = useRef("");
  useEffect(() => {
    if (!inTauri() || !state.workspaceRoot || state.workspace.length > 0) return;
    if (restoredRoot.current === state.workspaceRoot) return;
    restoredRoot.current = state.workspaceRoot;
    void readWorkspaceWithExtras(state.workspaceRoot)
      .then((next) => {
        if (next) setWorkspace(next.name, next.files, next.root);
        else notify(`Could not reopen ${state.workspaceRoot}`, "error");
      })
      .catch((error) =>
        notify(
          `Could not reopen ${state.workspaceRoot}: ${
            error instanceof Error ? error.message : String(error)
          }`,
          "error",
        ),
      );
  }, [notify, setWorkspace, state.workspace.length, state.workspaceRoot]);

  // External edits (VS Code, git checkout) would otherwise leave the agent
  // reading a stale copy of the file.
  useEffect(() => {
    if (!inTauri() || !state.workspaceRoot) return;
    let alive = true;
    let unwatch: (() => void) | null = null;
    void watchWorkspaceTree(
      state.workspaceRoot,
      (path, text) => {
        const current = workspaceRef.current.find((file) => file.path === path);
        if (current?.text === text) return;
        patchWorkspaceFile(path, text);
        notify(`File changed on disk: ${path}`);
      },
      (path) => {
        removeWorkspaceFile(path);
        notify(`Removed on disk: ${path}`);
      },
    )
      .then((stop) => {
        if (alive) unwatch = stop;
        else stop();
      })
      .catch((error) => {
        if (alive) {
          notify(
            `Could not watch the workspace: ${
              error instanceof Error ? error.message : String(error)
            }`,
            "error",
          );
        }
      });
    return () => {
      alive = false;
      unwatch?.();
    };
    // The callback reads the live file list through workspaceRef, so a change
    // in the number of files must not tear down and restart the watcher.
  }, [notify, patchWorkspaceFile, removeWorkspaceFile, state.workspaceRoot]);

  useEffect(() => () => {
    Object.values(runs.current).forEach((controller) => controller.abort());
  }, []);

  const settingsRef = useRef(state.settings);
  useEffect(() => {
    settingsRef.current = state.settings;
  }, [state.settings]);

  // Push the model catalog to the Chrome side panel. The panel asks for it on
  // open; the timer covers a panel that opens while the list is changing.
  useEffect(() => {
    if (!inTauri()) return;
    const publish = () => {
      void chromeSendRaw({
        type: "catalog",
        catalog: chromeCatalog(settingsRef.current),
      });
    };
    publish();
    const timer = window.setInterval(() => {
      if (!document.hidden) publish();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [state.settings.providers, state.settings.defaultProvider, state.settings.defaultModel]);

  // The Chrome side panel runs a real browser tool loop, like the coding agent.
  useEffect(() => {
    if (!inTauri()) return;

    const seen = new Set<string>();
    const histories = new Map<string, ChatTurn[]>();
    let lastCatalogPush = 0;

    const publishCatalog = () => {
      void chromeSendRaw({
        type: "catalog",
        catalog: chromeCatalog(settingsRef.current),
      });
    };

    const answer = async (
      chatId: string,
      prompt: string,
      page: Parameters<typeof runBrowserTurn>[0]["page"],
      elements: Parameters<typeof runBrowserTurn>[0]["elements"],
      providerId: string,
      modelId: string,
      mode: "ask" | "act",
    ) => {
      const settings = settingsRef.current;
      const requested = PROVIDERS.find((item) => item.id === providerId);
      const configured = requested
        ? isConfigured(requested.id, settings.providers[requested.id])
        : false;
      const browserChoice = resolveTaskModel(settings, "browser");
      const browserConfig = settings.providers[browserChoice.provider];
      const browserReady = isConfigured(browserChoice.provider, browserConfig);
      const provider =
        configured && requested
          ? requested.id
          : browserReady
            ? browserChoice.provider
            : settings.defaultProvider;
      const config = settings.providers[provider];
      const model =
        configured && requested && modelId
          ? modelId
          : provider === browserChoice.provider
            ? browserChoice.model
            : settings.defaultModel;

      if (!isConfigured(provider, config)) {
        await chromeChatReply(
          chatId,
          "Connect a provider in Lantas → Settings → Providers, then ask again.",
        );
        return;
      }

      await chromeChatStatus(
        chatId,
        mode === "act" ? "Reading this tab" : "Reading this tab, staying read-only",
      );

      const controller = new AbortController();
      const result = await runBrowserTurn({
        provider,
        config,
        model,
        prompt,
        page,
        elements,
        mode,
        history: histories.get(chatId) ?? [],
        signal: controller.signal,
        onStatus: (text) => {
          void chromeChatStatus(chatId, text);
        },
      });

      if (result.error) {
        await chromeChatReply(chatId, `That request failed. ${result.error.slice(0, 240)}`);
        return;
      }

      histories.set(chatId, result.history);
      const note =
        mode === "act" && result.tools > 0
          ? `${result.tools} browser step${result.tools === 1 ? "" : "s"} in this tab`
          : undefined;
      const text =
        result.text || (result.tools > 0 ? "Done. Nothing else was needed." : "No answer came back.");
      await chromeChatReply(chatId, text, note);
    };

    const tick = async () => {
      const status = await chromeStatus();
      for (const event of status.events) {
        if (event.type === "catalog_request") {
          if (Date.now() - lastCatalogPush < 2500) continue;
          lastCatalogPush = Date.now();
          publishCatalog();
          continue;
        }
        if (event.type !== "chat" || !event.id || seen.has(event.id)) continue;
        seen.add(event.id);
        publishCatalog();
        void answer(
          event.id,
          event.text ?? "",
          event.page ?? null,
          event.elements ?? null,
          String(event.provider ?? ""),
          String(event.model ?? ""),
          event.mode === "ask" ? "ask" : "act",
        );
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      if (!document.hidden) void tick();
    }, 800);
    return () => window.clearInterval(timer);
  }, []);

  // One Computer button, one result: Lantas Live opens (or comes forward) with
  // the same model and key this window uses. There is no separate cursor mode.
  const openComputerNow = useCallback(async () => {
    if (!inTauri()) {
      notify("Lantas Live opens in the desktop app");
      return;
    }
    const opened = await openComputer(
      state.settings,
      activeSession ? { provider: activeSession.provider, model: activeSession.model } : undefined,
    );
    notify(opened ? "Lantas Live is open" : "Could not open Lantas Live", opened ? undefined : "error");
  }, [activeSession, notify, state.settings]);

  const openComputerRef = useRef<() => void>(() => {});
  useEffect(() => {
    openComputerRef.current = () => {
      void openComputerNow();
    };
  }, [openComputerNow]);

  // A toggle or Start press in the notch Lantas tab asks the app to change
  // computer control or launch Lantas Live. Polling a tiny request file keeps
  // the buttons working even when the notch helper is the only visible window.
  useEffect(() => {
    if (!isMacDesktop()) return;
    let stopped = false;
    let timer = 0;
    // Sky voice (OpenSky's Gemini Live pipeline in the notch). The notch mic
    // button writes sky-request.json; transcripts, steps and replies stream
    // into the notch thread while the session runs.
    const startVoice = (settings: typeof stateRef.current.settings) => {
      const base = notchSnapshotRef.current ?? readLocalNotchChat();
      const userId = newNotchId("u");
      const assistantId = newNotchId("a");
      const publish = (next: NotchChatSnapshot) => {
        notchSnapshotRef.current = next;
        void pushNotchChat(next);
      };
      const liveModel = skyPreferredModel(settings);
      let current: NotchChatSnapshot = {
        ...base,
        messages: [
          ...base.messages,
          { id: userId, role: "user" as const, text: "" },
          { id: assistantId, role: "assistant" as const, text: "", steps: [] },
        ].slice(-40),
        streaming: true,
        voice: true,
        done: null,
        showcase: null,
        error: "",
        model: liveModel,
        provider: "google",
        updatedAt: Date.now(),
      };
      publish(current);
      const patchSky = (
        change: (message: NotchChatMessage) => NotchChatMessage,
        streaming = true,
        error = "",
        voice = true,
      ) => {
        current = {
          ...current,
          messages: current.messages.map((message) =>
            message.id === assistantId ? change(message) : message,
          ),
          streaming,
          voice,
          error,
          updatedAt: Date.now(),
        };
        publish(current);
      };
      void skyStartVoice(settings, {
        onApprove: (request) =>
          requestApprovalRef.current
            ? requestApprovalRef.current(skyApprovalCall(request), request.resource)
            : Promise.resolve(false),
        onTask: (task) =>
          runSkyLantasTask(
            settings,
            task,
            {
              onStepStart: (id, label) =>
                patchSky((message) => ({
                  ...message,
                  steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
                })),
              onStepDone: (id, ok) =>
                patchSky((message) => ({
                  ...message,
                  steps: (message.steps ?? []).map((step) =>
                    step.id === id ? { ...step, state: ok ? ("done" as const) : ("error" as const) } : step,
                  ),
                })),
              onShowcase: (raw) => {
                const showcase = showcaseForNotch(raw);
                if (!showcase) return;
                current = { ...current, showcase, updatedAt: Date.now() };
                publish(current);
              },
            },
            (call) =>
              requestApprovalRef.current
                ? requestApprovalRef.current(call, toolResource(call))
                : Promise.resolve(false),
          ),
        onHeard: (text) => {
          current = {
            ...current,
            messages: current.messages.map((message) =>
              message.id === userId ? { ...message, text } : message,
            ),
            updatedAt: Date.now(),
          };
          publish(current);
        },
        onReply: (delta) => patchSky((message) => ({ ...message, text: message.text + delta })),
        onStepStart: (id, label) =>
          patchSky((message) => ({
            ...message,
            steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
          })),
        onStepDone: (id, _label, ok) =>
          patchSky((message) => ({
            ...message,
            steps: (message.steps ?? []).map((step) =>
              step.id === id ? { ...step, state: ok ? ("done" as const) : ("error" as const) } : step,
            ),
          })),
        onTurnDone: () =>
          patchSky((message) => ({
            ...message,
            steps: (message.steps ?? []).map((step) =>
              step.state === "run" ? { ...step, state: "done" as const } : step,
            ),
          })),
        onError: (message) =>
          patchSky(
            (entry) => ({
              ...entry,
              steps: (entry.steps ?? []).map((step) =>
                step.state === "run" ? { ...step, state: "error" as const } : step,
              ),
            }),
            false,
            message,
            false,
          ),
        onPhase: (phase) => {
          if (phase === "off") {
            patchSky(
              (entry) => ({
                ...entry,
                steps: (entry.steps ?? []).map((step) =>
                  step.state === "run" ? { ...step, state: "done" as const } : step,
                ),
              }),
              false,
              "",
              false,
            );
            if (!current.error) {
              // The collapsed bar shows “Done” when the voice session ends.
              current = { ...current, done: { text: "Done", at: Date.now() }, updatedAt: Date.now() };
              publish(current);
            }
          }
        },
      }, liveModel).catch((error) => {
        patchSky(
          (entry) => entry,
          false,
          error instanceof Error ? error.message : String(error),
          false,
        );
      });
    };
    const tick = async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const modelRequest = await invoke<{ provider?: string; model?: string } | null>(
          "notch_take_model_request",
        );
        if (!stopped && modelRequest && typeof modelRequest.model === "string" && modelRequest.model) {
          const provider = modelRequest.provider as ProviderId | undefined;
          setSettings(
            provider
              ? { defaultProvider: provider, defaultModel: modelRequest.model }
              : { defaultModel: modelRequest.model },
          );
          notify(`Model: ${modelRequest.model}`);
        }
        const skyRequest = await invoke<string | null>("notch_take_sky_request");
        if (!stopped && skyRequest) {
          if (skyRequest === "start") {
            startVoice(stateRef.current.settings);
          } else {
            skyStopVoice();
          }
        }
        const requested = await invoke<boolean | null>("notch_take_control_request");
        if (stopped || requested === null || requested === undefined) return;
        if (requested) {
          setSettings({ computerControl: true });
          void openComputerRef.current?.();
        } else {
          setSettings({ computerControl: false });
          notify("Computer control off");
        }
      } catch {
        /* request file unavailable */
      }
    };
    timer = window.setInterval(() => {
      if (!document.hidden) void tick();
    }, 900);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [notify, setSettings]);

  // Notch chat bridge. The notch helper writes a message to chat.request and
  // reads the thread from chat.json. This window runs each message through the
  // same agent loop, model and tools as Chat, so the notch can do everything
  // Lantas can do, and it works even when Lantas Live is closed.
  useEffect(() => {
    if (!isMacDesktop()) return;
    if (new URLSearchParams(window.location.search).get("notch") === "chat") return;
    let stopped = false;
    let running = false;
    let controller: AbortController | null = null;
    let snapshot: NotchChatSnapshot = notchSnapshotRef.current ?? readLocalNotchChat();
    notchSnapshotRef.current = snapshot;
    const pending: string[] = [];
    const publish = (next: NotchChatSnapshot) => {
      snapshot = next;
      notchSnapshotRef.current = next;
      void pushNotchChat(next);
    };

    // After a relaunch the main window keeps the thread in local storage. If
    // that is empty, the copy on disk is the last notch conversation.
    void readDiskNotchChat().then((disk) => {
      if (stopped || running || !disk || disk.messages.length === 0) return;
      if (snapshot.messages.length === 0 || disk.updatedAt > snapshot.updatedAt) {
        publish({ ...disk, streaming: false, error: "", updatedAt: Date.now() });
      }
    });

    const runOne = async (text: string) => {
      if (stopped) return;
      if (running) {
        pending.push(text);
        return;
      }
      running = true;
      const settings = stateRef.current.settings;
      const choice = resolveTaskModel(settings, "notch");
      const skyModel = isSkyModel(choice.model) ? choice.model : skyPreferredModel(settings);
      const history = snapshot.messages.slice(-12);
      const userId = newNotchId("u");
      const assistantId = newNotchId("a");
      publish({
        ...snapshot,
        messages: [
          ...snapshot.messages,
          { id: userId, role: "user" as const, text },
          { id: assistantId, role: "assistant" as const, text: "", steps: [] },
        ].slice(-40),
        streaming: true,
        done: null,
        showcase: null,
        error: "",
        model: choice.model,
        provider: choice.provider,
        updatedAt: Date.now(),
      });
      const activeController = new AbortController();
      controller = activeController;
      const patch = (
        change: (message: NotchChatMessage) => NotchChatMessage,
        streaming = true,
        error = "",
      ) => {
        publish({
          ...snapshot,
          messages: snapshot.messages.map((message) =>
            message.id === assistantId ? change(message) : message,
          ),
          streaming,
          error,
          model: choice.model,
          provider: choice.provider,
          updatedAt: Date.now(),
        });
      };
      const attachShowcase = (raw: Showcase) => {
        const showcase = showcaseForNotch(raw);
        if (!showcase) return;
        snapshot = { ...snapshot, showcase, updatedAt: Date.now() };
        notchSnapshotRef.current = snapshot;
        void pushNotchChat(snapshot);
        patch((message) => ({ ...message, showcase }));
      };
      let buffer = "";
      let flushTimer = 0;
      const flush = () => {
        if (flushTimer) {
          window.clearTimeout(flushTimer);
          flushTimer = 0;
        }
        if (!buffer) return;
        const piece = buffer;
        buffer = "";
        patch((message) => ({ ...message, text: message.text + piece }));
      };
      let result = { reply: "", error: "" };
      try {
        if (skyConfigured(settings) && (looksLikeDesktopCommand(text) || isSkyModel(choice.model))) {
          // OpenSky's Gemini Live pipeline (Sky) runs typed desktop commands
          // and every turn on a Gemini Live model.
          result = await runSkyCommand(
            settings,
            text,
            {
              onApprove: (request) =>
                requestApprovalRef.current
                  ? requestApprovalRef.current(skyApprovalCall(request), request.resource)
                  : Promise.resolve(false),
              onTask: (task) =>
                runSkyLantasTask(
                  settings,
                  task,
                  {
                    onStepStart: (id, label) => {
                      flush();
                      patch((message) => ({
                        ...message,
                        steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
                      }));
                    },
                    onStepDone: (id, ok) => {
                      flush();
                      patch((message) => ({
                        ...message,
                        steps: (message.steps ?? []).map((step) =>
                          step.id === id ? { ...step, state: ok ? ("done" as const) : ("error" as const) } : step,
                        ),
                      }));
                    },
                    onShowcase: (raw) => attachShowcase(raw),
                  },
                  (call) =>
                    requestApprovalRef.current
                      ? requestApprovalRef.current(call, toolResource(call))
                      : Promise.resolve(false),
                ),
              onReply: (delta) => {
                buffer += delta;
                if (!flushTimer) flushTimer = window.setTimeout(flush, 110);
              },
              onStepStart: (id, label) => {
                flush();
                patch((message) => ({
                  ...message,
                  steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
                }));
              },
              onStepDone: (id, _label, ok) => {
                flush();
                patch((message) => ({
                  ...message,
                  steps: (message.steps ?? []).map((step) =>
                    step.id === id
                      ? { ...step, state: ok ? ("done" as const) : ("error" as const) }
                      : step,
                  ),
                }));
              },
            },
            activeController.signal,
            skyModel,
          );
        } else {
          result = await runNotchTurn(settings, history, text, activeController.signal, {
            onText: (delta) => {
              buffer += delta;
              if (!flushTimer) flushTimer = window.setTimeout(flush, 110);
            },
            onToolStart: (id, label, call) => {
              flush();
              const info = call ? notchStepInfo(call.name, call.args) : null;
              patch((message) => ({
                ...message,
                steps: [
                  ...(message.steps ?? []),
                  {
                    id,
                    label,
                    state: "run" as const,
                    ...(info?.verb ? { verb: info.verb } : {}),
                    ...(info?.target ? { target: info.target } : {}),
                    ...(info?.app ? { app: info.app } : {}),
                    ...(info?.symbol ? { symbol: info.symbol } : {}),
                  },
                ].slice(-12),
              }));
            },
            onToolDone: (id, outcome, state) => {
              flush();
              patch((message) => ({
                ...message,
                steps: (message.steps ?? []).map((step) =>
                  step.id === id ? { ...step, state } : step,
                ),
                ...(outcome.showcase
                  ? { showcase: showcaseForNotch(outcome.showcase) ?? message.showcase }
                  : {}),
              }));
              if (outcome.ok && outcome.showcase) attachShowcase(outcome.showcase);
            },
            onNote: () => undefined,
            onSavedToDownloads: (label) => notify(label),
          },
          "",
          {
            appControl: (action, params) => appControlRef.current(action, params, null),
            updateSettings: (patch) => setSettings(patch as never),
            openSettings: (tab) => openSettings(tab as never),
            skills: stateRef.current.skills,
            mcpServers: effectiveMcpServers(
              stateRef.current.mcpServers,
              stateRef.current.workspace,
            ),
            approve: (call) =>
              requestApprovalRef.current
                ? requestApprovalRef.current(call, toolResource(call))
                : Promise.resolve(false),
          },
        );
        }
      } catch (error) {
        result = { reply: "", error: error instanceof Error ? error.message : String(error) };
      }
      if (stopped) return;
      flush();
      const aborted = activeController.signal.aborted;
      const failed = aborted ? "" : result.error;
      const current = snapshot.messages.find((message) => message.id === assistantId);
      const hasContent =
        Boolean(current?.text.trim()) || (current?.steps?.length ?? 0) > 0;
      const finalText = aborted
        ? current?.text || "Stopped."
        : current?.text || (failed ? "" : hasContent ? "" : "Done.");
      patch(
        (message) => ({
          ...message,
          text: finalText,
          steps: message.steps?.map((step) =>
            step.state === "run" ? { ...step, state: failed ? ("error" as const) : ("done" as const) } : step,
          ),
        }),
        false,
        failed,
      );
      if (!failed && !aborted) {
        // The collapsed notch says “Done” in place of a separate notification.
        snapshot = { ...snapshot, done: { text: "Done", at: Date.now() }, updatedAt: Date.now() };
        notchSnapshotRef.current = snapshot;
        void pushNotchChat(snapshot);
      }
      controller = null;
      running = false;
      const next = pending.shift();
      if (next) void runOne(next);
    };

    const tick = async () => {
      if (stopped) return;
      if (await takeNotchChatCancel()) controller?.abort();
      const text = await takeNotchChatRequest();
      if (text) void runOne(text);
    };
    const timer = window.setInterval(() => void tick(), 450);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      controller?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lantas Live cannot load the on-device Kokoro model itself, so it writes a
  // small speak.request file. This window speaks it with the bundled Kokoro
  // voice and writes speak.done so Lantas Live knows when the sentence ended.
  useEffect(() => {
    if (!isMacDesktop()) return;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        // A stop or barge-in in Lantas Live interrupts the on-device voice
        // even while this window is still playing a sentence.
        if (await invoke<boolean>("live_take_speak_cancel")) {
          stopVoiceSpeaking();
          if (!busy) await invoke("live_speak_done", { id: "", ok: false }).catch(() => undefined);
        }
      } catch {
        /* cancel file unavailable */
      }
      if (busy || stopped) return;
      busy = true;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const request = await invoke<{
          id?: string;
          text?: string;
          voice?: string;
          rate?: number;
        } | null>("live_take_speak_request");
        if (!request || typeof request.text !== "string" || stopped) return;
        const id = String(request.id ?? "");
        const voice = state.settings.voice;
        const liveVoice = state.settings.live;
        // Lantas Live uses Kokoro, a custom OpenAI-compatible voice, or the
        // system voice. Custom voices are spoken by this window.
        const engine =
          liveVoice?.voiceEngine === "custom" && (voice.customVoices?.length ?? 0) > 0
            ? "custom"
            : liveVoice?.voiceEngine === "custom"
              ? voice.engine
              : "kokoro";
        let ok = false;
        try {
          ok = await speakFromSettings(request.text, {
            ...voice,
            engine,
            kokoroVoice: request.voice || liveVoice?.kokoroVoice || voice.kokoroVoice || "af_heart",
            rate: typeof request.rate === "number" ? request.rate : voice.rate,
          });
        } catch {
          ok = false;
        }
        await invoke("live_speak_done", { id, ok: Boolean(ok) }).catch(() => undefined);
      } catch {
        /* no request file or no Tauri bridge */
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 140);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [state.settings.voice, state.settings.live]);

  // The notch asks the main window to open a settings tab or a view, so it
  // never has to grow a second copy of those screens.
  useEffect(() => {
    if (!inTauri()) return;
    let release: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        Promise.all([
          listen<string>("lantas:open-settings", (event) => {
            openSettings(normalizeSettingsTab(String(event.payload ?? "general")));
          }),
          listen<string>("lantas:open-view", (event) => {
            const next = String(event.payload ?? "") as ViewId;
            const known: ViewId[] = ["chats", "routines", "skills", "integrations", "clipboard", "safety"];
            if (known.includes(next)) setMode("chat");
            if (known.includes(next)) setView(next);
          }),
          listen<string>("lantas:open-browser", (event) => {
            const url = String(event.payload ?? "");
            if (!url) return;
            setBrowserUrl(url);
            setMode("browser");
          }),
          listen("lantas:new-thread", () => {
            createSession();
          }),
        ]),
      )
      .then((unlisten) => {
        release = () => unlisten.forEach((off) => off());
        // A settings request that arrived before this page was listening (the
        // notch gear opened Lantas from cold) is waiting for us.
        return import("@tauri-apps/api/core").then(({ invoke }) =>
          invoke<string | null>("notch_take_settings_request").then((pending) => {
            if (pending) openSettings(normalizeSettingsTab(pending));
          }),
        );
      })
      .catch(() => undefined);
    return () => release?.();
  }, [openSettings, setView, createSession, setMode, setBrowserUrl]);

  // The liquid site bubble asks the app to open a link in Lantas Browser.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const url = (event as CustomEvent<{ url?: string }>).detail?.url;
      if (!url) return;
      setBrowserUrl(url);
      setMode("browser");
    };
    window.addEventListener("lantas:open-browser", onOpen);
    return () => window.removeEventListener("lantas:open-browser", onOpen);
  }, [setBrowserUrl, setMode]);

  // Keybind edits reach Lantas Live at once.
  useEffect(
    () =>
      subscribeKeybinds(() => {
        void syncLiveConfig(stateRef.current.settings);
      }),
    [],
  );

  // The user circles something on screen with Ctrl+Alt+D, the Draw button or
  // the assistant's screen lasso action. The loop becomes quoted context in the
  // composer so the next message knows exactly which area is meant.
  const handleDrawAround = useCallback(async () => {
    const picked = await pickScreenLasso("Draw a loop around what you mean, then release.");
    if (!picked) return;
    setView("chats");
    setMode("chat");
    if (!activeSession) createSession();
    await playActivationFx({ kind: "draw" });
    await drawLassoOnScreen(picked.points);
    const [fx, fy, fw, fh] = picked.fractions;
    const text = `The user drew a loop on the screen around this area (fractions of the display, top-left origin): x=${fx.toFixed(3)}, y=${fy.toFixed(3)}, width=${fw.toFixed(3)}, height=${fh.toFixed(3)}. In screen pixels: left=${Math.round(picked.region.x)}, top=${Math.round(picked.region.y)}, width=${Math.round(picked.region.width)}, height=${Math.round(picked.region.height)}. This loop is the target. Use the screen tool to look, then act on what is inside the loop.`;
    window.setTimeout(() => {
      sendSelectionToComposer({ text, source: "Screen loop", label: "Area the user circled" });
    }, 140);
    notify("Circled area added to your message");
  }, [activeSession, createSession, notify, setMode, setView]);

  const drawAroundRef = useRef<() => void>(() => {});
  drawAroundRef.current = () => {
    void handleDrawAround();
  };

  useEffect(() => {
    setPointerPrefs({
      controlPointer: state.settings.controlPointer,
      activationFx: state.settings.activationFx,
    });
  }, [state.settings.controlPointer, state.settings.activationFx]);

  useEffect(() => {
    if (!inTauri()) return;
    let cancelled = false;
    const offs: Array<() => void> = [];
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        Promise.all([
          listen("lantas:wake-heartbeat", () => {
            if (stateRef.current.settings.activationFx === false) return;
            void playActivationFx({ kind: "wake" });
          }),
          listen("lantas:draw-around", () => drawAroundRef.current()),
        ]),
      )
      .then((unlisten) => {
        if (cancelled) unlisten.forEach((off) => off());
        else offs.push(...unlisten);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      for (const off of offs) off();
    };
  }, []);

  const openFolder = useCallback(async () => {
    try {
      const next = await openWorkspaceFolder();
      if (!next) return;
      clearExtraWorkspaceFolders();
      setWorkspace(next.name, next.files, next.root);
      // Choosing a folder is explicit consent to read it, even if the sheet was
      // skipped earlier.
      setSettings({ fileAccess: true });
      notify(`${next.files.filter((file) => !file.dir).length} files from ${next.name}`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not open that folder", "error");
    }
  }, [notify, setSettings, setWorkspace]);

  /**
   * A project starts with the folder picker. The chosen folder becomes the
   * build target and a project row, instead of a workspace switch above Chats.
   */
  const newProject = useCallback(async () => {
    try {
      const next = await openWorkspaceFolder();
      if (!next) return;
      clearExtraWorkspaceFolders();
      setWorkspace(next.name, next.files, next.root);
      // A project is a build target: files and commands work from the first
      // message, even when the folder starts empty.
      setSettings({ fileAccess: true, terminalAccess: true });
      const root = next.root || next.name;
      addProject(next.name, root);
      createSession("build", undefined, undefined, { project: root, surface: "chat" });
      window.dispatchEvent(new CustomEvent("lantas:compare-exit"));
      setView("chats");
      setMode("chat");
      const count = next.files.filter((file) => !file.dir).length;
      notify(`New project ${next.name} — ${count ? `${count} files` : "empty folder, ready for files"}`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not open that folder", "error");
    }
  }, [addProject, createSession, notify, setMode, setSettings, setView, setWorkspace]);

  /** Opening a project makes its folder the active build target again. */
  const openProjectRoot = useCallback(
    async (root: string) => {
      if (!root || !inTauri()) return;
      if (root === state.workspaceRoot) {
        // Already open (for example after a relaunch): still grant the project
        // its file and terminal access so older project threads work at once.
        setSettings({ fileAccess: true, terminalAccess: true });
        return;
      }
      try {
        const next = await readWorkspaceWithExtras(root);
        if (!next) return;
        setWorkspace(next.name, next.files, root);
        setSettings({ fileAccess: true, terminalAccess: true });
      } catch (error) {
        notify(
          `Could not open ${root}: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      }
    },
    [notify, setSettings, setWorkspace, state.workspaceRoot],
  );

  // A project thread is tied to its folder. After a relaunch, or when a
  // thread is opened from anywhere other than the sidebar, make that folder
  // the build target so read/write/terminal act inside the project.
  useEffect(() => {
    const root = activeSession?.project;
    if (!root || !inTauri()) return;
    void openProjectRoot(root);
    // openProjectRoot is stable for a given root and workspace; re-running on
    // its own state update would ask the filesystem twice for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.id, activeSession?.project, state.workspaceRoot]);

  const addFolder = useCallback(async () => {
    if (!state.workspaceRoot) {
      await openFolder();
      return;
    }
    try {
      const next = await addWorkspaceFolder(state.workspace);
      if (!next) return;
      setWorkspace(
        `${state.workspaceName || "Workspace"} + ${next.name}`,
        [...state.workspace, ...next.files],
        state.workspaceRoot,
      );
      notify(`Added ${next.name} (${next.files.filter((file) => !file.dir).length} files)`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not add that folder", "error");
    }
  }, [notify, openFolder, setWorkspace, state.workspace, state.workspaceName, state.workspaceRoot]);

  /**
   * Resolves a pending tool approval, allowing the loop to continue.
   *
   * `remember` saves this exact action as an allow rule, so the next identical
   * call runs without the sheet. The pattern is literal: a saved command
   * containing `*` never becomes a wildcard.
   */
  /** Marks the inline permission card allowed or declined; it stays in the thread. */
  const finishApprovalPart = useCallback(
    (id: string, allowed: boolean, editedFields?: Record<string, string>) => {
      const target = approvalPartRef.current.get(id);
      if (!target) return;
      approvalPartRef.current.delete(id);
      patchMessage(target.sessionId, target.messageId, (message) => ({
        ...message,
        parts: message.parts.map((part) =>
          part.kind === "approval" && part.id === target.partId
            ? {
                ...part,
                state: allowed ? ("allowed" as const) : ("declined" as const),
                ...(editedFields && Object.keys(editedFields).length
                  ? {
                      edited: { ...(part.edited ?? {}), ...editedFields },
                      ...(part.bubble && allowed
                        ? {
                            bubble: {
                              ...part.bubble,
                              fields: part.bubble.fields.map((field) =>
                                editedFields[field.key] !== undefined
                                  ? {
                                      ...field,
                                      value: editedFields[field.key],
                                      fullValue: editedFields[field.key],
                                    }
                                  : field,
                              ),
                            },
                          }
                        : {}),
                    }
                  : {}),
              }
            : part,
        ),
      }));
    },
    [patchMessage],
  );

  /** Takes the pending card off the notch (the chat is in front, or it settled). */
  const withdrawNotchApproval = useCallback((id?: string) => {
    const live = notchApprovalRef.current;
    if (!live || (id && live.id !== id)) return;
    notchApprovalRef.current = null;
    clearNotchApproval(live.id);
    void notchClearApproval();
  }, []);

  /** Puts the pending card in the notch (another app is in front). */
  const offerNotchApproval = useCallback(
    (pending: {
      id: string;
      request: NotchApproval;
      bubble: NotchApprovalBubble | null;
      label: string;
    }) => {
      notchApprovalRef.current = pending;
      publishNotchApproval(pending.request);
      if (pending.bubble) {
        // Connected-app cards (Gmail, Slack…) show the rich bubble with
        // fields and Send / Edit / X; its answer arrives in the response file.
        void notchWriteApproval(pending.bubble);
      } else {
        // A plain approval makes the request visible under the notch even
        // when the notch is hidden for the app in front.
        void notchBubble("Lantas needs approval", pending.label);
      }
    },
    [],
  );

  const settleApproval = useCallback(
    (allowed: boolean, remember = false, editedFields?: Record<string, string>) => {
      const current = approvalRef.current;
      // An edit in the approval bubble (chat card or notch) changes the call's
      // own arguments before the connected app runs it.
      if (allowed && current && editedFields && Object.keys(editedFields).length) {
        applyBubbleEdits(current.call, editedFields);
      }
      if (allowed && remember && current) {
        const action = String(current.call.args.action ?? "").toLowerCase();
        // A browser target changes on every click, so a literal rule would ask
        // again on the next element. “Always allow” means this kind of browser
        // action; batched steps stay exact because they can contain anything.
        const broadBrowser =
          current.call.name === "browser" &&
          /^[a-z_]+$/.test(action) &&
          !["steps", "task", "run"].includes(action);
        const rule = broadBrowser
          ? { tool: "browser", pattern: `${action}*`, effect: "allow" as const }
          : {
              tool: current.call.name,
              pattern: current.resource,
              effect: "allow" as const,
              literal: true,
            };
        const next = [
          ...allowedRulesRef.current.filter(
            (entry) =>
              !(
                entry.tool === rule.tool &&
                entry.literal === rule.literal &&
                entry.pattern === rule.pattern
              ),
          ),
          rule,
        ];
        allowedRulesRef.current = next;
        autoAllowed.current.add(`${rule.tool}\u0000${rule.pattern}`);
        setSettings({ allowedRules: next });
        notify(
          broadBrowser
            ? `Always allowed — every browser ${action} now runs without asking`
            : "Always allowed — manage it in Settings → Permissions",
        );
      }
      const id = approvalIdRef.current;
      if (id) {
        approvalIdRef.current = null;
        publishNotchDecision({ id, allowed, remember, at: Date.now() });
        clearNotchApproval(id);
        void notchClearApproval();
        if (notchApprovalRef.current?.id === id) notchApprovalRef.current = null;
        if (pendingApprovalRef.current?.id === id) pendingApprovalRef.current = null;
        finishApprovalPart(id, allowed, editedFields);
      }
      approvalResolve.current?.(allowed);
      approvalResolve.current = null;
      setApproval(null);
    },
    [finishApprovalPart, notify, setSettings],
  );

  /**
   * Answers No to a waiting permission card. Used when the user stops the
   * turn (or the run dies) while the card is still open, so the tool call
   * ends and the inline card does not stay pending forever.
   */
  const cancelPendingApproval = useCallback(() => {
    const id = approvalIdRef.current;
    if (!id) return;
    approvalIdRef.current = null;
    publishNotchDecision({ id, allowed: false, remember: false, at: Date.now() });
    clearNotchApproval(id);
    void notchClearApproval();
    if (notchApprovalRef.current?.id === id) notchApprovalRef.current = null;
    if (pendingApprovalRef.current?.id === id) pendingApprovalRef.current = null;
    finishApprovalPart(id, false);
    approvalResolve.current?.(false);
    approvalResolve.current = null;
    setApproval(null);
  }, [finishApprovalPart]);

  // A Send, Edit+Send, Allow or Deny pressed on an inline card in the thread
  // settles the same pending request its tool call is waiting on.
  useEffect(() => {
    const onDecision = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          id?: string;
          allowed?: boolean;
          remember?: boolean;
          edited?: Record<string, string>;
        }>
      ).detail;
      if (!detail?.id || detail.id !== approvalIdRef.current) return;
      settleApproval(detail.allowed === true, detail.remember === true, detail.edited);
    };
    window.addEventListener("lantas:approval-decision", onDecision);
    return () => window.removeEventListener("lantas:approval-decision", onDecision);
  }, [settleApproval]);

  // An Allow, Deny or Always from the notch settles the card and the promise.
  useEffect(
    () =>
      subscribeNotchDecisions((decision) => {
        if (approvalIdRef.current !== decision.id) return;
        settleApproval(decision.allowed, decision.remember);
      }),
    [settleApproval],
  );

  // The approval card lives on one surface at a time: in the AI chat while the
  // Lantas window is in front, in the notch while another app is in front.
  // Switching windows moves the card too, so it never shows in both places.
  useEffect(() => {
    const lantasInFront = () => document.hasFocus() && !document.hidden;
    const syncToFront = () => {
      const pending = pendingApprovalRef.current;
      if (!pending) return;
      if (lantasInFront()) {
        withdrawNotchApproval(pending.id);
      } else if (notchApprovalRef.current?.id !== pending.id) {
        offerNotchApproval(pending);
      }
    };
    window.addEventListener("focus", syncToFront);
    window.addEventListener("blur", syncToFront);
    document.addEventListener("visibilitychange", syncToFront);
    return () => {
      window.removeEventListener("focus", syncToFront);
      window.removeEventListener("blur", syncToFront);
      document.removeEventListener("visibilitychange", syncToFront);
    };
  }, [offerNotchApproval, withdrawNotchApproval]);

  const requestMoreSteps = useCallback(() => {
    const clock = limitClock.current;
    if (!clock) return Promise.resolve(true);
    const elapsed = Date.now() - clock.start;
    // Quietly extend the budget until the task is genuinely long.
    if (elapsed < clock.next) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      limitResolve.current = resolve;
      setLimitAsk(Math.round(clock.next / 60_000));
    });
  }, []);

  const settleLimit = useCallback((more: boolean) => {
    const clock = limitClock.current;
    if (more && clock) clock.next = Math.min(clock.next * 2, 6 * 60 * 60_000);
    limitResolve.current?.(more);
    limitResolve.current = null;
    setLimitAsk(null);
  }, []);

  const requestApproval = useCallback(
    (call: ToolCall, resource: string, target?: { sessionId: string; messageId: string }) => {
      // “Always allow” is saved for later turns, and this keeps the rest of
      // the current turn from asking about the same action again. The rule is
      // checked too, so removing it in Settings takes effect immediately.
      const key = `${call.name}\u0000${resource}`;
      const stillSaved = allowedRulesRef.current.some(
        (rule) => rule.tool === call.name && rule.literal && rule.pattern === resource,
      );
      if (stillSaved && autoAllowed.current.has(key)) {
        recordAudit({ tool: call.name, resource, decision: "allowed" });
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        approvalResolve.current = (allowed) => {
          recordAudit({
            tool: call.name,
            resource,
            decision: allowed ? "allowed" : "denied",
          });
          resolve(allowed);
        };
        const label = describeAction(call.name, resource);
        const id = uid("approval");
        approvalIdRef.current = id;
        const request: NotchApproval = { id, call, resource, label, at: Date.now() };
        const bubble = composioBubble(call, label);
        if (bubble) {
          bubble.id = id;
          bubble.at = Date.now();
        }
        const pending = { id, request, bubble: bubble ?? null, label };
        pendingApprovalRef.current = pending;
        // One surface only: the AI chat while the Lantas window is in front,
        // the notch while another app is in front (or when the turn has no
        // chat card of its own, as in the notch's own chat).
        const lantasInFront = typeof document !== "undefined" && document.hasFocus() && !document.hidden;
        if (!(target && lantasInFront)) offerNotchApproval(pending);
        // A request that came from a chat turn shows its card right in the
        // thread: the prepared Gmail box, or the command waiting for an OK.
        // It stays there, marked allowed or declined, even when answered in
        // the notch.
        if (target) {
          const partId = uid("part");
          approvalPartRef.current.set(id, {
            sessionId: target.sessionId,
            messageId: target.messageId,
            partId,
          });
          patchMessage(target.sessionId, target.messageId, (message) => ({
            ...message,
            parts: [
              ...message.parts,
              {
                id: partId,
                kind: "approval" as const,
                approvalId: id,
                call,
                resource,
                label,
                bubble: bubble ?? null,
                state: "pending" as const,
              },
            ],
          }));
        }
        if (bubble) {
          // A connected app action gets the Gmail-style bubble when the notch
          // is the surface showing it. Its answer arrives in
          // approval.response.json with any edited fields.
          const poll = window.setInterval(() => {
            if (approvalIdRef.current !== id) {
              window.clearInterval(poll);
              return;
            }
            void notchTakeApprovalResponse().then((answer) => {
              if (!answer || approvalIdRef.current !== id) return;
              if (answer.id && answer.id !== id) return;
              window.clearInterval(poll);
              const approvedNow = answer.approved === true;
              const fields =
                approvedNow && answer.fields && typeof answer.fields === "object"
                  ? answer.fields
                  : undefined;
              const pending = approvalRef.current;
              if (approvedNow && pending && fields) applyBubbleEdits(pending.call, fields);
              approvalIdRef.current = null;
              void notchClearApproval();
              publishNotchDecision({ id, allowed: approvedNow, remember: false, at: Date.now() });
              if (notchApprovalRef.current?.id === id) notchApprovalRef.current = null;
              if (pendingApprovalRef.current?.id === id) pendingApprovalRef.current = null;
              finishApprovalPart(id, approvedNow, fields);
              approvalResolve.current?.(approvedNow);
              approvalResolve.current = null;
              setApproval(null);
            });
          }, 450);
        }
        setApproval({
          call,
          resource,
          label,
          ...(target ? { sessionId: target.sessionId, messageId: target.messageId } : {}),
        });
      });
    },
    [finishApprovalPart, offerNotchApproval, patchMessage],
  );
  requestApprovalRef.current = requestApproval;

  const exportSession = useCallback(
    (session: Session | null) => {
      if (!session) {
        notify("Nothing to export yet", "error");
        return;
      }
      const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${session.title.replace(/[^\w-]+/g, "-").toLowerCase() || "thread"}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      notify("Thread exported");
    },
    [notify],
  );

  const copyTranscript = useCallback(
    (session: Session | null) => {
      if (!session) return;
      const text = session.messages
        .map((message) => {
          const body = message.parts
            .map((part) => (part.kind === "text" ? part.text : part.kind === "note" ? part.text : ""))
            .filter(Boolean)
            .join("\n\n");
          return `${message.role === "user" ? "You" : "Lantas"}:\n${body}`;
        })
        .join("\n\n---\n\n");
      navigator.clipboard?.writeText(text).catch(() => {});
      notify("Transcript copied");
    },
    [notify],
  );

  /** Returns true when the text was a command and should not be sent. */
  const runCommand = useCallback(
    (raw: string): boolean => {
      const [name] = raw.slice(1).split(/\s+/);
      const command = `/${name.toLowerCase()}`;
      const session = activeSession;

      switch (command) {
        case "/new":
          createSession();
          setMode("chat");
          return true;
        case "/compare":
          // Compare is a slash command, not a button in the composer.
          setMode("chat");
          setView("chats");
          setCompareOpen(false);
          setCompareStart(null);
          setCompareArmed(true);
          return true;
        case "/clear":
          if (session) updateSession(session.id, (current) => ({ ...current, messages: [] }));
          return true;
        case "/undo":
          if (session) undo(session.id);
          return true;
        case "/redo":
          if (session) redo(session.id);
          return true;
        case "/export":
          exportSession(session);
          return true;
        case "/copy":
          copyTranscript(session);
          return true;
        case "/chat":
          setMode("chat");
          return true;
        case "/attach":
          notify("Use the paperclip in the composer");
          return true;
        case "/screen":
          void openComputerNow();
          return true;
        case "/theme": {
          const index = THEME_ORDER.indexOf(state.settings.theme as (typeof THEME_ORDER)[number]);
          const next = THEME_ORDER[(index + 1) % THEME_ORDER.length];
          setSettings({ theme: next });
          notify(`Theme: ${next}`);
          return true;
        }
        case "/plan":
          if (session) updateSession(session.id, (current) => ({ ...current, agent: "plan" }));
          else setSettings({ defaultAgent: "plan" });
          return true;
        case "/build":
          if (session) updateSession(session.id, (current) => ({ ...current, agent: "build" }));
          else setSettings({ defaultAgent: "build" });
          return true;
        case "/model":
          openSettings("models");
          return true;
        case "/agents":
          openSettings("agents");
          return true;
        case "/tools":
          notify("Ask Lantas in chat — routines, GitHub, skills, apps, clipboard and safety all run there.");
          return true;
        case "/skills":
          openSettings("skills");
          return true;
        case "/mcp":
          openSettings("integrations");
          return true;
        case "/routines":
          setMode("chat");
          setView("routines");
          return true;
        case "/github":
          openSettings("github");
          return true;
        case "/clipboard":
          setMode("chat");
          setView("clipboard");
          return true;
        case "/safety":
          setMode("chat");
          setView("safety");
          return true;
        case "/permissions":
          openSettings("permissions");
          return true;
        case "/usage":
          togglePanel();
          notify(`${session?.tokens ?? 0} tokens · $${(session?.cost ?? 0).toFixed(2)}`);
          return true;
        case "/help":
          setHelpOpen(true);
          return true;
        case "/click": {
          const target = raw.slice(6).trim();
          if (!target) {
            notify("Usage: /click <selector or visible text>", "error");
            return true;
          }
          if (!aiDriving()) {
            notify("You have control — the agent is paused", "error");
            return true;
          }
          void agentClick(target).then((ok) =>
            notify(
              ok ? `Clicked “${target}” in the browser` : "Open a page in Lantas Browser or Chrome first",
              ok ? "default" : "error",
            ),
          );
          return true;
        }
        case "/type": {
          const body = raw.slice(5).trim();
          if (!body) {
            notify("Usage: /type <text> into <selector>", "error");
            return true;
          }
          if (!aiDriving()) {
            notify("You have control — the agent is paused", "error");
            return true;
          }
          const split = body.match(/^(.*?)\s+into\s+(\S+)$/i);
          const field = split ? split[1] : body;
          const selector = split ? split[2] : undefined;
          void agentType(field, selector).then((ok) =>
            notify(ok ? "Typed into the page" : "That field was not found", ok ? "default" : "error"),
          );
          return true;
        }
        case "/scroll": {
          if (!aiDriving()) {
            notify("You have control — the agent is paused", "error");
            return true;
          }
          const up = raw.slice(7).trim().toLowerCase() === "up";
          void agentScroll(up ? -600 : 600).then((ok) => {
            if (!ok) notify("Open a page in Lantas Browser or Chrome first", "error");
          });
          return true;
        }
        case "/enter": {
          if (!aiDriving()) {
            notify("You have control — the agent is paused", "error");
            return true;
          }
          void agentEnter().then((ok) => {
            if (!ok) notify("That field was not found", "error");
          });
          return true;
        }
        case "/compact":
          if (session) {
            updateSession(session.id, (current) => ({
              ...current,
              messages: [
                ...current.messages.slice(0, 1),
                {
                  id: uid("msg"),
                  role: "assistant",
                  created: Date.now(),
                  parts: [
                    {
                      id: uid("part"),
                      kind: "note",
                      text: `Compacted ${Math.max(0, current.messages.length - 5)} earlier messages. The thread keeps its last turns and the system prompt.`,
                    },
                  ],
                },
                ...current.messages.slice(-4),
              ],
            }));
            notify("Thread compacted");
          }
          return true;
        default:
          return false;
      }
    },
    [
      activeSession,
      copyTranscript,
      createSession,
      exportSession,
      notify,
      openComputerNow,
      openSettings,
      redo,
      setMode,
      setBrowserUrl,
      setCompareArmed,
      setCompareOpen,
      setCompareStart,
      setSettings,
      setView,
      state.settings.favoriteModels,
      state.settings.providers,
      state.skills,
      setView,
      state.settings.theme,
      togglePanel,
      undo,
      updateSession,
    ],
  );

  useEffect(() => {
    if (inTauri()) document.documentElement.classList.add("tauri");
  }, []);

  // The welcome tour can be replayed, and opening a file in the Workbench
  // brings the right panel back if it was hidden.
  useEffect(() => {
    const onTour = () => {
      setSettingsOpen(false);
      setOnboardingOpen(true);
    };
    const onWorkbench = (event: Event) => {
      if (state.panelOpen) return;
      // Remember the tab before the panel mounts, so the click is not lost.
      rememberPendingWorkbenchOpen((event as CustomEvent).detail);
      togglePanel();
    };
    window.addEventListener("lantas:onboarding", onTour);
    window.addEventListener(WORKBENCH_EVENT, onWorkbench);
    return () => {
      window.removeEventListener("lantas:onboarding", onTour);
      window.removeEventListener(WORKBENCH_EVENT, onWorkbench);
    };
  }, [state.panelOpen, togglePanel]);

  // A GitHub clone from a surface without its own project switcher: open the
  // cloned folder as the project and remember it.
  useEffect(() => {
    const onGithubOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ root?: string; repo?: string; branch?: string }>).detail;
      const root = detail?.root;
      if (!root || !inTauri()) return;
      void (async () => {
        try {
          const next = await readWorkspaceWithExtras(root);
          if (!next) return;
          clearExtraWorkspaceFolders();
          setWorkspace(next.name, next.files, root);
          setSettings({ fileAccess: true, terminalAccess: true });
          addProject(next.name, root);
          createSession("build", undefined, undefined, { project: root, surface: "chat" });
          setView("chats");
          setMode("chat");
          notify(`${detail?.repo ?? next.name} opened from GitHub (${detail?.branch ?? "default branch"})`);
        } catch (error) {
          notify(
            `Could not open ${root}: ${error instanceof Error ? error.message : String(error)}`,
            "error",
          );
        }
      })();
    };
    window.addEventListener("lantas:github-open-repo", onGithubOpen);
    return () => window.removeEventListener("lantas:github-open-repo", onGithubOpen);
  }, [addProject, createSession, notify, setMode, setSettings, setView, setWorkspace]);

  useEffect(() => {
    if (consumeGoogleHash()) notify("Gmail connected");
    // Side panels send the same shape as the main composer: text plus any
    // files or images the user attached there.
    const onPrompt = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; attachments?: Attachment[] }>).detail;
      if (!detail?.text && !detail?.attachments?.length) return;
      setMode("chat");
      setView("chats");
      void handleSendRef.current(detail?.text ?? "", detail?.attachments ?? []);
    };
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; attachments?: Attachment[] }>).detail;
      if (!detail?.text && !detail?.attachments?.length) return;
      // A prompt from the Lantas Browser's chat stays in the browser: browser
      // mode and the browser tool only, even if the surface flag lagged.
      setMode("browser");
      void handleSendRef.current(detail?.text ?? "", detail?.attachments ?? [], {
        browser: true,
      });
    };
    const onGmail = () => {
      setMode("chat");
      setView("integrations");
      notify("Connect Gmail or Composio in Marketplace");
    };
    const onSettings = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: SettingsTab }>).detail;
      openSettings(detail?.tab ?? "general");
    };
    window.addEventListener("lantas:prompt", onPrompt);
    window.addEventListener("lantas:ask", onAsk);
    window.addEventListener("lantas:gmail", onGmail);
    window.addEventListener("lantas:settings", onSettings);
    return () => {
      window.removeEventListener("lantas:prompt", onPrompt);
      window.removeEventListener("lantas:ask", onAsk);
      window.removeEventListener("lantas:gmail", onGmail);
      window.removeEventListener("lantas:settings", onSettings);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The notch and its chat are separate windows. Keep the native bar in step
  // with the setting, and publish a tiny agent snapshot over a broadcast
  // channel so the bar shows runs without mounting the whole app twice.
  const notchEnabled = state.settings.notch?.enabled ?? true;
  const notchShortcut = state.settings.notch?.shortcut ?? "Alt+Space";
  useEffect(() => {
    if (!isMacDesktop()) return;
    void notchSetEnabled(notchEnabled);
    void notchSetShortcut(notchShortcut).then((ok) => {
      if (ok || notchShortcut === "Alt+Space") return;
      setSettings({
        notch: { ...state.settings.notch, shortcut: "Alt+Space" },
      });
      notify("That shortcut is taken — the side chat is back on ⌥⇧Space", "error");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notchEnabled, notchShortcut]);

  // Settings → Notch values live in the Lantas store. Push each change into
  // the notch helper's defaults so the notch applies it.
  const boringNotchSettings = state.settings.notch?.boring;
  useEffect(() => {
    if (!isMacDesktop() || !boringNotchSettings) return;
    const timer = window.setTimeout(() => {
      void notchBoringApply(boringNotchSettings);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [boringNotchSettings]);

  // The Coucou tab in the notch helper reads the live agents, the chosen
  // Lantas character and the Characters switch from ~/.lantas/notch/bridge.json.
  const agentsRef = useRef<NotchAgent[]>([]);
  const pushNotchBridge = useCallback(
    (agents: NotchAgent[]) => {
      if (!isMacDesktop()) return;
      const avatarId = state.settings.avatar ?? "cloud";
      const av = resolveAvatar(avatarId, state.settings.customAvatars ?? []);
      const colors = state.settings.avatarColors?.[avatarId] ?? av.colors;
      void notchBridgePush({
        characters: state.settings.notch?.characters ?? true,
        avatar: {
          id: avatarId,
          body: colors?.body ?? null,
          ink: colors?.ink ?? null,
          shadow: colors?.shadow ?? null,
        },
        // Everything the Lantas tab in the notch needs: computer control
        // state, wake word, voice and the same model list the app uses.
        live: {
          control: state.settings.computerControl,
          wakeWord: state.settings.live?.wakeWord || "lantas",
          engine: state.settings.live?.voiceEngine || "system",
          model: state.settings.defaultModel || "",
          provider: state.settings.defaultProvider || "",
          routes: liveRoutes(state.settings),
        },
        agents,
      });
    },
    [
      state.settings.avatar,
      state.settings.customAvatars,
      state.settings.avatarColors,
      state.settings.notch?.characters,
      state.settings.computerControl,
      state.settings.live,
      state.settings.defaultModel,
      state.settings.defaultProvider,
      state.settings.providers,
    ],
  );
  useEffect(() => {
    pushNotchBridge(agentsRef.current);
  }, [pushNotchBridge]);

  const lastAgentsKey = useRef("");
  useEffect(() => {
    // The key follows every step, file edit and command, not only the title, so
    // the notch sees a file change while the turn is still running.
    const key = state.sessions
      .map((session) => {
        const last = session.messages[session.messages.length - 1];
        const parts = last?.parts.length ?? 0;
        const tools = last?.parts.filter((part) => part.kind !== "text").length ?? 0;
        const files = (session.files ?? [])
          .map((file) => `${file.path}:${file.added}:${file.removed}`)
          .join(",");
        const todos = (session.todos ?? []).map((todo) => (todo.done ? "1" : "0")).join("");
        return `${session.id}:${session.title}:${session.agent}:${session.model}:${session.updated}:${session.messages.length}:${parts}:${tools}:${files}:${todos}:${Boolean(last?.streaming)}`;
      })
      .join("|");
    if (key === lastAgentsKey.current) return;
    lastAgentsKey.current = key;
          const agents = agentsFromSessions(state.sessions).map((agent) => ({
        ...agent,
        // The notch tracks progress, not what was said: never send the last
        // message text to the helper.
        preview: "",
      }));
    agentsRef.current = agents;
    writeAgentSnapshot(agents);
    pushNotchBridge(agents);
    if (!("BroadcastChannel" in window)) return;
    const bus = new BroadcastChannel(NOTCH_BUS);
    bus.postMessage({ type: "agents", agents });
    bus.close();
  }, [state.sessions, pushNotchBridge]);

  // A browser call can begin while the user is in Code, where BrowserView is
  // unmounted. Switch to the Browser tab and carry the address with it so the
  // page the agent is about to open is visible instead of orphaned.
  // A page the agent opens while the user is reading Chat or editing Code
  // appears in a small window over that surface. Switching tabs there would
  // lose the message or the file they were in the middle of.
  useEffect(() => {
    const onAgentNavigate = (event: Event) => {
      const url = (event as CustomEvent<{ url?: string }>).detail?.url;
      if (!url || state.mode === "browser") return;
      setBrowserUrl(url);
      setMiniPreview({ url, nonce: Date.now() });
    };
    window.addEventListener("lantas:navigate", onAgentNavigate);
    return () => window.removeEventListener("lantas:navigate", onAgentNavigate);
  }, [state.mode, setBrowserUrl]);

  // Choosing the Browser tab itself is the one gesture that dismisses the
  // small window; the page is already in the tab when the user comes back.
  useEffect(() => {
    if (state.mode === "browser") setMiniPreview(null);
  }, [state.mode]);

  const handleSendRef = useRef<
    (
      text: string,
      attachments?: Attachment[],
      options?: {
        agent?: AgentId;
        base?: Session;
        spoken?: boolean;
        routine?: boolean;
        voiceCall?: boolean;
        /** Forces the browser-only tool set for this turn (Lantas Browser chat). */
        browser?: boolean;
      },
    ) => Promise<void>
  >(async () => {});
  const handleSend = useCallback(
    async (
      raw: string,
      attachments: Attachment[] = [],
      options: {
        agent?: AgentId;
        base?: Session;
        spoken?: boolean;
        routine?: boolean;
        voiceCall?: boolean;
        browser?: boolean;
      } = {},
    ) => {
      let text = raw.trim();
      if (!text && attachments.length === 0) return;
      const voiceMode = Boolean(options.voiceCall);
      // A new message cuts off a reply that is still being read aloud.
      void stopVoiceSpeaking();

      // A routine prompt is always a normal agent turn: no slash commands, no
      // app shortcuts, no instant answers, and never the Browser surface's
      // browser-only prompt or tool list.
      const routineTurn = Boolean(options.routine);
      // The Lantas Browser's own chat always runs in browser mode: only the
      // browser tool is available, never computer control of the desktop.
      const browserTurn = !routineTurn && (state.mode === "browser" || options.browser === true);
      // A browser turn always belongs to the browser thread, never the chat one.
      const browserThread = browserTurn
        ? [...state.sessions]
            .filter((session) => (session.surface ?? "chat") === "browser")
            .sort((a, b) => b.updated - a.updated)[0] ?? null
        : null;

      // Editing or retrying passes the history up to that point explicitly;
      // the store still holds the untruncated list until the state updates run.
      const existing =
        options.base ??
        (activeSession && (!browserTurn || (activeSession.surface ?? "chat") === "browser")
          ? activeSession
          : browserThread);
      if (existing?.messages.some((message) => message.streaming)) {
        // Typing while Lantas works queues the message instead of dropping it.
        // Editing and retrying still wait for the turn to stop.
        if (!options.base && !text.startsWith("/")) {
          setQueuedSend({ sessionId: existing.id, text, attachments });
        }
        return;
      }

      if (!routineTurn && text.startsWith("/") && runCommand(text)) return;

      const [head, ...rest] = text.split(/\s+/);
      let args = rest.join(" ");
      let skill = routineTurn
        ? undefined
        : state.skills.find((item) => `/${item.name}` === head.toLowerCase());
      if (!routineTurn && !skill && head.toLowerCase() === "/skill" && rest.length > 0) {
        const [skillName, ...task] = rest;
        skill = state.skills.find(
          (item) => item.name.toLowerCase() === skillName.toLowerCase(),
        );
        if (skill) args = task.join(" ");
      }
      const custom = routineTurn
        ? undefined
        : state.commands.find((item) => `/${item.name}` === head.toLowerCase());
      const expansion = routineTurn ? undefined : PROMPT_COMMANDS[head.toLowerCase()];
      const action =
        !routineTurn && !text.startsWith("/") && !skill
          ? runAppAction(text, {
              theme: state.settings.theme,
              providers: PROVIDERS.map((meta) => ({
                id: meta.id,
                name: meta.name,
                models: Array.from(
                  new Set([...state.settings.providers[meta.id].models, ...meta.models]),
                ),
              })),
              models: Array.from(
                new Set(
                  PROVIDERS.flatMap((meta) => [
                    ...state.settings.providers[meta.id].models,
                    ...meta.models,
                  ]),
                ),
              ),
              setTheme: (theme) => setSettings({ theme }),
              setMode: (mode) => setMode(mode),
              setView: (view) => setView(view),
              setBrowserUrl: (url) => {
                setBrowserUrl(url);
                setMode("browser");
              },
              openSettings: (tab) => openSettings(tab),
              setDefaultAgent: (agent) => setSettings({ defaultAgent: agent }),
              setModel: (targetProvider, targetModel) => {
                setSettings({ defaultProvider: targetProvider, defaultModel: targetModel });
                if (existing) {
                  updateSession(existing.id, (session) => ({
                    ...session,
                    provider: targetProvider,
                    model: targetModel,
                  }));
                }
              },
              toggleFavorite: (favoriteModel) => {
                const owner = PROVIDERS.find((meta) =>
                  Array.from(
                    new Set([...state.settings.providers[meta.id].models, ...meta.models]),
                  ).includes(favoriteModel),
                );
                if (!owner) return;
                const key = `${owner.id}/${favoriteModel}`;
                const favorites = state.settings.favoriteModels;
                setSettings({
                  favoriteModels: favorites.includes(key)
                    ? favorites.filter((entry) => entry !== key)
                    : [...favorites, key],
                });
              },
              setFlag: (flag, value) => setSettings({ [flag]: value } as never),
            })
          : null;

      // Clock, date and day questions are answered here in under a millisecond.
      // No provider call, no tool loop, no waiting.
      const instant = !routineTurn && !attachments.length ? instantAnswer(text) : null;
      if (instant) {
        const instantSession = existing ? existing.id : createSession();
        const fresh = !existing || existing.messages.length === 0;
        addMessage(instantSession, {
          id: uid("msg"),
          role: "user",
          parts: [{ id: uid("part"), kind: "text", text }],
          created: Date.now(),
        });
        addMessage(instantSession, {
          id: uid("msg"),
          role: "assistant",
          parts: [{ id: uid("part"), kind: "text", text: instant }],
          created: Date.now(),
          durationMs: 1,
          tokens: 0,
        });
        updateSession(instantSession, (session) => ({
          ...session,
          updated: Date.now(),
          title: fresh ? titleFrom(text) : session.title,
        }));
        if (fresh) {
          void generateChatTitle({
            userText: text,
            assistantText: instant,
            settings: stateRef.current.settings,
            session: existing ?? undefined,
          })
            .then((title) => {
              if (!title) return;
              const latest = stateRef.current.sessions.find((item) => item.id === instantSession);
              if (latest && shouldAutoTitle(latest, text)) renameSession(instantSession, title);
            })
            .catch(() => undefined);
        }
        if (voiceMode) {
          void speakVoiceReply(instant, state.settings.voice);
        } else if (options.spoken && state.settings.voice.speakReplies) {
          void speakFromSettings(instant, state.settings.voice);
        }
        if (state.settings.sound) playChime(state.settings.chimeDone, "done");
        return;
      }

      if (action) {
        const sessionId = existing ? existing.id : createSession();
        addMessage(sessionId, {
          id: uid("msg"),
          role: "user",
          parts: [{ id: uid("part"), kind: "text", text }],
          created: Date.now(),
        });
        // Theme, model, agent and the quiet toggles are one keystroke to undo,
        // so asking twice for them is friction. A permission grant still asks.
        if (action.immediate) {
          action.apply();
          addMessage(sessionId, {
            id: uid("msg"),
            role: "assistant",
            parts: [
              {
                id: uid("part"),
                kind: "note",
                text: `Done — ${action.message.charAt(0).toLowerCase()}${action.message.slice(1)}`,
              },
            ],
            created: Date.now(),
          });
          notify(action.message);
          if (voiceMode) voiceBackToListening();
          return;
        }
        addMessage(sessionId, {
          id: uid("msg"),
          role: "assistant",
          parts: [
            {
              id: uid("part"),
              kind: "note",
              text: `I can ${action.message.charAt(0).toLowerCase()}${action.message.slice(1)} Nothing changes until you approve it.`,
            },
          ],
          created: Date.now(),
        });
        setPendingAction({ message: action.message, apply: action.apply, sessionId });
        if (voiceMode) voiceBackToListening();
        return;
      }

      // Computer commands typed in the main chat are handed straight to the
      // notch, where OpenSky's Gemini Live pipeline (Sky) runs them with its
      // desktop tool and cursor. A thread on Gemini 4 Live or Gemini 3.8 Live
      // always goes to Sky, so those models work from the composer. The
      // exchange is mirrored in the notch thread.
      const turnProvider = existing?.provider ?? state.settings.defaultProvider;
      const turnModel = existing?.model ?? state.settings.defaultModel;
      const liveModelTurn = turnProvider === "google" && isSkyModel(turnModel);
      if (
        !browserTurn &&
        !routineTurn &&
        !voiceMode &&
        !options.spoken &&
        !attachments.length &&
        !skill &&
        !custom &&
        !expansion &&
        skyConfigured(state.settings) &&
        (liveModelTurn || looksLikeDesktopCommand(text))
      ) {
        const skyModel = liveModelTurn ? turnModel : skyPreferredModel(state.settings);
                  const skySession = existing
            ? existing.id
            : createSession(
                state.settings.defaultAgent,
                state.settings.defaultProvider,
                state.settings.defaultModel,
                browserTurn ? { surface: "browser" } : undefined,
              );
        addMessage(skySession, {
          id: uid("msg"),
          role: "user",
          parts: [{ id: uid("part"), kind: "text", text }],
          created: Date.now(),
        });
        const skyAssistantId = uid("msg");
        addMessage(skySession, {
          id: skyAssistantId,
          role: "assistant",
          parts: [],
          created: Date.now(),
          streaming: true,
        });
        updateSession(skySession, (session) => ({
          ...session,
          updated: Date.now(),
          title: !existing || existing.messages.length === 0 ? titleFrom(text) : session.title,
        }));
        // The notch tracks only this turn's progress: its steps and a Done
        // line. The prompt and the reply stay in this chat.
        let notchSnap: NotchChatSnapshot = progressNotchSnapshot({
          steps: [],
          streaming: true,
          model: skyModel,
          provider: "google",
        });
        const publishSnap = (next: NotchChatSnapshot) => {
          notchSnap = next;
          notchSnapshotRef.current = next;
          void pushNotchChat(next);
        };
        publishSnap(notchSnap);
        try {
          await notchOpen("notch");
        } catch {
          /* the notch helper is optional */
        }
        const patchNotch = (
          change: (message: NotchChatMessage) => NotchChatMessage,
        ) => {
          publishSnap({
            ...notchSnap,
            messages: notchSnap.messages.map((message) => change(message)),
            updatedAt: Date.now(),
          });
        };
        const patchSkyMessage = (updater: (message: Message) => Message) =>
          patchMessage(skySession, skyAssistantId, updater);
        let textPartId: string | null = null;
        const toolParts = new Map<string, string>();
        const started = Date.now();
        const skyController = new AbortController();
        runs.current[skySession] = skyController;
        const result = await runSkyCommand(state.settings, text, {
          onApprove: (request) =>
            requestApproval(skyApprovalCall(request), request.resource, {
              sessionId: skySession,
              messageId: skyAssistantId,
            }),
          onTask: (task) =>
            runSkyLantasTask(
              state.settings,
              task,
              {
                onStepStart: (id, label) => {
                  patchNotch((message) => ({
                    ...message,
                    steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
                  }));
                  const toolId = uid("part");
                  toolParts.set(id, toolId);
                  patchSkyMessage((message) => ({
                    ...message,
                    parts: [
                      ...message.parts,
                      {
                        id: toolId,
                        kind: "tool" as const,
                        tool: "preview" as const,
                        name: "lantas",
                        label,
                        state: "run" as const,
                      },
                    ],
                  }));
                },
                onStepDone: (id, ok) => {
                  patchNotch((message) => ({
                    ...message,
                    steps: (message.steps ?? []).map((step) =>
                      step.id === id
                        ? { ...step, state: ok ? ("done" as const) : ("error" as const) }
                        : step,
                    ),
                  }));
                  const toolId = toolParts.get(id);
                  if (!toolId) return;
                  patchSkyMessage((message) => ({
                    ...message,
                    parts: message.parts.map((part) =>
                      part.id === toolId && part.kind === "tool"
                        ? { ...part, state: ok ? ("done" as const) : ("error" as const) }
                        : part,
                    ),
                  }));
                },
                onShowcase: (raw) => {
                  const showcase = showcaseForNotch(raw);
                  if (!showcase) return;
                  publishSnap({
                    ...notchSnap,
                    showcase,
                    messages: notchSnap.messages.map((message) => ({ ...message, showcase })),
                    updatedAt: Date.now(),
                  });
                  const partId = uid("part");
                  patchSkyMessage((message) => ({
                    ...message,
                    parts: [...message.parts, { id: partId, kind: "showcase" as const, showcase }],
                  }));
                },
              },
              (call) =>
                requestApproval(call, toolResource(call), {
                  sessionId: skySession,
                  messageId: skyAssistantId,
                }),
            ),
          onReply: (delta) => {
            patchSkyMessage((message) => {
              if (!textPartId) {
                textPartId = uid("part");
                return {
                  ...message,
                  parts: [
                    ...message.parts,
                    { id: textPartId, kind: "text" as const, text: delta },
                  ],
                };
              }
              const partId = textPartId;
              return {
                ...message,
                parts: message.parts.map((part) =>
                  part.id === partId && part.kind === "text"
                    ? { ...part, text: part.text + delta }
                    : part,
                ),
              };
            });
          },
          onStepStart: (id, label) => {
            patchNotch((message) => ({
              ...message,
              steps: [...(message.steps ?? []), { id, label, state: "run" as const }].slice(-12),
            }));
            const toolId = uid("part");
            toolParts.set(id, toolId);
            patchSkyMessage((message) => ({
              ...message,
              parts: [
                ...message.parts,
                {
                  id: toolId,
                  kind: "tool" as const,
                  tool: "preview" as const,
                  name: "sky",
                  label,
                  state: "run" as const,
                },
              ],
            }));
          },
          onStepDone: (id, _label, ok) => {
            patchNotch((message) => ({
              ...message,
              steps: (message.steps ?? []).map((step) =>
                step.id === id
                  ? { ...step, state: ok ? ("done" as const) : ("error" as const) }
                  : step,
              ),
            }));
            const toolId = toolParts.get(id);
            if (!toolId) return;
            patchSkyMessage((message) => ({
              ...message,
              parts: message.parts.map((part) =>
                part.id === toolId && part.kind === "tool"
                  ? { ...part, state: ok ? ("done" as const) : ("error" as const) }
                  : part,
              ),
            }));
          },
        }, skyController.signal, skyModel);
        if (runs.current[skySession] === skyController) delete runs.current[skySession];
        const skyReply = result.reply.trim();
        if (skyReply && !textPartId) {
          patchSkyMessage((message) => ({
            ...message,
            parts: [
              ...message.parts,
              { id: uid("part"), kind: "text" as const, text: skyReply },
            ],
          }));
        }
        patchSkyMessage((message) => ({
          ...message,
          streaming: false,
          durationMs: Date.now() - started,
          tokens: 0,
          parts:
            result.error && !skyReply
              ? [
                  ...message.parts,
                  {
                    id: uid("part"),
                    kind: "note" as const,
                    text:
                      result.error === "Stopped."
                        ? "Stopped."
                        : `Request failed. ${result.error}`,
                  },
                ]
              : message.parts,
        }));
        publishSnap({
          ...notchSnap,
          messages: notchSnap.messages.map((message) => ({
            ...message,
            text: "",
            steps: (message.steps ?? []).map((step) =>
              step.state === "run"
                ? { ...step, state: result.error ? ("error" as const) : ("done" as const) }
                : step,
            ),
          })),
          streaming: false,
          error: result.error,
          done: result.error ? null : { text: "Done", at: Date.now() },
          updatedAt: Date.now(),
        });
        if (state.settings.sound) playChime(state.settings.chimeDone, "done");
        return;
      }

      if (skill) {
        text = `${skill.instructions}\n\n${args ? `Task: ${args}` : "Apply this skill to the current workspace."}`;
      } else if (custom) {
        text = custom.template.includes("$ARGUMENTS")
          ? custom.template.replaceAll("$ARGUMENTS", args)
          : args
            ? `${custom.template}\n\n${args}`
            : custom.template;
      } else if (expansion) {
        text = args ? `${expansion}\n\nSpecifically: ${args}` : expansion;
      }

      // The Code assistant answers with edits, so its turns run as Build even
      // when the thread was started in Chat or Plan; otherwise every write is
      // denied and the model falls back to pasting the file into the reply.
      const agent = options.agent ?? existing?.agent ?? state.settings.defaultAgent;
      // Each product surface can choose its own model in Settings > Models.
      const task = options.routine
        ? ("routines" as const)
        : state.mode === "browser"
          ? ("browser" as const)
          : ("chat" as const);
      const fallback = resolveTaskModel(state.settings, task);
      const routed = options.routine
        ? { ...fallback, local: false }
        : chooseHybridRoute(
            state.settings as unknown as Parameters<typeof chooseHybridRoute>[0],
            text,
            fallback,
          );
      const provider = existing?.provider ?? routed.provider;
      const model = existing?.model || routed.model;
      // A new thread keeps the task model, so the next turn uses it too.
      const sessionId = existing
        ? existing.id
        : createSession(agent, provider, model, browserTurn ? { surface: "browser" } : undefined);
      const providerConfig = state.settings.providers[provider];
      // Demo builds answer every turn with the scripted reply; no key is needed.
      const live = DEMO || isConfigured(provider, providerConfig);
      const seesImages = canSeeImages(provider, model);
      const snapshot: Session | null = existing ?? null;
      const assistantId = uid("msg");
      const isNew = !existing || existing.messages.length === 0;

      // A text-only model rejects the whole request when a frame is attached,
      // so screen sharing only sends pixels to a model that can read them.
      // Only a browser stream is sampled here. The desktop screen assistant
      // takes its own screenshot when it is asked, so an idle main chat never
      // captures the Mac or lights up the recording indicator.
      const screen = state.settings.screenAccess && seesImages ? currentScreen() : null;
      let outgoing = attachments;
      const frame = screen ? await captureFrame(screen) : null;
      if (frame) {
        outgoing = [
          ...attachments,
          {
            id: uid("att"),
            name: "screen.jpg",
            size: frame.length,
            kind: "image",
            body: frame,
          },
        ];
      }

      if (existing) {
        updateSession(sessionId, (session) => ({
          ...session,
          past: [...(session.past ?? []), session.messages].slice(-20),
          future: [],
        }));
      }

      addMessage(sessionId, {
        id: uid("msg"),
        role: "user",
        parts: text ? [{ id: uid("part"), kind: "text", text }] : [],
        created: Date.now(),
        attachments: outgoing.length ? outgoing : undefined,
      });

      addMessage(sessionId, {
        id: assistantId,
        role: "assistant",
        parts: [],
        created: Date.now(),
        agent,
        provider,
        model,
        streaming: true,
      });

      updateSession(sessionId, (session) => ({
        ...session,
        updated: Date.now(),
        title:
          isNew && !routineTurn
            ? titleFrom(text || outgoing[0]?.name || "Attachment")
            : session.title,
      }));

      const controller = new AbortController();
      runs.current[sessionId] = controller;
      const started = Date.now();
      limitClock.current = { start: started, next: 5 * 60_000 };
      const patch = (updater: (message: Message) => Message) =>
        patchMessage(sessionId, assistantId, updater);

      // The notch follows a typed chat turn by its progress only: the steps in
      // flight, a Done line and any showcase card. What the user wrote and
      // what Lantas answers stay in this chat thread.
      const notchProgressSteps: NotchChatStep[] = [];
      let notchProgressShowcase: Showcase | null = null;
      const publishNotchProgress = (
        streamingNow: boolean,
        done: string | null = null,
        error = "",
      ) => {
        if (routineTurn || !isMacDesktop()) return;
        const next = progressNotchSnapshot({
          steps: notchProgressSteps,
          streaming: streamingNow,
          model,
          provider,
          showcase: notchProgressShowcase,
          done,
          error,
        });
        notchSnapshotRef.current = next;
        void pushNotchChat(next);
      };
      const setNotchStep = (
        id: string,
        change: Partial<NotchChatStep>,
        label = "",
        info: ReturnType<typeof notchStepInfo> | null = null,
      ) => {
        const index = notchProgressSteps.findIndex((step) => step.id === id);
        if (index >= 0) {
          notchProgressSteps[index] = { ...notchProgressSteps[index], ...change };
          return;
        }
        notchProgressSteps.push({
          id,
          label,
          state: change.state ?? "run",
          ...(info?.verb ? { verb: info.verb } : {}),
          ...(info?.target ? { target: info.target } : {}),
          ...(info?.app ? { app: info.app } : {}),
          ...(info?.symbol ? { symbol: info.symbol } : {}),
          ...change,
        });
        if (notchProgressSteps.length > 8) notchProgressSteps.splice(0, notchProgressSteps.length - 8);
      };
      publishNotchProgress(true);

      // Thinking arrives on its own provider channel. Keep it in one collapsed
      // part per stretch so it never crowds the answer or looks like output.
      let reasoningPartId: string | null = null;
      let reasoningStartedAt = 0;
      let reasoningBuffer = "";
      let reasoningFlush = 0;
      // Batching keeps one streamed thought from re-rendering the whole app
      // for every token. 70 ms is still faster than the eye reads.
      const flushReasoning = () => {
        if (reasoningFlush) {
          window.clearTimeout(reasoningFlush);
          reasoningFlush = 0;
        }
        if (!reasoningBuffer) return;
        const chunk = reasoningBuffer;
        reasoningBuffer = "";
        if (!reasoningPartId) {
          const id = uid("part");
          reasoningPartId = id;
          reasoningStartedAt = Date.now();
          patch((message) => ({
            ...message,
            parts: [
              ...message.parts,
              { id, kind: "reasoning", text: chunk, state: "run" as const },
            ],
          }));
          return;
        }
        const id = reasoningPartId;
        patch((message) => ({
          ...message,
          parts: message.parts.map((part) =>
            part.id === id && part.kind === "reasoning"
              ? { ...part, text: part.text + chunk }
              : part,
          ),
        }));
      };
      const closeReasoning = () => {
        flushReasoning();
        if (!reasoningPartId) return;
        const id = reasoningPartId;
        const durationMs = reasoningStartedAt ? Date.now() - reasoningStartedAt : undefined;
        reasoningPartId = null;
        reasoningStartedAt = 0;
        patch((message) => ({
          ...message,
          parts: message.parts.map((part) =>
            part.id === id && part.kind === "reasoning"
              ? { ...part, state: "done" as const, durationMs }
              : part,
          ),
        }));
      };
      const appendReasoning = (chunk: string) => {
        if (!chunk) return;
        reasoningBuffer += chunk;
        if (!reasoningFlush) reasoningFlush = window.setTimeout(flushReasoning, 70);
      };

      try {
        if (live) {
          let textPartId: string | null = null;
          let streamed = "";
          let inputTokens = 0;
          let outputTokens = 0;
          let spentInput = 0;
          let spentOutput = 0;
          let usageSeen = false;
          let editedFiles = 0;
          let actedTools = 0;
          const toolNames = new Map<string, string>();
          const toolArgs = new Map<string, Record<string, unknown>>();
          let browserStarted = false;
          let browserToolRan = false;
          const browserToolIds = new Set<string>();

          const images = outgoing
            .filter((file) => file.kind === "image")
            .map((file) => parseImage(file.body))
            .filter((image): image is { mime: string; data: string } => Boolean(image))
            .slice(0, 4);
          const fileText = outgoing
            .filter((file) => file.kind === "text")
            .map((file) => `<file name="${file.name}">\n${file.body.slice(0, 24_000)}\n</file>`)
            .join("\n\n");
          // Cursor-style @ mentions put the file itself in the turn, not just
          // its name. The agent can still read more with its tools.
          const mentioned = Array.from(text.matchAll(/@([\w./-]+)/g))
            .map((match) => match[1])
            .filter((path, index, all) => all.indexOf(path) === index)
            .map((path) =>
              state.workspace.find(
                (file) => !file.dir && !file.binary && file.path === path,
              ),
            )
            .filter((file): file is WorkspaceFile => Boolean(file))
            .slice(0, 5);
          const mentionText = mentioned
            .map(
              (file) =>
                `<file name="${file.path}">\n${file.text.slice(0, 24_000)}\n</file>`,
            )
            .join("\n\n");
          // In Browser mode the page is the subject of the request. Re-read it
          // at send time so "do this here" always means the tab on screen,
          // even if the cached context was captured before the last click.
          let page = getElContext();
          if (
            !routineTurn &&
            state.mode === "browser" &&
            state.browserUrl &&
            page?.url !== state.browserUrl
          ) {
            try {
              const fresh = await readPage(state.browserUrl);
              if (fresh?.url) {
                page = fresh;
                setElContext(fresh);
              }
            } catch {
              /* some sites block extraction; keep the last page context */
            }
          }
          const wantsPage =
            !routineTurn &&
            Boolean(page) &&
            (state.mode === "browser" ||
              /this page|the page|article|website|site|el\b/i.test(text));
          const pageText =
            wantsPage && page
              ? `<el_page url="${page.url}" title="${page.title}">\n${page.text.slice(0, 12_000)}\n</el_page>`
              : "";
          const asksAboutAccess =
            /access|connect|integrat|composio|gmail|slack|notion|inbox|email|e-mail|mail/i.test(
              text,
            );
          let connectionsText = "";
          if (asksAboutAccess) {
            const composio = getComposio();
            const lines: string[] = [];
            let activeComposio: string[] = [];
            let composioListed = true;
            lines.push(`composio_key: ${composio ? "saved on this Mac" : "not saved"}`);
            if (composio) {
              try {
                const accounts = await listConnections();
                activeComposio = accounts
                  .filter((item) => String(item.status || "").toUpperCase() === "ACTIVE")
                  .map((item) => item.toolkit);
                lines.push(`composio_accounts: ${activeComposio.join(", ") || "none"}`);
              } catch {
                composioListed = false;
                lines.push("composio_accounts: could not be listed just now");
              }
            }
            const gmailActive = activeComposio.some((name) => /gmail/i.test(name));
            const googleToken = Boolean(getGoogleToken());
            if (gmailActive) {
              lines.push(
                "gmail: connected through Composio — send and read mail with the integrations tool (action \"run\", toolkit \"gmail\", tool \"GMAIL_SEND_EMAIL\")",
              );
            } else if (googleToken) {
              lines.push(
                "gmail: Google account connected for read-only inbox access; sending mail needs Composio Gmail",
              );
            } else if (composio && composioListed) {
              lines.push("gmail: not connected (Composio is saved, but no Gmail account is active yet)");
            } else {
              lines.push("gmail: not connected");
            }
            lines.push(
              "note: when a toolkit is active in composio_accounts, it IS connected. Use the integrations tool instead of saying it is not connected.",
            );
            connectionsText = `<connections>\n${lines.join("\n")}\n</connections>`;
          }

          // Mail is read on demand through the integrations tool, with
          // pagination. Dumping a truncated inbox here made the assistant
          // believe the mailbox only held six messages.
          const userTurn = {
            role: "user" as const,
            content:
              [text, fileText, mentionText, pageText, connectionsText]
                .filter(Boolean)
                .join("\n\n") || "(attachment)",
            ...(images.length ? { images } : {}),
          };
          // Cloud models get the whole thread (up to a very large budget).
          // Local models have a small context window, so they get the last
          // turns plus a richer running summary of everything older.
          const smallContext =
            provider === "lantas" || provider === "ollama" || provider === "lmstudio";
          const context = snapshot
            ? buildHistoryContext(
                snapshot,
                smallContext ? 10 : 400,
                smallContext ? 9_000 : 600_000,
              )
            : { turns: [], summary: "" };
          const history = snapshot ? [...context.turns, userTurn] : [userTurn];

          let gitContext = "";
          if (inTauri() && state.workspaceRoot) {
            try {
              const status = await gitStatus(state.workspaceRoot);
              if (status.repo) {
                const changes = status.files
                  .slice(0, 20)
                  .map((file) => `${file.staged ? "staged" : "unstaged"} ${file.status} ${file.path}`);
                const commits = status.commits
                  .slice(0, 5)
                  .map((commit) => `${commit.hash.slice(0, 7)} ${commit.subject}`);
                gitContext = [
                  `branch: ${status.branch}${status.upstream ? ` -> ${status.upstream}` : ""}`,
                  status.ahead || status.behind
                    ? `ahead ${status.ahead}, behind ${status.behind}`
                    : "",
                  changes.length ? `changed files:\n${changes.join("\n")}` : "working tree clean",
                  commits.length ? `recent commits:\n${commits.join("\n")}` : "",
                ]
                  .filter(Boolean)
                  .join("\n");
              }
            } catch (error) {
              gitContext = `git status unavailable: ${
                error instanceof Error ? error.message : String(error)
              }`;
            }
          }

          // The summary covers exactly the turns that did not fit in the live
          // history, for local and cloud models alike.
          const runningSummary = smallContext
            ? context.summary.slice(-5_000)
            : context.summary;
          const browserMode = browserTurn;
          let system = browserMode
            ? buildBrowserSystemPrompt(
                snapshot ?? ({ cwd: "~/dev/lantas", branch: "main", agent } as Session),
                page,
              )
            : snapshot
              ? buildSystemPrompt(
                  { ...snapshot, agent },
                  state.skills,
                  state.workspace,
                  gitContext,
                  runningSummary,
                  Boolean(state.workspaceRoot || snapshot.project),
                  smallContext,
                )
              : buildSystemPrompt(
                  { cwd: "~/dev/lantas", branch: "main", agent } as Session,
                  state.skills,
                  state.workspace,
                  gitContext,
                  "",
                  Boolean(state.workspaceRoot || existing?.project),
                  smallContext,
                );
          if (!seesImages) {
            system += [
              "",
              "This model cannot see images. Never call browser screenshot and never expect a picture.",
              "Read pages as text with browser snapshot, extract, find or execute, which return the page text and numbered controls.",
            ].join("\n");
          }
          const liveMcp = effectiveMcpServers(state.mcpServers, state.workspace);
          if (liveMcp.length) {
            system += [
              "",
              `MCP servers connected: ${liveMcp
                .map((server) => `${server.name} (${server.transport})`)
                .join(", ")}.`,
              'Read one with {"action":"tools","server":"<name>"}, then run a tool with {"action":"call","server":"<name>","tool":"<tool>","arguments":{…}}. Read the list before you call, and pass arguments exactly as its schema asks.',
            ].join("\n");
          }
          const projectMcp = projectMcpDetails(state.workspace);
          if (projectMcp.warnings.length) {
            system += [
              "",
              "Project MCP config warnings:",
              ...projectMcp.warnings.map((warning) => `- ${warning}`),
            ].join("\n");
          }

          const toolFiles: WorkspaceFile[] = [...state.workspace];
          // The open project can change mid-turn when the model clones a GitHub
          // repository: active.root follows it, and toolCtx.root is updated too.
          // A project thread works in its own folder even during the one render
          // before the folder switch finishes.
          const active = { root: snapshot?.project || state.workspaceRoot };
          const shellPart = { current: null as string | null };
          // The checklist is shared live with the panel and the model: keep a
          // local copy so back-to-back todo calls in one turn see each other.
          let todosLive: Todo[] = snapshot?.todos ?? [];
          let todosTouched = false;
          const toolCtx: ToolContext = {
            files: toolFiles,
            root: active.root,
            agent,
            skills: state.skills,
            task: text,
            vision: seesImages,
            // The screen card is not the only place with eyes: with Screen
            // access on, a Chat turn can look at the live desktop and, when
            // Computer control is on, act on it through the same screen tool.
            // With Screen access off, file and app actions still work, so
            // “open Logi Options” does not need the card first.
            // Browser mode is its own world: the desktop screen and the
            // computer pointer are not part of it at all.
            screen: browserMode
              ? undefined
              : inTauri()
                ? state.settings.computerControl
                  ? state.settings.screenAccess
                    ? "control"
                    : "input"
                  : state.settings.screenAccess
                    ? "read"
                    : "files"
                : undefined,
            // Outside the browser panel there is no Act switch to read, so the
            // app-wide Computer control grant is what lets a Chat turn act.
            drive: browserMode ? undefined : state.settings.computerControl,
            // The question form lives at App level now, so any surface can ask
            // instead of ending the turn with "please type your password here".
            askUser: (question, kind, extra) => {
              if (state.settings.sound) playChime(state.settings.chimeAsk, "ask");
              return askUser({ question, kind, ...extra }, controller.signal);
            },
            settings: {
              theme: state.settings.theme,
              reduceMotion: state.settings.reduceMotion,
              notifications: state.settings.notifications,
              sendOnEnter: state.settings.sendOnEnter,
              defaultAgent: state.settings.defaultAgent,
              provider,
              model,
              accent: state.settings.accent,
              chatSize: state.settings.chatSize,
              // Getters read the live settings, so back-to-back look changes
              // in one turn build on each other instead of a stale copy.
              get ui() {
                return stateRef.current.settings.ui ?? {};
              },
              get themePack() {
                return stateRef.current.settings.themePack ?? null;
              },
            },
            updateSettings: (patch) => setSettings(patch as never),
            // Look and theme changes are a Lantas chat feature only.
            uiCustomize: true,
            openSettings: (tab) => openSettings(tab as never),
            get todos() {
              const current = stateRef.current.sessions.find((item) => item.id === sessionId);
              return current ? current.todos : todosLive;
            },
            setTodos: (todos) => {
              todosTouched = true;
              todosLive = todos;
              updateSession(sessionId, (current) => ({ ...current, todos }));
            },
            appControl: async (action, params) => {
              const outcome = await appControlRef.current(action, params, sessionId);
              // A project created or opened this way becomes the turn's
              // workspace right away, so a file written in the same turn
              // lands in the new folder.
              if (outcome.ok && outcome.projectRoot && outcome.projectRoot !== active.root) {
                const next = await readWorkspaceAt(outcome.projectRoot).catch(() => null);
                if (next) {
                  active.root = outcome.projectRoot;
                  toolCtx.root = outcome.projectRoot;
                  toolFiles.splice(0, toolFiles.length, ...next.files);
                }
              }
              return outcome;
            },
            // Getters read the live settings: a setting changed mid-turn (for
            // example file and terminal access granted when a project opens)
            // applies to the very next tool call.
            grants: {
              get files() {
                return stateRef.current.settings.fileAccess;
              },
              get terminal() {
                return stateRef.current.settings.terminalAccess;
              },
              get control() {
                return stateRef.current.settings.computerControl;
              },
            },
            mcpServers: liveMcp,
            readFile: async (path) => readWorkspacePath(active.root, path),
            // “Any file” means an absolute path is not a dead end: read and
            // write through the FS plugin, which the capability allows across
            // the home folder. A refusal becomes a plain tool error.
            readAbsoluteFile: async (path) => {
              try {
                const fs = await import("@tauri-apps/plugin-fs");
                const { homeDir } = await import("@tauri-apps/api/path");
                const full = path.startsWith("~/")
                  ? `${(await homeDir()).replace(/\/$/, "")}/${path.slice(2)}`
                  : path;
                return await fs.readTextFile(full);
              } catch {
                return null;
              }
            },
            readAbsoluteImage: async (path) => {
              try {
                const fs = await import("@tauri-apps/plugin-fs");
                const { homeDir } = await import("@tauri-apps/api/path");
                const full = path.startsWith("~/")
                  ? `${(await homeDir()).replace(/\/$/, "")}/${path.slice(2)}`
                  : path;
                const bytes = await fs.readFile(full);
                const lower = full.toLowerCase();
                const mime = lower.endsWith(".png")
                  ? "image/png"
                  : lower.endsWith(".webp")
                    ? "image/webp"
                    : lower.endsWith(".gif")
                      ? "image/gif"
                      : "image/jpeg";
                let binary = "";
                for (let index = 0; index < bytes.length; index += 0x8000) {
                  binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
                }
                return { mime, data: btoa(binary) };
              } catch {
                return null;
              }
            },
            writeAbsoluteFile: async (path, content) => {
              try {
                const fs = await import("@tauri-apps/plugin-fs");
                const { homeDir } = await import("@tauri-apps/api/path");
                const full = path.startsWith("~/")
                  ? `${(await homeDir()).replace(/\/$/, "")}/${path.slice(2)}`
                  : path;
                const parent = full.slice(0, full.lastIndexOf("/"));
                if (parent) {
                  await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
                }
                await fs.writeTextFile(full, content);
                return true;
              } catch (error) {
                notify(
                  `Could not write ${path}: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  "error",
                );
                return false;
              }
            },
            // Binary files for the pdf tool: read an existing PDF, write an
            // edited one. Paths follow the other file tools: workspace-relative,
            // absolute, or starting with ~/.
            readBytes: async (path) => {
              try {
                const fs = await import("@tauri-apps/plugin-fs");
                const { homeDir } = await import("@tauri-apps/api/path");
                let full = path;
                if (full.startsWith("~/")) {
                  full = `${(await homeDir()).replace(/\/$/, "")}/${full.slice(2)}`;
                } else if (!full.startsWith("/")) {
                  const root = (state.workspaceRoot || "").replace(/\/$/, "");
                  if (!root) return null;
                  full = `${root}/${full.replace(/^\.\//, "")}`;
                }
                const bytes = await fs.readFile(full);
                return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
              } catch {
                return null;
              }
            },
            writeBytes: async (path, bytes) => {
              try {
                const fs = await import("@tauri-apps/plugin-fs");
                const { homeDir } = await import("@tauri-apps/api/path");
                let full = path;
                if (full.startsWith("~/")) {
                  full = `${(await homeDir()).replace(/\/$/, "")}/${full.slice(2)}`;
                } else if (!full.startsWith("/")) {
                  const root = (state.workspaceRoot || "").replace(/\/$/, "");
                  if (!root) {
                    notify(`Could not write ${path}: open a folder first`, "error");
                    return false;
                  }
                  full = `${root}/${full.replace(/^\.\//, "")}`;
                }
                const parent = full.slice(0, full.lastIndexOf("/"));
                if (parent) {
                  await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
                }
                await fs.writeFile(full, bytes);
                return true;
              } catch (error) {
                notify(
                  `Could not write ${path}: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  "error",
                );
                return false;
              }
            },
            openPreview: (url) => {
              // Open beside the thread the user is in. The Browser tab is one
              // click away, but the turn never yanks them out of Chat or Code.
              setBrowserUrl(url);
              if (state.mode !== "browser") {
                setMiniPreview({ url, nonce: Date.now() });
              }
            },
            onShellLine: (line) => {
              const partId = shellPart.current;
              if (!partId) return;
              patch((message) => ({
                ...message,
                parts: message.parts.map((part) =>
                  part.id === partId && part.kind === "shell"
                    ? { ...part, output: [...part.output, line].slice(-240) }
                    : part,
                ),
              }));
            },
            saveFile: async (path, content) => {
              const index = toolFiles.findIndex((file) => file.path === path);
              const entry: WorkspaceFile = {
                id: index >= 0 ? toolFiles[index].id : path,
                name: path.split("/").pop() ?? path,
                path,
                size: content.length,
                text: content,
                added: Date.now(),
              };
              if (index >= 0) toolFiles[index] = entry;
              else toolFiles.push(entry);
              // Every assistant edit is reviewable in place. The file is
              // written immediately so a following command or test sees it;
              // Keep clears the review, Discard restores the before state.
              stageChange(path, content);
              patchWorkspaceFile(path, content);
              try {
                const written = await writeWorkspacePath(active.root, path, content);
                if (written) stageChange(path, content, true);
                return written;
              } catch (error) {
                notify(
                  `Could not write ${path}: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  "error",
                );
                return false;
              }
            },
          };

          toolCtx.openProject = async (root, label) => {
            if (!root || !inTauri()) return false;
            try {
              const next = await readWorkspaceWithExtras(root);
              if (!next) return false;
              clearExtraWorkspaceFolders();
              active.root = root;
              toolCtx.root = root;
              toolFiles.splice(0, toolFiles.length, ...next.files);
              setWorkspace(next.name, next.files, root);
              setSettings({ fileAccess: true });
              addProject(next.name, root);
              updateSession(sessionId, (session) => ({ ...session, project: root }));
              notify(`${label ?? next.name} is now the open project`);
              return true;
            } catch (error) {
              notify(
                `Could not open ${root}: ${error instanceof Error ? error.message : String(error)}`,
                "error",
              );
              return false;
            }
          };
          toolCtx.deleteFile = async (path) => {
            try {
              await deleteWorkspacePath(active.root, path);
              removeWorkspaceFile(path);
              const index = toolFiles.findIndex((file) => file.path === path);
              if (index >= 0) toolFiles.splice(index, 1);
              return true;
            } catch (error) {
              notify(
                `Could not delete ${path}: ${error instanceof Error ? error.message : String(error)}`,
                "error",
              );
              return false;
            }
          };
          toolCtx.listAbsoluteDir = async (path) => {
            try {
              const fs = await import("@tauri-apps/plugin-fs");
              const { homeDir } = await import("@tauri-apps/api/path");
              const full = path.startsWith("~/")
                ? `${(await homeDir()).replace(/\/$/, "")}/${path.slice(2)}`
                : path;
              const entries = await fs.readDir(full);
              return entries.map((entry) => ({ name: entry.name, dir: Boolean(entry.isDirectory) }));
            } catch {
              return null;
            }
          };

          const toolKind = (
            name: string,
          ): "read" | "grep" | "edit" | "terminal" | "web" | "plan" | "git" | "preview" => {
            if (name === "read" || name === "list") return "read";
            if (name === "grep" || name === "glob" || name === "semantic_search") return "grep";
            if (name === "edit" || name === "write" || name === "apply_patch") return "edit";
            if (name === "terminal") return "terminal";
            if (name === "git") return "git";
            if (name === "preview" || name === "show") return "preview";
            if (name === "browser" || name === "integrations") return "web";
            return "plan";
          };

          // The reply streams token by token, but React only needs to paint
          // it about 14 times a second. Buffer the chunks and paint once per
          // 70 ms; `streamed` stays complete for titles, voice and history.
          let textBuffer = "";
          let textFlush = 0;
          const flushText = () => {
            if (textFlush) {
              window.clearTimeout(textFlush);
              textFlush = 0;
            }
            if (!textBuffer) return;
            const chunk = textBuffer;
            textBuffer = "";
            if (!textPartId) {
              const id = uid("part");
              textPartId = id;
              patch((message) => ({
                ...message,
                parts: [...message.parts, { id, kind: "text", text: chunk }],
              }));
            } else {
              const id = textPartId;
              patch((message) => ({
                ...message,
                parts: message.parts.map((part) =>
                  part.id === id && part.kind === "text"
                    ? { ...part, text: part.text + chunk }
                    : part,
                ),
              }));
            }
          };
          const appendText = (chunk: string) => {
            if (!chunk) return;
            closeReasoning();
            streamed += chunk;
            textBuffer += chunk;
            if (!textFlush) textFlush = window.setTimeout(flushText, 70);
          };

          // The local browser engine runs browser-use with this session's own
          // provider and key, so a delegated browsing task needs no extra setup.
          setEngineModel({ provider, model, config: providerConfig });

          // Every step's wall-clock time, so the transcript can show the same
          // “Worked for 2s · 4 steps” timeline the user asked for.
          const toolStarted = new Map<string, number>();
          // A routine has no one to click "keep going", so it may extend its
          // own step budget twice and then stops cleanly.
          let routineExtraSteps = 0;

          const turnOptions: Parameters<typeof runToolLoop>[0] = {
            provider,
            config: providerConfig,
            model,
            subagent: (() => {
              const picked = resolveTaskModel(state.settings, "subagent");
              const subConfig = state.settings.providers[picked.provider];
              return subConfig
                ? { provider: picked.provider, config: subConfig, model: picked.model }
                : undefined;
            })(),
            system,
            messages: history,
            ctx: toolCtx,
            rules: browserMode
              ? [
                  ...defaultRules(state.settings.permissionMode, agent === "build"),
                  ...(state.settings.allowedRules ?? []),
                  // The browser panel has its own Ask/Act switch. Respect it
                  // instead of the coding agent's read-only rules, so Act in a
                  // Chat thread can still click and type. It stays after the
                  // saved rules, so “Always allow” cannot override it.
                  {
                    tool: "browser",
                    pattern: "*",
                    effect: aiDriving() ? "allow" : "deny",
                  },
                  { tool: "browser", pattern: "snapshot", effect: "allow" },
                  { tool: "browser", pattern: "extract", effect: "allow" },
                  // Local 3D builds are always allowed in Browser mode too.
                  { tool: "model3d", pattern: "openscad*", effect: "allow" as const },
                  { tool: "model3d", pattern: "scad*", effect: "allow" as const },
                  { tool: "model3d", pattern: "compile*", effect: "allow" as const },
                  // A question is a reply prompt, not a page action, so it does
                  // not need the computer-control approval sheet.
                  { tool: "ask_user", pattern: "*", effect: "allow" },
                ]
              : [
                  ...defaultRules(state.settings.permissionMode, agent === "build"),
                  // Computer control is the grant for acting on the Mac. Once
                  // it is on, Chat and Plan can use the computer tool too, not
                  // only Build; asking again for every click is a second consent
                  // for the same permission. Saved rules can still deny one.
                  ...(state.settings.computerControl
                    ? [
                        { tool: "browser", pattern: "*", effect: "allow" as const },
                        { tool: "computer", pattern: "*", effect: "allow" as const },
                        { tool: "screen", pattern: "*", effect: "allow" as const },
                      ]
                    : []),
                  ...(state.settings.allowedRules ?? []),
                  // OpenSCAD builds a local STL and nothing else. A stale saved
                  // deny rule must never block 3D model creation, so the local
                  // allow sits after the saved rules.
                  { tool: "model3d", pattern: "openscad*", effect: "allow" as const },
                  { tool: "model3d", pattern: "scad*", effect: "allow" as const },
                  { tool: "model3d", pattern: "compile*", effect: "allow" as const },
                ],
            only: browserMode ? ["browser", "ask_user"] : undefined,
            // Building a real project takes many small tool steps: read, plan,
            // write several files in pieces, run the check, fix, review. The
            // old cap of 10 ended most builds halfway.
            maxSteps: browserMode ? 10 : 40,
            signal: controller.signal,
            approve: (call, resource) => {
              // A routine runs in the background, where no approval card can be
              // answered. It may use only what the user already granted; other
              // actions are declined so the run never hangs.
              if (options.routine) {
                if (["write", "edit", "apply_patch", "pdf", "model3d"].includes(call.name)) {
                  return Promise.resolve(state.settings.fileAccess);
                }
                if (call.name === "deliver") return Promise.resolve(true);
                if (call.name === "terminal" || call.name === "cli") {
                  return Promise.resolve(state.settings.terminalAccess);
                }
                if (["screen", "app_bridge", "browser", "sandbox", "computer"].includes(call.name)) {
                  return Promise.resolve(state.settings.computerControl);
                }
                return Promise.resolve(false);
              }
              if (browserMode && !["browser", "ask_user"].includes(call.name)) {
                return Promise.resolve(false);
              }
              return requestApproval(call, resource, {
                sessionId,
                messageId: assistantId,
              });
            },
            onText: appendText,
            onReasoning: appendReasoning,
            onToolStart: (id, call, label) => {
              flushText();
              closeReasoning();
              // The demo can speak, ask a question and then run steps in one
              // scripted turn: start a fresh text part after each step so the
              // reply stays in order and never joins two paragraphs.
              if (DEMO) textPartId = null;
              toolStarted.set(id, Date.now());
              toolNames.set(id, call.name);
              toolArgs.set(id, call.args);
              setNotchStep(id, { state: "run" }, label, notchStepInfo(call.name, call.args));
              publishNotchProgress(true);
              if (call.name === "browser") {
                browserToolRan = true;
                browserToolIds.add(id);
                const action = String(call.args.action ?? "browser step");
                const url = typeof call.args.url === "string" ? call.args.url : "";
                if (!browserStarted) {
                  browserStarted = true;
                  beginBrowserActivity(text, `${label || action}${url ? ` · ${url}` : ""}`);
                } else {
                  updateBrowserActivity({ action, status: label, url });
                }
              }
              const extra: Part[] = [];
              if (call.name === "terminal") {
                const partId = `${id}:shell`;
                shellPart.current = partId;
                extra.push({
                  id: partId,
                  kind: "shell",
                  command: String(call.args.command ?? ""),
                  output: [],
                  state: "run",
                });
              }
              patch((message) => {
                // A model that forgets the <tool_call> tags streams the raw JSON
                // before the parser recovers it. Do not leave that JSON in the
                // transcript once the tool card exists.
                const parts = message.parts.flatMap((part): Part[] => {
                  if (part.kind !== "text") return [part];
                  const text = part.text
                    .replace(/\s*\{\s*"(?:action|type|name)"[\s\S]*$/i, "")
                    .trimEnd();
                  return text ? [{ ...part, text }] : [];
                });
                return {
                  ...message,
                  parts: [
                    ...parts,
                    {
                      id,
                      kind: "tool",
                      tool: toolKind(call.name),
                      name: call.name,
                      brand: brandForTool(call.name, call.args),
                      label,
                      state: "run",
                    },
                    ...extra,
                  ],
                };
              });
            },
            onToolDone: (id, outcome, stateOfTool) => {
              const startedAt = toolStarted.get(id) ?? 0;
              const durationMs = startedAt ? Date.now() - startedAt : undefined;
              toolStarted.delete(id);
              const finishedTool = toolNames.get(id);
              toolNames.delete(id);
              const finishedArgs = toolArgs.get(id) ?? {};
              toolArgs.delete(id);
              setNotchStep(id, { state: stateOfTool === "error" ? "error" : "done" });
              if (outcome.ok && outcome.showcase) notchProgressShowcase = outcome.showcase;
              publishNotchProgress(true);
              const editedTool =
                finishedTool === "write" || finishedTool === "edit" || finishedTool === "apply_patch";
              if (outcome.ok && editedTool) {
                editedFiles += 1;
              }
              // Any other real action already did what the user asked: a
              // delivered slideshow, an opened app, a browser step, a command.
              if (
                outcome.ok &&
                !editedTool &&
                [
                  "deliver",
                  "pdf",
                  "model3d",
                  "screen",
                  "computer",
                  "app_bridge",
                  "browser",
                  "terminal",
                  "cli",
                  "git",
                  "github",
                  "sandbox",
                  "integrations",
                ].includes(finishedTool ?? "")
              ) {
                actedTools += 1;
              }
              // Anything previewable that was written or edited in the
              // workspace opens in the side Workbench by itself: HTML, SVG,
              // PDF, images, Markdown, CSV, Office files, audio, video, 3D.
              if (outcome.ok && editedTool) {
                const candidates = [
                  ...(outcome.changed?.path ? [outcome.changed.path] : []),
                  ...(outcome.paths ?? []),
                ];
                const previewPath = candidates.find((candidate) => {
                  if (candidate.startsWith("/") || candidate.startsWith("~/") || /^[A-Za-z]:\//.test(candidate)) return false;
                  const entry = previewExtensionCandidate(candidate);
                  return Boolean(entry && entry.enabled && entry.renderer !== "code");
                });
                if (previewPath) {
                  window.setTimeout(() => {
                    setPanelOpen(true);
                    openWorkbenchFile(previewPath);
                  }, 0);
                }
              }
              if (shellPart.current === `${id}:shell`) shellPart.current = null;
              if (browserToolIds.has(id)) {
                const page = getElContext();
                updateBrowserActivity({
                  status: outcome.summary,
                  url: page?.url,
                  title: page?.title,
                  error: !outcome.ok,
                });
                // Save the frame the page shows right now, so the chat
                // preview keeps the real page even where the native webview
                // cannot be overlaid (popup closed, sidebar moved, unfocused).
                void (async () => {
                  if (!inTauri()) return;
                  const shot = await elScreenshot();
                  if (shot) {
                    updateBrowserActivity({ preview: `data:image/jpeg;base64,${shot}` });
                  }
                })();
              }
              patch((message) => ({
                ...message,
                parts: message.parts.flatMap((part): Part[] => {
                  if (part.kind === "shell" && part.id === `${id}:shell` && outcome.shell) {
                    return [
                      {
                        ...part,
                        output: outcome.shell.output,
                        state: outcome.shell.state,
                        durationMs,
                      },
                    ];
                  }
                  if (part.id !== id || part.kind !== "tool") return [part];
                  const web =
                    finishedTool === "browser" ? browserWebInfo(finishedArgs, outcome) : null;
                  const next: Part = {
                    ...part,
                    detail: outcome.summary,
                    state: stateOfTool,
                    durationMs,
                    ...(web ?? {}),
                  };
                  const additions: Part[] = [];
                  if (outcome.diff) {
                    additions.push({
                      id: uid("part"),
                      kind: "diff",
                      path: outcome.diff.path,
                      added: outcome.diff.added,
                      removed: outcome.diff.removed,
                      lines: outcome.diff.lines,
                    });
                  }
                  if (outcome.ok && outcome.showcase) {
                    // Files found, an image or a chart: the same card in the
                    // chat and in the notch, with clickable rows.
                    additions.push({
                      id: uid("part"),
                      kind: "showcase",
                      showcase: outcome.showcase,
                    });
                  }
                  if (outcome.artifact) {
                    additions.push({
                      id: uid("part"),
                      kind: "artifact",
                      artifactId: outcome.artifact.id,
                      name: outcome.artifact.name,
                      format: outcome.artifact.format,
                      bytes: outcome.artifact.bytes,
                    });
                    // Show the new file beside the chat at once, like the
                    // side preview in GenOffice. The panel opens if it was
                    // closed and the artifact tab takes focus.
                    const artifact = outcome.artifact;
                    window.setTimeout(() => {
                      // Open the side panel first: a closed Workbench is not
                      // mounted to hear the tab event, so a new PDF or file
                      // must both open the panel and remember the tab.
                      setPanelOpen(true);
                      openWorkbenchArtifact(artifact.id, artifact.name, artifact.format);
                    }, 0);
                  }
                  if (
                    outcome.shell &&
                    !message.parts.some((item) => item.id === `${id}:shell`)
                  ) {
                    additions.push({
                      id: `${id}:shell`,
                      kind: "shell",
                      command: outcome.shell.command,
                      output: outcome.shell.output,
                      state: outcome.shell.state,
                    });
                  }
                  return [next, ...additions];
                }),
              }));
            },
            onNote: (note) =>
              patch((message) => ({
                ...message,
                parts: [...message.parts, { id: uid("part"), kind: "note", text: note }],
              })),
            onUsage: (usage) => {
              if (usage.input !== undefined) {
                inputTokens = usage.input;
                spentInput += usage.input;
                usageSeen = true;
              }
              if (usage.output !== undefined) {
                outputTokens = usage.output;
                spentOutput += usage.output;
                usageSeen = true;
              }
            },
            onLimit: options.routine
              ? async () => {
                  if (routineExtraSteps >= 2) return false;
                  routineExtraSteps += 1;
                  return true;
                }
              : requestMoreSteps,
          };

          const runTurn = (turns: ChatTurn[]) =>
            DEMO
              ? runDemoTurn({ ...turnOptions, messages: turns })
              : runToolLoop({ ...turnOptions, messages: turns });

          await runTurn(history).finally(() => {
            closeReasoning();
            if (browserToolRan) finishBrowserActivity("Browser task finished");
          });
          flushText();

          // A model that answers a change request with prose has not done the
          // work. Nudge it once to apply the edit with a real tool instead of
          // making the user copy the answer into files by hand.
          const askedForChange =
            /\b(add|build|change|convert|create|delete|edit|fix|implement|improve|make|move|refactor|remove|rename|replace|restyle|update|write)\b/i.test(
              text,
            );
          if (
            agent === "build" &&
            editedFiles === 0 &&
            actedTools === 0 &&
            askedForChange &&
            Boolean(active.root) &&
            !taskWantsArtifact(text) &&
            !controller.signal.aborted &&
            streamed.trim()
          ) {
            flushText();
            patch((message) => ({
              ...message,
              parts: [
                ...message.parts,
                {
                  id: uid("part"),
                  kind: "note",
                  text: "No file changed yet — asking the model to apply the edit.",
                },
              ],
            }));
            await runTurn([
              ...history,
              { role: "assistant", content: streamed.slice(-4_000) },
              {
                role: "user",
                content:
                  "You replied without changing a file. The user asked for a code change in this folder. Use read if you still need context, then call write or edit to make the change on disk. Do not repeat the file or the code in chat; apply it, then verify it.",
              },
            ]);
            flushText();
          }

          // Live "Money & RAM Saved" counter for the hybrid router.
          if (!options.routine) {
            try {
              const localRan =
                ["ollama", "lmstudio", "lantas"].includes(String(provider)) ||
                (Boolean(routed.local) && provider === routed.provider && model === routed.model);
              recordHybridResult({
                local: localRan,
                fallback: { provider: fallback.provider, model: fallback.model },
                localModel: ["ollama", "lmstudio", "lantas"].includes(String(provider))
                  ? model
                  : loadHybrid().localModel,
                inputTokens: inputTokens || undefined,
                outputTokens: outputTokens || undefined,
                inputChars: text.length,
                answerChars: streamed.length,
              });
            } catch {
              /* counters are best effort */
            }
          }

          // The project folder is always saved on disk. When the folder is
          // linked to GitHub with auto save on, every Build turn that changed
          // files is committed and pushed to the lantas/… branch too, like a
          // cloud coding agent. A failed push never hides the local edit.
          if (agent === "build" && editedFiles > 0 && active.root && inTauri()) {
            const linked = getLinkedRepo(active.root);
            if (linked?.autoPush) {
              try {
                const published = await publishLinkedRepo(active.root, {
                  message: `Update ${state.workspaceName || linked.name} from Lantas`,
                  text,
                });
                window.dispatchEvent(new CustomEvent("lantas:github-pushed", { detail: published }));
                notify(`Saved to GitHub: ${published.repo} · ${published.branch}`);
                patch((message) => ({
                  ...message,
                  parts: [
                    ...message.parts,
                    {
                      id: uid("part"),
                      kind: "note",
                      text: `Saved to GitHub: ${published.repo} · ${published.branch}${
                        published.committed ? "" : " (no new changes to commit)"
                      }`,
                    },
                  ],
                }));
              } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                window.dispatchEvent(
                  new CustomEvent("lantas:github-pushed", { detail: { error: reason } }),
                );
                notify(`GitHub save failed: ${reason}`, "error");
                patch((message) => ({
                  ...message,
                  parts: [
                    ...message.parts,
                    {
                      id: uid("part"),
                      kind: "note",
                      text: `Files are saved in the project folder, but the GitHub push failed: ${reason}`,
                    },
                  ],
                }));
              }
            }
          }

          // Real usage from the provider: every model round in the tool loop
          // adds its prompt and completion tokens to the total spent, and the
          // last round's input + output is what the context window holds now.
          flushText();
          // A checklist request always lands in the shared to-do list. If the
          // model wrote the list in its reply and never called the todo tool,
          // take the reply's items so the Context panel and the thread show it.
          if (!todosTouched && asksForTodoList(text)) {
            const captured = todosFromReply(streamed);
            if (captured.length >= 2) {
              const existing = new Set(todosLive.map((todo) => todo.text.trim().toLowerCase()));
              const added = captured.filter((todo) => !existing.has(todo.text.toLowerCase()));
              if (added.length > 0) {
                const list = [...todosLive.filter((todo) => todo.by === "user"), ...added];
                todosLive = list;
                updateSession(sessionId, (current) => ({ ...current, todos: list }));
              }
            }
          }
          const estimatedPrompt = Math.max(1, Math.round((system.length + text.length) / 4) + 200);
          const estimatedOutput = Math.max(1, Math.round(streamed.length / 4) + 20);
          const tokens = usageSeen && spentInput + spentOutput > 0 ? spentInput + spentOutput : estimatedPrompt + estimatedOutput;
          // The model names the chat with a short title once the first answer is in.
          {
            const finishedForTitle = stateRef.current.sessions.find((item) => item.id === sessionId);
            if (finishedForTitle && shouldAutoTitle(finishedForTitle)) {
              void generateChatTitle({
                userText: firstUserText(finishedForTitle) || text,
                assistantText: streamed,
                settings: stateRef.current.settings,
                session: finishedForTitle,
              })
                .then((title) => {
                  if (!title) return;
                  const latest = stateRef.current.sessions.find((item) => item.id === sessionId);
                  if (latest && shouldAutoTitle(latest)) renameSession(sessionId, title);
                })
                .catch(() => undefined);
            }
          }
          const contextTokens =
            usageSeen && inputTokens + outputTokens > 0
              ? inputTokens + outputTokens
              : estimatedPrompt + estimatedOutput;

          patch((message) => ({
            ...message,
            streaming: false,
            durationMs: Date.now() - started,
            tokens,
          }));
          updateSession(sessionId, (session) => ({
            ...session,
            tokens: session.tokens + tokens,
            contextTokens,
            lastInputTokens: usageSeen ? inputTokens : undefined,
            lastOutputTokens: usageSeen ? outputTokens : undefined,
            usageEstimated: !usageSeen,
            updated: Date.now(),
          }));
          publishNotchProgress(false, "Done");
          if (state.settings.sound) playChime(state.settings.chimeDone, "done");
          // A voice chat always reads its answer back and reopens the mic.
          // Spoken dictation follows the Speak replies switch. Typed turns
          // stay quiet.
          if (voiceMode) {
            if (streamed.trim()) void speakVoiceReply(streamed, state.settings.voice);
            else voiceBackToListening();
          } else if (options.spoken && state.settings.voice.speakReplies) {
            void speakFromSettings(streamed, state.settings.voice);
          }
        } else {
          const providerName =
            PROVIDERS.find((item) => item.id === provider)?.name ?? provider;
          patch((message) => ({
            ...message,
            streaming: false,
            durationMs: Date.now() - started,
            parts: [
              ...message.parts,
              {
                id: uid("part"),
                kind: "note",
                text: `No ${providerName} model is connected. Open Settings → Providers, add a key or start a local model, then send again. Lantas does not simulate runs.`,
              },
            ],
          }));
          publishNotchProgress(false, null, "No model is connected");
          if (voiceMode) voiceBackToListening();
        }

        if (state.settings.notifications) {
          // The finished notice lives in the notch now: it comes back with a
          // small “Done” line while collapsed, not a separate popup.
          void notchSetDone("Done");
        }
      } catch (error) {
        closeReasoning();
        const aborted = error instanceof DOMException && error.name === "AbortError";
        if (aborted) cancelPendingApproval();
        if (!aborted && state.settings.sound) playChime(state.settings.chimeError, "error");
        const detail =
          error instanceof Error ? error.message.slice(0, 400) : String(error).slice(0, 400);
        publishNotchProgress(false, aborted ? "Stopped" : null, aborted ? "" : detail);

        patch((message) =>
          aborted
            ? {
                ...message,
                streaming: false,
                interrupted: true,
                parts: message.parts.length
                  ? message.parts
                  : [
                      {
                        id: uid("part"),
                        kind: "note",
                        text: "Stopped before anything streamed.",
                      },
                    ],
              }
            : {
                ...message,
                streaming: false,
                parts: [
                  ...message.parts,
                  { id: uid("part"), kind: "note", text: `Request failed. ${detail}` },
                ],
              },
        );
        if (voiceMode) voiceBackToListening();
      } finally {
        if (runs.current[sessionId] === controller) delete runs.current[sessionId];
      }
    },
    [
      activeSession,
      addMessage,
      createSession,
      patchMessage,
      runCommand,
      state.settings.defaultAgent,
      state.settings.defaultModel,
      state.settings.defaultProvider,
      state.settings.notifications,
      state.settings.sound,
      state.settings.voice,
      state.settings.chimeDone,
      state.settings.chimeError,
      state.settings.chimeAsk,
      state.settings.providers,
      state.settings.screenAccess,
      state.settings.permissionMode,
      state.commands,
      state.skills,
      state.workspace,
      state.workspaceRoot,
      state.mode,
      state.sessions,
      notify,
      requestMoreSteps,
      patchWorkspaceFile,
      stageChange,
      requestApproval,
      cancelPendingApproval,
      updateSession,
    ],
  );

  useEffect(() => {
    handleSendRef.current = handleSend;
  }, [handleSend]);

  /**
   * Runs one routine as a real Lantas turn in its own background thread. The
   * thread lands in Chats, so the user can open it from the routine's log.
   */
  const runRoutine = useCallback(
    async (routine: Routine) => {
      if (activeRoutines.current.has(routine.id)) return;
      const current = stateRef.current;
      const routineModel = resolveTaskModel(current.settings, "routines");
      const provider = routineModel.provider;
      const model = routineModel.model;
      const config = current.settings.providers[provider];
      if (!config || !isConfigured(provider, config)) {
        const blocked = startRun(routine.id);
        finishRun(blocked, {
          status: "failed",
          summary: "No model is connected. Add a key in Settings > Providers, or start a local model, then run it again.",
        });
        if (routine.notify) notify(`Routine did not run: ${routine.name}`, "error");
        return;
      }
      activeRoutines.current.add(routine.id);
      setRoutineRunning((prev) => ({ ...prev, [routine.id]: true }));
      const runId = startRun(routine.id);
      const title = routine.name.trim().slice(0, 64) || "Routine";
      const sessionId = createSession("build", provider, model, {
        title,
        background: true,
      });
      const synthetic: Session = {
        id: sessionId,
        title,
        cwd: current.workspaceRoot || "~/dev/lantas",
        branch: "main",
        created: Date.now(),
        updated: Date.now(),
        messages: [],
        todos: [],
        files: [],
        tokens: 0,
        contextWindow: 200_000,
        cost: 0,
        agent: "build",
        provider,
        model,
        surface: "chat",
      };
      try {
        await handleSendRef.current(routine.prompt, [], {
          base: synthetic,
          agent: "build",
          routine: true,
        });
        // Let React flush the final message patches before reading the reply.
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
        const finished = stateRef.current.sessions.find((item) => item.id === sessionId);
        const assistant = [...(finished?.messages ?? [])]
          .reverse()
          .find((message) => message.role === "assistant");
        const parts = assistant?.parts ?? [];
        const reply = parts
          .filter((part) => part.kind === "text" || part.kind === "note")
          .map((part) => (part.kind === "text" || part.kind === "note" ? part.text : ""))
          .filter(Boolean)
          .join("\n")
          .trim();
        const failed = parts.some(
          (part) =>
            part.kind === "note" &&
            /^Request failed\.|Stopped before anything streamed|model is connected|not connected|could not|no reply/i.test(
              part.text.trim(),
            ),
        );
        finishRun(runId, {
          status: failed ? "failed" : "done",
          sessionId,
          summary: (reply || "Finished with no reply.").slice(0, 600),
        });
        if (routine.notify) {
          const message = failed
            ? `Routine needs attention: ${routine.name}`
            : `Routine finished: ${routine.name}`;
          notify(message, failed ? "error" : "default");
          if (
            !document.hasFocus() &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            new Notification("Lantas", { body: message });
          }
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        finishRun(runId, { status: "failed", sessionId, summary: reason.slice(0, 600) });
        if (routine.notify) notify(`Routine failed: ${routine.name}`, "error");
      } finally {
        activeRoutines.current.delete(routine.id);
        setRoutineRunning((prev) => {
          const next = { ...prev };
          delete next[routine.id];
          return next;
        });
      }
    },
    [createSession, notify],
  );
  const runRoutineRef = useRef(runRoutine);
  runRoutineRef.current = runRoutine;

  // Every 30 seconds, start any routine that is due. The cron helper advances
  // nextRunAt before returning it, so one run fires one time only.
  useEffect(() => {
    // A run left "running" by a closed app must not keep Run now locked.
    recoverInterruptedRuns();
    const check = () => {
      for (const routine of tickRoutines(Date.now())) {
        void runRoutineRef.current(routine);
      }
    };
    // Start the first check after mount settles. React StrictMode remounts
    // effects once in development, and a run started before that would be
    // aborted by the unmount cleanup below.
    const first = window.setTimeout(check, 0);
    const timer = window.setInterval(check, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  // The routine tool lets the user (or the notch) run a routine by asking.
  // The event keeps that on the same path as the Run now button.
  useEffect(() => {
    const onRun = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      const routine = loadRoutines().find((item) => item.id === id);
      if (routine) void runRoutineRef.current(routine);
    };
    window.addEventListener("lantas:run-routine", onRun);
    return () => window.removeEventListener("lantas:run-routine", onRun);
  }, []);

  // A queued follow-up goes out as soon as the current turn stops streaming.
  // This effect sits after the ref update so it calls the fresh handleSend.
  useEffect(() => {
    if (!queuedSend) return;
    // The session changed or was closed: drop the queued follow-up.
    if (!activeSession || activeSession.id !== queuedSend.sessionId) {
      setQueuedSend(null);
      return;
    }
    if (streaming) return;
    const next = queuedSend;
    setQueuedSend(null);
    void handleSendRef.current(next.text, next.attachments);
  }, [queuedSend, activeSession, streaming]);

  /**
   * Editing a message is a rewind plus a fresh turn: the edited text replaces
   * the old message and everything after it, so the answer matches the edit.
   */
  const editMessage = useCallback(
    (sessionId: string, messageId: string, text: string) => {
      const session = state.sessions.find((item) => item.id === sessionId);
      const index = session ? session.messages.findIndex((item) => item.id === messageId) : -1;
      const clean = text.trim();
      if (!session || index < 0 || !clean) return;
      const target = session.messages[index];
      const base: Session = { ...session, messages: session.messages.slice(0, index) };
      updateSession(sessionId, (current) => ({
        ...current,
        messages: current.messages.slice(0, index),
        past: [...(current.past ?? []), current.messages].slice(-20),
        future: [],
      }));
      void handleSendRef.current(clean, target.attachments ?? [], { base });
    },
    [state.sessions, updateSession],
  );

  /** Retry re-runs the user turn that produced this answer. */
  const retryMessage = useCallback(
    (sessionId: string, messageId: string) => {
      const session = state.sessions.find((item) => item.id === sessionId);
      const index = session ? session.messages.findIndex((item) => item.id === messageId) : -1;
      if (!session || index < 0) return;
      let userIndex = -1;
      for (let cursor = index; cursor >= 0; cursor -= 1) {
        if (session.messages[cursor].role === "user") {
          userIndex = cursor;
          break;
        }
      }
      if (userIndex < 0) return;
      const userMessage = session.messages[userIndex];
      const text = userMessage.parts
        .filter((part) => part.kind === "text")
        .map((part) => (part.kind === "text" ? part.text : ""))
        .join("\n")
        .trim();
      if (!text) return;
      const base: Session = { ...session, messages: session.messages.slice(0, userIndex) };
      updateSession(sessionId, (current) => ({
        ...current,
        messages: current.messages.slice(0, userIndex),
        past: [...(current.past ?? []), current.messages].slice(-20),
        future: [],
      }));
      void handleSendRef.current(text, userMessage.attachments ?? [], { base });
    },
    [state.sessions, updateSession],
  );

  const deleteMessage = useCallback(
    (sessionId: string, messageId: string) => {
      updateSession(sessionId, (session) => ({
        ...session,
        messages: session.messages.filter((message) => message.id !== messageId),
      }));
    },
    [updateSession],
  );

  const handleStop = useCallback(() => {
    if (!activeSession) return;
    setQueuedSend((current) => (current?.sessionId === activeSession.id ? null : current));
    runs.current[activeSession.id]?.abort();
    cancelPendingApproval();
  }, [activeSession, cancelPendingApproval]);

  // The browser side chat shares this thread and its run. Its stop control, and
  // Escape while it is streaming, reach the same AbortController as the main
  // composer.
  useEffect(() => {
    const stop = () => handleStop();
    window.addEventListener("lantas:stop", stop);
    return () => window.removeEventListener("lantas:stop", stop);
  }, [handleStop]);

  const approvePlan = useCallback(
    (sessionId: string) => {
      updateSession(sessionId, (session) => ({ ...session, agent: "build" }));
      window.setTimeout(() => {
        void handleSendRef.current(
          "The plan above is approved. Execute it now, verify the result, and report what changed.",
        );
      }, 60);
    },
    [updateSession],
  );

  const changeMode = useCallback(
    (mode: Mode) => {
      setMode(mode);
      if (mode === "chat" && state.view !== "chats") setView("chats");
    },
    [setMode, setView, state.view],
  );

  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window) document.documentElement.dataset.runtime = "tauri";
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = findAction(event, loadKeybinds());
      if (!action || action.scope !== "app") return;
      const editable = isEditableTarget(event.target);
      if (action.id === "chat.stop") {
        const live = stateRef.current;
        const running = live.sessions.some((session) =>
          session.messages.some((message) => message.streaming),
        );
        if (!running) return;
        event.preventDefault();
        window.dispatchEvent(new Event("lantas:stop"));
        return;
      }
      if (editable && !["general.palette", "general.settings"].includes(action.id)) return;
      event.preventDefault();
      switch (action.id) {
        case "general.palette":
          setPaletteOpen((open) => !open);
          break;
        case "general.settings":
          openSettings("general");
          break;
        case "general.theme": {
          const current = stateRef.current.settings.theme;
          setSettings({ theme: current === "dark" ? "light" : "dark" });
          break;
        }
        case "general.clipboard":
          setMode("chat");
          setView("clipboard");
          break;
        case "general.sidebar":
          toggleSidebar();
          break;
        case "general.panel":
          togglePanel();
          break;
        case "chat.new":
          createSession();
          break;
        case "chat.search":
          if (!stateRef.current.sidebarOpen) {
            toggleSidebar();
            window.setTimeout(
              () => window.dispatchEvent(new CustomEvent("lantas:focus-chat-search")),
              90,
            );
          } else {
            window.dispatchEvent(new CustomEvent("lantas:focus-chat-search"));
          }
          break;
        case "chat.focus":
          setMode("chat");
          setView("chats");
          window.setTimeout(
            () => document.querySelector<HTMLTextAreaElement>(".composer textarea, .composer-input")?.focus(),
            40,
          );
          break;
        case "capture.draw":
          drawAroundRef.current();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createSession, togglePanel, toggleSidebar, openSettings, setSettings, setMode, setView]);

  const changeModel = (sessionId: string, provider: ProviderId, model: string) => {
    const local = PROVIDERS.find((item) => item.id === provider)?.local;
    updateSession(sessionId, (session) => ({
      ...session,
      provider,
      model,
      contextWindow: local ? 32_000 : 200_000,
    }));
    setSettings({ defaultProvider: provider, defaultModel: model });
  };

  const title = useMemo(() => {
    if (state.mode === "browser") return "Lantas Browser";
    if (state.view === "skills") return "Skills";
    if (state.view === "integrations") return "Integrations";
    if (state.view === "routines") return "Routines";
    if (state.view === "clipboard") return "Clipboard";
    if (state.view === "safety") return "Safety";
    return activeSession?.title ?? "Home";
  }, [state.mode, state.view, activeSession]);

  const openFile = useCallback(
    async (path: string, line?: number) => {
      // A real path outside the project (a citation, a search hit) opens in
      // Finder with the item selected; only project paths go to the Workbench.
      if (path.startsWith("/") || path.startsWith("~/")) {
        const shown = await notchRevealPath(path).catch(() => false);
        if (!shown) await notchOpenPath(path).catch(() => false);
        return;
      }
      const clean = path.replace(/^\.\//, "").replace(/^\/+/, "");
      // A word in a sentence is not a file. Make sure the path is real in
      // this folder before opening it in the side Workbench.
      if (!looksLikePath(clean)) return;
      const root = state.workspaceRoot;
      if (root) {
        const known = state.workspace.some(
          (file) => !file.dir && (file.path === clean || file.id === clean),
        );
        if (!known) {
          const text = await readWorkspacePath(root, clean).catch(() => null);
          if (text === null) {
            notify(`${clean} is not in this folder`);
            return;
          }
        }
      }
      openWorkbenchFile(clean, { line });
    },
    [notify, state.workspace, state.workspaceRoot],
  );

  const openCli = useCallback(() => {
    if (inTauri()) {
      void openCliInTerminal(state.workspaceRoot || "")
        .then(() => notify("Lantas CLI opened in Terminal"))
        .catch((error) => {
          notify(
            error instanceof Error ? error.message : "Terminal did not open",
            "error",
          );
        });
      return;
    }
    notify("The Lantas CLI opens from the desktop app on a Mac");
  }, [notify, state.workspaceRoot]);

  // A Wake-on-Change trigger starts a normal Lantas turn in the current thread.
  useEffect(() => {
    const onWakeRun = (event: Event) => {
      const detail = (event as CustomEvent<{ prompt?: string }>).detail;
      void handleSendRef.current(
        detail?.prompt || "Something changed in the watched screen region. Look and tell me what changed.",
      );
    };
    window.addEventListener("lantas:wake-run", onWakeRun);
    return () => window.removeEventListener("lantas:wake-run", onWakeRun);
  }, []);

  // Compare is reachable from the composer, the thread header and the rail.
  // It lives in Chat, so open that surface first if the user came from another
  // view or from the browser.
  useEffect(() => {
    const open = () => {
      setView("chats");
      setMode("chat");
      setCompareOpen(false);
      setCompareStart(null);
      setCompareArmed(true);
    };
    window.addEventListener("lantas:compare", open);
    return () => window.removeEventListener("lantas:compare", open);
  }, [setMode, setView]);

  // Compare lives inside the Chat surface, not on top of the app. Leaving Chat
  // still closes it so Code and Browser are never covered by an old comparison.
  useEffect(() => {
    if (state.mode !== "chat") {
      setCompareOpen(false);
      setCompareArmed(false);
    }
  }, [state.mode]);

  // Compare belongs to one thread. Opening another thread, or another view,
  // leaves it instead of keeping the window on the comparison until Exit.
  useEffect(() => {
    setCompareOpen(false);
    setCompareStart(null);
    setCompareArmed(false);
  }, [state.activeId, state.view]);

  useEffect(() => {
    const exit = () => {
      setCompareOpen(false);
      setCompareStart(null);
      setCompareArmed(false);
    };
    window.addEventListener("lantas:compare-exit", exit);
    return () => window.removeEventListener("lantas:compare-exit", exit);
  }, []);

  // The compare form lives inside the composer, so Compare turns the text box
  // into the compare box in place instead of floating a card over the thread.
  const compareSetup: CompareSetupProps | null =
    compareArmed && !compareOpen && state.view === "chats"
      ? {
          session: activeSession,
          seed: compareSeed,
          onCancel: () => setCompareArmed(false),
          onConnect: () => openSettings("providers"),
          onStart: (sides, question, mode) => {
            setCompareStart({ sides, question, mode });
            setCompareArmed(false);
            setCompareOpen(true);
          },
        }
      : null;

  const overlayOpen =
    paletteOpen ||
    settingsOpen ||
    permissionsOpen ||
    helpOpen ||
    limitAsk ||
    Boolean(pendingAction) ||
    Boolean(approval);

  // Every page gets its own identity, so moving between Home, a thread, Skills
  // and Integrations fades the new page in instead of cutting to it.
  const chatPageKey =
    state.view === "chats"
      ? compareOpen
        ? "compare"
        : activeSession && activeSession.messages.length > 0
          ? `session:${activeSession.id}`
          : "home"
      : state.view;

  return (
    <div className="app">
      {demoOpen ? (
        <div className="demo-host">
          <AssistantUiDemo onClose={() => setDemoOpen(false)} />
        </div>
      ) : null}
      <TitleBar
        title={title}
        mode={state.mode}
        onModeChange={changeMode}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => openSettings("general")}
        onOpenCli={openCli}
      />

      <div className="workspace">
        <Sidebar
          onOpenSettings={(tab) => openSettings(tab ?? "general")}
          onNewProject={() => void newProject()}
          onOpenProject={(root) => void openProjectRoot(root)}
          historyCollapsed={!state.sidebarOpen}
        />

        <main className="main">
          <div
            className={`browser-holder${state.mode === "browser" ? "" : " is-hidden"}`}
            aria-hidden={state.mode !== "browser"}
          >
            <BrowserView
              visible={state.mode === "browser" && !overlayOpen}
              miniVisible={state.mode === "chat" && !overlayOpen && !compareOpen}
              onOpenFile={openFile}
            />
          </div>

          {state.mode === "chat" && (
            <motion.div
              key={chatPageKey}
              className="view-stage"
              initial={still ? false : enter.initial}
              animate={enter.animate}
              transition={timing(0.26, still)}
            >
              {state.view === "chats" &&
                (compareOpen ? (
                  <ErrorBoundary label="Compare">
                    <CompareView
                      session={activeSession}
                      seed={compareStart?.question ?? compareSeed}
                      initialSides={compareStart?.sides}
                      initialMode={compareStart?.mode}
                      autoAsk={Boolean(compareStart)}
                      onClose={() => {
                        setCompareOpen(false);
                        setCompareStart(null);
                      }}
                    />
                  </ErrorBoundary>
                ) : activeSession && activeSession.messages.length > 0 ? (
                  <ErrorBoundary key={activeSession.id} label="Chat">
                    <SessionView
                      session={activeSession}
                      streaming={streaming}
                      queued={
                        queuedSend?.sessionId === activeSession.id
                          ? queuedSend.text ||
                            `${queuedSend.attachments.length} attachment${queuedSend.attachments.length === 1 ? "" : "s"}`
                          : ""
                      }
                      onCancelQueued={() =>
                        setQueuedSend((current) =>
                          current?.sessionId === activeSession.id ? null : current,
                        )
                      }
                      onSend={handleSend}
                      onStop={handleStop}
                      onOpenFile={openFile}
                      onAgentChange={(agent: AgentId) =>
                        updateSession(activeSession.id, (session) => ({ ...session, agent }))
                      }
                      onModelChange={(provider, model) =>
                        changeModel(activeSession.id, provider, model)
                      }
                      onOpenProviders={() => openSettings("providers")}
                      onApprovePlan={() => approvePlan(activeSession.id)}
                      onEditMessage={(messageId, text) =>
                        editMessage(activeSession.id, messageId, text)
                      }
                      onRetryMessage={(messageId) =>
                        retryMessage(activeSession.id, messageId)
                      }
                      onDeleteMessage={(messageId) =>
                        deleteMessage(activeSession.id, messageId)
                      }
                      compare={compareSetup}
                    />
                  </ErrorBoundary>
                ) : (
                  <Home
                    onSend={handleSend}
                    onOpenSettings={() => openSettings("providers")}
                    compare={compareSetup}
                  />
                ))}
              {state.view === "skills" && (
                <ErrorBoundary label="Skills">
                  <SkillsView />
                </ErrorBoundary>
              )}
              {state.view === "integrations" && (
                <ErrorBoundary label="Integrations">
                  <IntegrationsView />
                </ErrorBoundary>
              )}
              {state.view === "routines" && (
                <ErrorBoundary label="Routines">
                  <RoutinesView
                    running={routineRunning}
                    onRunNow={(routine) => void runRoutine(routine)}
                    onOpenSession={(id) => {
                      selectSession(id);
                      setView("chats");
                    }}
                  />
                </ErrorBoundary>
              )}
              {state.view === "clipboard" && (
                <ErrorBoundary label="Clipboard">
                  <ClipboardView />
                </ErrorBoundary>
              )}
              {state.view === "safety" && (
                <ErrorBoundary label="Safety">
                  <SafetyView />
                </ErrorBoundary>
              )}
            </motion.div>
          )}

        </main>

        {/* The context panel belongs to a thread. On Skills, Integrations and the
            other library pages it would only squeeze the page it sits beside. */}
        {state.panelOpen && state.view === "chats" && (
          <Workbench
            onOpenSettings={() => openSettings("providers")}
            onOpenFile={openFile}
          />
        )}
      </div>

      {state.mode === "chat" && !compareOpen && (
        <BrowserActivityDock
          onOpen={(url) => {
            if (url) setBrowserUrl(url);
            setMode("browser");
            dismissBrowserActivity();
          }}
        />
      )}

      {state.mode !== "browser" && miniPreview && (
        <MiniBrowser
          preview={miniPreview}
          onClose={() => setMiniPreview(null)}
          onOpen={() => {
            setBrowserUrl(miniPreview.url);
            setMode("browser");
            setMiniPreview(null);
          }}
        />
      )}

      {/* Outside Browser mode a question floats over whatever surface is open,
          so a closed rail cannot hide it. In Browser mode the rail renders the
          same form inline, above its composer, in place of the suggestions. */}
      {state.mode !== "browser" && <AgentQuestion />}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenSettings={openSettings}
        onPrompt={handleSend}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        onReviewPermissions={() => {
          setSettingsOpen(false);
          setPermissionsOpen(true);
        }}
      />

      {onboardingOpen && !demoOpen && <Onboarding onDone={finishOnboarding} />}

      {permissionsOpen && state.settings.onboardingDone && (
        <PermissionsSheet onClose={() => setPermissionsOpen(false)} />
      )}

      {helpOpen && (
        <div className="overlay" onMouseDown={() => setHelpOpen(false)}>
          <div className="help-sheet" onMouseDown={(event) => event.stopPropagation()}>
            <div className="help-head">
              <h2>Commands</h2>
              <button type="button" className="icon-button" onClick={() => setHelpOpen(false)}>
                ✕
              </button>
            </div>
            <div className="help-grid">
              {SLASH_COMMANDS.map((item) => (
                <div className="help-row" key={item.command}>
                  <code>{item.command}</code>
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {pendingAction && (
        <div className="overlay" onMouseDown={() => setPendingAction(null)}>
          <div
            className="confirm-card"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm change"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <p className="confirm-kicker">Needs your approval</p>
            <h2>{pendingAction.message}</h2>
            <p className="confirm-copy">Nothing changes until you allow it.</p>
            <div className="confirm-actions">
              <button
                type="button"
                className="button-quiet"
                onClick={() => {
                  const target = pendingAction.sessionId;
                  addMessage(target, {
                    id: uid("msg"),
                    role: "assistant",
                    parts: [{ id: uid("part"), kind: "note", text: "Cancelled — nothing changed." }],
                    created: Date.now(),
                  });
                  setPendingAction(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button-primary"
                onClick={() => {
                  const target = pendingAction.sessionId;
                  pendingAction.apply();
                  addMessage(target, {
                    id: uid("msg"),
                    role: "assistant",
                    parts: [{ id: uid("part"), kind: "note", text: "Done." }],
                    created: Date.now(),
                  });
                  notify(pendingAction.message);
                  setPendingAction(null);
                }}
              >
                Allow
              </button>
            </div>
          </div>
        </div>
      )}

      {approval &&
        !(
          approval.sessionId &&
          approval.messageId &&
          approval.sessionId === activeSession?.id
        ) && <ApprovalCard approval={approval} onSettle={settleApproval} />}

      {limitAsk && (
        <div className="overlay" onMouseDown={() => settleLimit(false)}>
          <div
            className="confirm-card"
            role="dialog"
            aria-modal="true"
            aria-label="Continue the run"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <p className="confirm-kicker">Still working</p>
            <h2>Keep it going?</h2>
            <p className="confirm-copy">
              The agent has been on this task for {limitAsk} minutes. The work so far is saved;
              it will ask again after {limitAsk} more minutes, then wait longer each time.
            </p>
            <div className="confirm-actions">
              <button type="button" className="button-quiet" onClick={() => settleLimit(false)}>
                Stop here
              </button>
              <button type="button" className="button-primary" onClick={() => settleLimit(true)}>
                Keep going
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={cx("toast", toast.tone === "error" && "is-error")} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
