import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../lib/store";
import {
  hideScreenAssistant,
  inTauri,
  openPrivacySettings,
  overlayHide,
  overlayShow,
  requestScreenPermission,
} from "../lib/native";
import { captureFrame, currentScreen } from "../lib/screen";
import { canSeeImages, isConfigured, type ChatTurn } from "../lib/providers";
import { runToolLoop } from "../lib/agentRuntime";
import {
  hideScreenCursor,
  pointOnScreen,
  requestScreenControl,
  screenSight,
} from "../lib/screenControl";
import type { ToolCall, ToolContext } from "../lib/tools";
import type { ProviderId } from "../lib/types";
import {
  askUser as askScreenUser,
  getActiveUserAsk,
  subscribeUserAsk,
} from "../lib/userAsk";
import { AgentQuestion } from "./AgentQuestion";
import { ModelPicker } from "./ModelPicker";
import { Mascot } from "./Mascot";
import { Icon } from "./Icons";
import { cx } from "../lib/util";
import { playChime } from "../lib/chime";

/**
 * The screen assistant.
 *
 * It is a normal side panel, not a screen mirror. Nothing is captured while it
 * is idle: one screenshot is taken when a message is sent, the model answers
 * or points at something from it, and the picture is dropped. There is no live
 * feed, no preview and no background capture, so macOS never shows a recording
 * indicator while the panel sits open.
 *
 * The conversation is kept in localStorage, so closing the panel (or quitting
 * Lantas) does not throw the thread away.
 */

interface ScreenMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: string[];
  at: number;
}

interface Point {
  x: number;
  y: number;
  label?: string;
}

interface Notice {
  text: string;
  pane?: "screen" | "accessibility";
  model?: boolean;
}

const HISTORY_KEY = "lantas.screen.thread.v1";
const MAX_MESSAGES = 80;

const PHRASES = [
  "What's on my screen?",
  "Point at the search bar",
  "Open TextEdit and write a note",
];

let counter = 0;
function nextId(prefix = "m"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}`;
}

function loadMessages(): ScreenMessage[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ScreenMessage => {
        const value = item as Partial<ScreenMessage>;
        return (
          typeof value?.id === "string" &&
          (value.role === "user" || value.role === "assistant") &&
          typeof value.text === "string"
        );
      })
      .slice(-MAX_MESSAGES)
      .map((item) => ({
        id: item.id,
        role: item.role,
        text: item.text,
        steps: Array.isArray(item.steps) ? item.steps.filter((s) => typeof s === "string") : undefined,
        at: typeof item.at === "number" ? item.at : 0,
      }));
  } catch {
    return [];
  }
}

function saveMessages(messages: ScreenMessage[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(messages.slice(-MAX_MESSAGES)));
  } catch {
    /* storage can be unavailable; the session still works */
  }
}

function parseFraction(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  const value = raw.trim();
  const number = Number(value.replace("%", ""));
  if (!Number.isFinite(number)) return Number.NaN;
  const fraction = value.endsWith("%") || number > 1 ? number / 100 : number;
  return Math.min(1, Math.max(0, fraction));
}

/** Pulls an inline `<point>` out of a reply; coordinates are window fractions. */
function splitPoint(text: string): { clean: string; point: Point | null } {
  let point: Point | null = null;
  const clean = text
    .replace(/<\s*point\s+([^>]*?)\/?>/gi, (_match, attrs: string) => {
      const x = parseFraction(/(?:^|\s)x\s*=\s*["']?([\d.]+%?)/i.exec(attrs)?.[1]);
      const y = parseFraction(/(?:^|\s)y\s*=\s*["']?([\d.]+%?)/i.exec(attrs)?.[1]);
      const label = /(?:^|\s)label\s*=\s*["']([^"']*)[\"']/i.exec(attrs)?.[1];
      if (Number.isFinite(x) && Number.isFinite(y)) point = { x, y, label };
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { clean, point };
}

/** Removes the tool protocol from the text the model is streaming. */
function visibleText(raw: string): string {
  return raw
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, " ")
    .replace(/<tool_call>[\s\S]*$/i, " ")
    .replace(/<tool_result[\s\S]*?<\/tool_result>/gi, " ")
    .replace(/^\s*\{[\s\S]*"name"\s*:\s*"screen"[\s\S]*\}\s*$/i, " ")
    .replace(/<\s*point[^>]*$/i, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stepLabel(call: ToolCall): string {
  const args = call.args ?? {};
  const action = String(args.action ?? "snapshot").toLowerCase();
  const target =
    typeof args.ref === "string"
      ? args.ref
      : typeof args.cell === "string"
        ? `cell ${args.cell}`
        : typeof args.label === "string"
          ? args.label
          : "";
  switch (action) {
    case "snapshot":
      return "Looking at your screen";
    case "zoom":
      return `Zooming in${target ? ` on ${target}` : ""}`;
    case "click":
    case "double_click":
    case "right_click":
      return target ? `Pressing ${target}` : "Clicking";
    case "type":
    case "write":
      return `Typing “${String(args.text ?? "").slice(0, 24)}”`;
    case "fill":
    case "set_value":
      return target ? `Filling ${target}` : "Filling the field";
    case "key":
    case "press":
      return `Pressing ${String(args.key ?? "a key")}`;
    case "scroll":
      return Number(args.dy ?? 3) < 0 ? "Scrolling up" : "Scrolling down";
    case "drag":
      return "Dragging";
    case "read":
    case "read_file":
      return `Reading ${String(args.path ?? "a file").split("/").pop()}`;
    case "list":
    case "ls":
      return `Listing ${String(args.path ?? "a folder").split("/").pop()}`;
    case "files":
    case "find_files":
      return `Finding “${String(args.query ?? "").slice(0, 24)}”`;
    case "delete":
    case "trash":
      return "Moving to the Trash";
    case "clipboard":
      return typeof args.text === "string" ? "Copying to the clipboard" : "Reading the clipboard";
    case "shell":
      return `Running ${String(args.command ?? "a command").slice(0, 34)}`;
    case "duplicate":
    case "copy":
    case "move":
    case "rename":
    case "mkdir":
    case "create":
      return `${target || action} ${String(args.path ?? args.from ?? "").split("/").pop()}`.trim();
    case "focus":
    case "activate":
    case "open":
      return `Opening ${String(args.app ?? args.path ?? "an app").split("/").pop()}`;
    case "highlight":
    case "point":
    case "show":
      return "Pointing";
    case "wait":
      return "Waiting";
    case "apps":
    case "list_apps":
    case "installed_apps":
      return "Listing apps";
    case "snapshot":
    case "see":
      return "Looking at the whole screen";
    case "desktop":
      return "Looking at all windows";
    default:
      return action;
  }
}

function systemPrompt(vision: boolean, control: boolean): string {
  return [
    "You are Lantas Screen, helping with the user's Mac from a small side panel.",
    "The user does not watch their screen inside this panel and there is no live feed. One screenshot is taken at the start of each of your turns and a fresh one only when you ask for snapshot. Never say you are recording, watching continuously or able to see the future of the screen.",
    vision
      ? "A look gives you ONE picture of the whole Mac screen, not only the front window: every visible app and every stacked window is in it, with the windows outlined and named, the front window's controls boxed with refs, and a labelled 16×10 grid over the whole screen. You also get the front window's controls and visible text, and the list of every open window."
      : "You cannot see images. You read the front window as an accessibility tree: every control has a ref, a role, a label, a rectangle and a centre point, plus the visible text, the whole-screen window list and the front window's frame.",
    control
      ? "You may control the real pointer and keyboard anywhere on the screen. Take one step, read the fresh controls in the result, then take the next."
      : "Control is off. Read the screen and answer, but do not click, type, scroll, drag or switch windows. Opening apps and working with files still works.",
    "",
    "The first turn already contains a look of the screen. If that answers the question, reply without calling a tool. Answer screen questions in one to three short sentences.",
    "",
    "Pointing is the main job when the user says point, show, where or find on screen. You MUST point, not only describe. Use highlight with a ref from the latest look, a cell like G4, or whole-screen fractions x/y. You may also end your reply with one inline tag:",
    '<point x="0.42" y="0.18" label="Search bar"/>',
    "x and y are fractions of the whole screen (0 to 1, or a percentage). The tag is not shown to the user; the pointer appears on their display. Put it at the end of the sentence and keep it to one per reply.",
    "",
    "You have the user's whole Mac: find, read, open, create, rename, copy, move, duplicate and trash files, make folders, open and switch apps, list installed apps and run shell commands. These need no screen reading or Control, so when the request is about a file, a folder or an app, do it directly instead of clicking around Finder. Never say you cannot open apps or manage files: use the actions below.",
    "",
    "The screen tool:",
    '<tool_call>{"name":"screen","arguments":{"action":"snapshot"}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"highlight","ref":"s4","label":"The export button"}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"click","ref":"s4"}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"type","ref":"s7","text":"hello","submit":true}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"key","key":"Tab","modifiers":["cmd"]}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"open","app":"TextEdit"}}</tool_call>',
    '<tool_call>{"name":"screen","arguments":{"action":"open","path":"~/Desktop/report.pdf"}}</tool_call>',
    "",
    "Actions:",
    "  snapshot {} — a fresh whole-screen picture with every window, plus the front window's controls and text",
    "  desktop {} — every window on the Mac, front to back, with a labelled whole-screen picture",
    "  apps {} — list the apps installed on this Mac; use it when you are not sure of an app's exact name",
    "  zoom {ref or cell} — a closer look at one region of the whole screen, for small text",
    "  windows {} — the front app's windows",
    "  focus {\"app\":\"Safari\",\"window\":\"GitHub\"} — open or bring an app or window forward; the name can be loose",
    "  click {ref|cell|x,y}, double_click, right_click — press a control; button and count also work",
    "  move {ref|cell|x,y} — move the pointer without clicking",
    "  type {\"text\":\"...\",\"submit\":true} — type into the focused field; add ref to focus a field first",
    "  fill {\"ref\":\"s7\",\"text\":\"...\"} — set a field in one step",
    "  key {\"key\":\"Tab\",\"modifiers\":[\"cmd\"]} — press a key; modifiers are cmd, shift, alt, ctrl",
    "  scroll {\"dy\":4} — positive scrolls down; {to:\"bottom\"} jumps to the end",
    "  drag {fromRef,toRef} — drag one control onto another",
    "  wait {\"ms\":800} — let the app settle",
    "  highlight {ref|cell|x,y,\"label\":\"…\"} — point at something anywhere on the screen without clicking",
    "  open {\"path\":\"…\"} or {\"app\":\"logi options\"} — open a file, folder, URL or app; app names can be loose. For an app name always use app, never path.",
    "  reveal {\"path\":\"…\"} — show it selected in Finder",
    "  files {\"query\":\"resume\",\"limit\":8} — find files by name; list {\"path\":\"~/Desktop\"} reads a folder",
    "  read {\"path\":\"~/Documents/notes.md\"} — read a text file",
    "  create {\"path\":\"~/Desktop/notes.md\",\"text\":\"…\",\"append\":false} — make a text file, folders included",
    "  rename {from,to}, copy {from,to}, move {from,to}, duplicate {from}, mkdir {path} — real file work",
    "  delete {\"path\":\"…\"} — move to the Trash; macOS asks the user first",
    "  clipboard {\"text\":\"…\"} — copy text; clipboard {} reads it",
    "  shell {\"command\":\"ls ~/Desktop\"} — run a command and return its real output and exit code",
    "",
    "Coordinates: a ref from the latest look is exact and is the first choice (refs belong to the front window's controls). A cell like G4 is one of the 16×10 grid cells over the whole screen. x,y are fractions of the whole screen, 0 to 1; 0–1000 is also accepted. To click something in a background window that you can see, use its whole-screen cell or x,y, or focus its app first and then use its refs. Never mention the grid, refs, the picture or raw JSON to the user.",
    "",
    "If an action is blocked by Accessibility or Screen Recording, say in one sentence what to switch on. Do not ask for permission for ordinary actions. After every action the result contains fresh controls; read it before the next step.",
    "If screen reading fails, say that Screen Recording is off for Lantas, and tell the user that opening apps and working with files still works. Answer in the user's language.",
  ].join("\n");
}

export function ScreenShare({ standalone = false }: { standalone?: boolean }) {
  const { state, notify, setSettings } = useStore();
  const [open, setOpen] = useState(standalone);
  const [thread, setThread] = useState<ScreenMessage[]>(loadMessages);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<{ text: string; steps: string[] } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingAsk, setPendingAsk] = useState(getActiveUserAsk);
  const [control, setControl] = useState(() => state.settings.computerControl);
  const controller = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const native = inTauri();

  const [screenSide, setScreenSide] = useState<{ provider: ProviderId; model: string } | null>(
    null,
  );
  const activeSession = state.sessions.find((item) => item.id === state.activeId);
  const provider = screenSide?.provider ?? activeSession?.provider ?? state.settings.defaultProvider;
  const model = screenSide?.model ?? activeSession?.model ?? state.settings.defaultModel;
  const vision = canSeeImages(provider, model);

  useEffect(() => subscribeUserAsk(setPendingAsk), []);

  // Warm the transparent pointer layer while the panel opens. Its bundle is
  // the same one the app uses, so a cold first point would otherwise be sent
  // before the canvas exists. Nothing is drawn or captured here.
  useEffect(() => {
    if (!native || !open) return;
    let alive = true;
    void (async () => {
      try {
        await overlayShow();
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        if (alive) await overlayHide();
      } catch {
        /* the pointer is a visual aid */
      }
    })();
    return () => {
      alive = false;
    };
  }, [native, open]);

  useEffect(() => {
    setControl(state.settings.computerControl);
  }, [state.settings.computerControl]);

  useEffect(() => {
    saveMessages(thread);
  }, [thread]);

  // Follow the newest message. The thread is the only scrolling surface, so
  // this keeps the reply in view without moving the panel itself.
  useEffect(() => {
    const node = threadRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [thread, live]);

  useEffect(() => {
    if (standalone) return;
    const onOpen = () => setOpen(true);
    const onClose = () => {
      controller.current?.abort();
      setOpen(false);
    };
    window.addEventListener("lantas:screen-open", onOpen);
    window.addEventListener("lantas:screen-close", onClose);
    return () => {
      window.removeEventListener("lantas:screen-open", onOpen);
      window.removeEventListener("lantas:screen-close", onClose);
    };
  }, [standalone]);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setLive(null);
    void hideScreenCursor();
  }, []);

  const close = useCallback(() => {
    controller.current?.abort();
    setBusy(false);
    setLive(null);
    void hideScreenCursor();
    if (standalone) {
      setSettings({ screenAccess: false });
      void hideScreenAssistant();
    } else {
      window.dispatchEvent(new CustomEvent("lantas:screen-close"));
    }
  }, [setSettings, standalone]);

  useEffect(() => {
    if (!standalone || !open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, close, open, standalone]);

  /** Opens the one macOS switch a failed capture needs. */
  const fixAccess = async (pane: "screen" | "accessibility") => {
    if (pane === "screen") await requestScreenPermission();
    else await requestScreenControl();
    await openPrivacySettings(pane);
  };

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || busy) return;
    const config = state.settings.providers[provider];
    if (!isConfigured(provider, config)) {
      setNotice({ text: "Connect a model first.", model: true });
      return;
    }

    setThread((prev) => [
      ...prev,
      { id: nextId("u"), role: "user", text: question, at: Date.now() },
    ]);
    setDraft("");
    setLive({ text: "", steps: [] });
    setNotice(null);
    setBusy(true);

    let context = "";
    let initialImage: { mime: string; data: string } | undefined;
    if (native) {
      // One look per request, on demand. There is no interval and no preview,
      // so an idle panel never touches the screen.
      let sight: Awaited<ReturnType<typeof screenSight>> | null = null;
      try {
        sight = await screenSight(vision);
      } catch (error) {
        setNotice({
          text: error instanceof Error ? error.message : "Screen capture failed.",
          pane: "screen",
        });
      }
      if (sight && (sight.tree || sight.shot)) {
        context = `\n\nWhat is on screen right now:\n${sight.content}`;
        initialImage = sight.images?.[0];
        if (sight.captureFailed) {
          setNotice({
            text: "Screen Recording is off, so I'm reading controls and text only. Opening apps and files still works.",
            pane: "screen",
          });
        }
      } else {
        // Screen Recording can be off and the work still gets done: opening
        // apps, finding files and shell commands do not need pixels.
        context =
          "\n\nScreen capture is unavailable right now (Screen Recording is off for Lantas, or the front window cannot be read). You cannot see the screen or click or point on it. You CAN still use open, focus, apps, files, list, read, create, rename, copy, move, mkdir, delete, clipboard, shell and reveal to work with apps and files. If the task needs the screen, tell the user in one sentence that Screen Recording is off for Lantas and how to turn it on; still do the parts that do not need the screen.";
        setNotice({
          text: "Screen Recording is off, so I can't see the screen. I can still open apps and work with files.",
          pane: "screen",
        });
      }
    } else {
      const stream = currentScreen();
      const frame = stream && vision ? await captureFrame(stream) : null;
      if (frame) {
        initialImage = { mime: "image/jpeg", data: frame.split(",")[1] ?? "" };
      } else if (vision) {
        setBusy(false);
        setLive(null);
        setNotice({ text: "No screen is shared in this browser tab.", pane: "screen" });
        return;
      }
    }

    const active = new AbortController();
    controller.current = active;
    let buffer = "";
    let steps: string[] = [];
    const prior = thread.slice(-8).map(
      (message) => ({ role: message.role, content: message.text }) as ChatTurn,
    );
    const userTurn: ChatTurn = {
      role: "user",
      content: question + context,
      ...(initialImage ? { images: [initialImage] } : {}),
    };
    const ctx: ToolContext = {
      files: [],
      root: "",
      agent: "chat",
      skills: [],
      task: question,
      vision,
      screen: native && control ? "control" : "read",
      askUser: (askQuestion, kind, extra) => {
        if (state.settings.sound) playChime(state.settings.chimeAsk, "ask");
        return askScreenUser({ question: askQuestion, kind, ...extra }, active.signal);
      },
      saveFile: async () => false,
    };

    const commit = (text: string) => {
      if (!text) return;
      setThread((prev) => [
        ...prev,
        {
          id: nextId(),
          role: "assistant",
          text,
          steps: steps.length ? steps.slice(-6) : undefined,
          at: Date.now(),
        },
      ]);
    };

    try {
      await runToolLoop({
        provider,
        config,
        model,
        system: systemPrompt(vision, native && control),
        messages: [...prior, userTurn],
        ctx,
        rules: [{ tool: "screen", pattern: "*", effect: "allow" }],
        signal: active.signal,
        only: ["screen", "ask_user"],
        maxSteps: 12,
        approve: async () => true,
        onText: (chunk) => {
          buffer += chunk;
          const { clean, point } = splitPoint(visibleText(buffer));
          setLive({ text: clean, steps: [...steps] });
          if (point) void pointOnScreen(point.x, point.y, point.label);
        },
        onToolStart: (_id, call) => {
          steps = [...steps.slice(-5), stepLabel(call)];
          setLive((current) => ({ text: current?.text ?? "", steps }));
        },
        onToolDone: (_id, outcome) => {
          if (outcome.ok) return;
          const reason = String(outcome.summary || "");
          if (/accessibility/i.test(reason)) {
            setNotice({
              text: "Accessibility is off, so I can't use the pointer or keyboard.",
              pane: "accessibility",
            });
          } else if (/screen recording|screen access|capture/i.test(reason)) {
            setNotice({ text: "Screen Recording is off, so I can't see the screen.", pane: "screen" });
          }
        },
        onNote: (note) => setNotice({ text: note }),
      });
      if (active.signal.aborted) return;
      if (state.settings.sound) playChime(state.settings.chimeDone, "done");
      const { clean, point } = splitPoint(visibleText(buffer));
      commit(clean || "Done.");
      if (point) void pointOnScreen(point.x, point.y, point.label);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        const { clean } = splitPoint(visibleText(buffer));
        if (clean) commit(clean);
        return;
      }
      if (state.settings.sound) playChime(state.settings.chimeError, "error");
      const message = error instanceof Error ? error.message : "The request failed";
      setNotice({ text: message });
      notify(message, "error");
    } finally {
      setBusy(false);
      setLive(null);
      controller.current = null;
      void hideScreenCursor();
    }
  };

  if (!open) return null;

  const empty = thread.length === 0 && !live;
  // The mascot is the panel's status light: inspecting while it looks, working
  // while a tool runs, speaking while the answer streams, listening while you
  // type, and wary when a permission got in the way.
  const mascotExpression = busy
    ? live?.text
      ? "speaking"
      : live?.steps.length
        ? "waiting-spin"
        : "observe"
    : notice
      ? "wary"
      : draft.trim()
        ? "input"
        : "idle";

  return (
    <aside
      className={cx("screen-share", standalone && "is-standalone")}
      aria-label="Screen assistant"
    >
      <header className="ss-head" data-tauri-drag-region>
        <Mascot
          expression={mascotExpression}
          size={26}
          className="ss-head-mascot"
          label="Screen assistant"
        />
        <span className="ss-title">Screen</span>
        <span className="ss-model">
          <ModelPicker
            provider={provider}
            model={model}
            placement="down"
            align="right"
            onPick={(nextProvider, nextModel) =>
              setScreenSide({ provider: nextProvider, model: nextModel })
            }
            onConnect={() =>
              window.dispatchEvent(
                new CustomEvent("lantas:settings", { detail: { tab: "models" } }),
              )
            }
          />
        </span>
        <span className="ss-sp" />
        {busy && (
          <button type="button" className="ss-icon" onClick={stop} title="Stop" aria-label="Stop">
            <Icon name="stop" size={12} />
          </button>
        )}
        <button
          type="button"
          className="ss-icon"
          onClick={() => {
            if (busy) return;
            setThread([]);
            setLive(null);
            setNotice(null);
          }}
          disabled={busy || empty}
          title="New chat"
          aria-label="New chat"
        >
          <Icon name="plus" size={13} />
        </button>
        <button
          type="button"
          className="ss-icon"
          onClick={close}
          title="Close"
          aria-label="Close"
        >
          <Icon name="close" size={13} />
        </button>
      </header>

      <div className="ss-thread" ref={threadRef}>
        {empty && (
          <div className="ss-empty">
            <Mascot expression="idle" size={76} className="ss-empty-mascot" label="Lantas" />
            <p>Ask about anything on your Mac.</p>
            <div className="ss-phrases">
              {PHRASES.map((phrase) => (
                <button key={phrase} type="button" onClick={() => void send(phrase)}>
                  {phrase}
                  <Icon name="chevronRight" size={11} />
                </button>
              ))}
            </div>
          </div>
        )}

        {thread.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="ss-msg is-user">
              {message.text}
            </div>
          ) : (
            <div key={message.id} className="ss-msg is-bot">
              {message.steps && message.steps.length > 0 && (
                <div className="ss-steps-line">{message.steps.join(" · ")}</div>
              )}
              <p>{message.text}</p>
            </div>
          ),
        )}

        {live && (
          <div className="ss-msg is-bot">
            {live.steps.length > 0 && (
              <div className="ss-steps-line">{live.steps[live.steps.length - 1]}</div>
            )}
            {live.text ? <p>{live.text}</p> : <div className="ss-thinking">Working</div>}
          </div>
        )}

        {busy && !live && (
          <div className="ss-thinking">
            <i />
            Working
          </div>
        )}
      </div>

      {notice && (
        <div className="ss-notice">
          <span>{notice.text}</span>
          {notice.model ? (
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("lantas:settings", { detail: { tab: "models" } }),
                )
              }
            >
              Models
            </button>
          ) : notice.pane ? (
            <button type="button" onClick={() => void fixAccess(notice.pane!)}>
              Settings
            </button>
          ) : null}
          <button
            type="button"
            className="ss-notice-x"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            title="Dismiss"
          >
            <Icon name="close" size={10} />
          </button>
        </div>
      )}

      {pendingAsk && (
        <div className="ss-ask">
          <AgentQuestion key={pendingAsk.id} inline />
        </div>
      )}

      <form
        className="ss-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send(draft);
            }
          }}
          rows={1}
          placeholder="Ask or tell me what to do"
          spellCheck={false}
          aria-label="Ask about your screen"
        />
        <div className="ss-bar">
          <button
            type="button"
            className={cx("ss-control", control && "is-on")}
            onClick={() => setSettings({ computerControl: !control })}
            title={
              control
                ? "Control is on: Lantas can click and type when you ask"
                : "Control is off: Lantas can look and answer but not act"
            }
            aria-pressed={control}
            aria-label="Computer control"
          >
            <Icon name="cursor" size={12} />
          </button>
          <span className="ss-sp" />
          {busy ? (
            <button type="button" className="ss-send is-stop" onClick={stop} aria-label="Stop">
              <Icon name="stop" size={12} />
            </button>
          ) : (
            <button
              type="submit"
              className="ss-send"
              disabled={!draft.trim()}
              aria-label="Send"
              title="Send"
            >
              <Icon name="arrowUp" size={13} />
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
