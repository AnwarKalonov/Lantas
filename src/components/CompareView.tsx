import { useEffect, useMemo, useRef, useState } from "react";
import { PROVIDERS } from "../lib/data";
import { buildHistory } from "../lib/chat";
import {
  isConfigured,
  prettyModel,
  streamChat,
  type ChatTurn,
  type StreamUsage,
} from "../lib/providers";
import { useStore } from "../lib/store";
import { writeWorkspacePath } from "../lib/workspace";
import { runToolLoop } from "../lib/agentRuntime";
import { defaultRules } from "../lib/permissions";
import type { ToolContext } from "../lib/tools";
import type { CompareSide, ProviderId, Session, WorkspaceFile } from "../lib/types";
import { cx, uid } from "../lib/util";
import { playChime } from "../lib/chime";
import { Icon } from "./Icons";
import { Markdown, Transcript } from "./Transcript";
import { ModelPicker } from "./ModelPicker";

/**
 * Two chats, one question.
 *
 * This is not a separate screen. It is the chat you were already reading,
 * split into two conversations that keep the same thread context: the recent
 * turns sit above, each question opens a pair of answers below, and either
 * model can be swapped in the bar. Both columns share a scroll, so a row of
 * answers lines up while you read it.
 */

type Side = CompareSide;

interface Answer {
  text: string;
  ms: number;
  input: number;
  output: number;
  done: boolean;
  error: string;
  /** Sandbox race: tool steps taken, labels of recent steps, changed files. */
  steps: number;
  tools: string[];
  files: string[];
  /** Final text of each changed sandbox file, for "Apply winner files". */
  contents: Record<string, string>;
  /** Heuristic accuracy score, 0 to 100. */
  accuracy: number;
}

interface Turn {
  id: string;
  question: string;
  answers: [Answer, Answer];
  /** The models this turn was asked of, so a later switch does not relabel it. */
  sides: [Side, Side];
  mode: "answer" | "sandbox";
  startedAt: number;
}

const EMPTY_ANSWER: Answer = {
  text: "",
  ms: 0,
  input: 0,
  output: 0,
  done: false,
  error: "",
  steps: 0,
  tools: [],
  files: [],
  contents: {},
  accuracy: 0,
};

/** Tools a race sandbox may use. Each side has its own in-memory folder. */
const SANDBOX_TOOLS = ["read", "list", "glob", "grep", "write", "edit", "apply_patch"];

function modelsOf(id: ProviderId, settings: ReturnType<typeof useStore>["state"]["settings"]) {
  const config = settings.providers[id];
  const meta = PROVIDERS.find((item) => item.id === id);
  return Array.from(new Set([...(config?.models ?? []), ...(meta?.models ?? [])]));
}

function defaultSides(
  session: Session | null,
  settings: ReturnType<typeof useStore>["state"]["settings"],
): [Side, Side] {
  const connected = PROVIDERS.filter((meta) =>
    isConfigured(meta.id, settings.providers[meta.id]),
  );

  const leftProvider = session?.provider ?? settings.defaultProvider;
  const leftModel =
    session?.model ||
    settings.defaultModel ||
    modelsOf(leftProvider, settings)[0] ||
    "claude-sonnet-4-5";
  const left: Side = { provider: leftProvider, model: leftModel };

  // A second model from the same provider is the most likely one to be
  // connected too, so it is the default; another provider is the fallback.
  const alternate = modelsOf(left.provider, settings).find((entry) => entry !== left.model);
  if (alternate) return [left, { provider: left.provider, model: alternate }];

  for (const meta of connected) {
    const model = modelsOf(meta.id, settings).find(
      (entry) => !(meta.id === left.provider && entry === left.model),
    );
    if (model) return [left, { provider: meta.id, model }];
  }

  return [left, { provider: left.provider, model: left.model }];
}

function estimateTokens(text: string) {
  return Math.max(0, Math.round(text.length / 4));
}

/** Rough USD cost of one answer. Local providers are free. */
function costEstimate(provider: ProviderId, model: string, input: number, output: number): number {
  if (["ollama", "lmstudio", "lantas"].includes(String(provider))) return 0;
  const name = model.toLowerCase();
  const cheap = /mini|haiku|flash|nano|small|instant/.test(name);
  const inputRate = cheap ? 0.25 : 3;
  const outputRate = cheap ? 1.25 : 15;
  return (input / 1_000_000) * inputRate + (output / 1_000_000) * outputRate;
}

/** A simple completion check shown as the race's accuracy signal. */
function answerComplete(answer: Answer): boolean {
  return answer.done && !answer.error && answer.text.trim().length >= 12;
}

/**
 * Heuristic accuracy score for a race answer. It rewards finishing cleanly,
 * a substantive answer that mentions the task's words or code, and real tool
 * work in the sandbox. It is a guide for picking a winner, not a judge model.
 */
function accuracyScore(answer: Answer, prompt: string, sandbox: boolean): number {
  if (!answer.done || answer.error) return 0;
  const text = answer.text.trim();
  if (text.length < 8) return 5;
  let score = 40;
  if (text.length >= 40) score += 15;
  if (text.length >= 160) score += 5;
  const words = prompt.toLowerCase().match(/[a-z0-9_]{4,}/g) ?? [];
  const lower = text.toLowerCase();
  const hits = words.filter((word) => lower.includes(word)).length;
  if (words.length && hits / words.length >= 0.25) score += 10;
  if (/```|\b(function|const|def|class|import|export|return)\b/.test(text)) score += 10;
  if (sandbox && answer.steps > 0) score += 15;
  if (sandbox && answer.files.length > 0) score += 10;
  return Math.min(100, score);
}

/** The slowest minus the fastest, in seconds, when both finished cleanly. */
function gap(a: Answer, b: Answer) {
  if (!a.done || !b.done || a.error || b.error) return 0;
  return Math.abs(a.ms - b.ms) / 1000;
}

export function CompareView({
  session,
  seed = "",
  initialSides,
  initialMode = "answer",
  autoAsk = false,
  onClose,
}: {
  session: Session | null;
  seed?: string;
  initialSides?: [CompareSide, CompareSide];
  initialMode?: "answer" | "sandbox";
  autoAsk?: boolean;
  onClose: () => void;
}) {
  const { state, notify, patchWorkspaceFile } = useStore();
  const settings = state.settings;
  const [sides, setSides] = useState<[Side, Side]>(
    () => initialSides ?? defaultSides(session, settings),
  );
  const [question, setQuestion] = useState(seed);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<"answer" | "sandbox">(initialMode);
  const [now, setNow] = useState(() => Date.now());
  const [preference, setPreference] = useState<Record<string, 0 | 1>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Live speed timer while a race round is running.
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !running) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, running]);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  // Follow the answer as it streams, unless the user scrolled up to read.
  useEffect(() => {
    const el = streamRef.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  const recent = useMemo(
    () => (session?.messages.length ? session.messages.slice(-4) : []),
    [session],
  );

  const system = useMemo(() => {
    const files = state.workspace
      .slice(0, 40)
      .map((file) => `${file.dir ? "dir " : "    "}${file.path}`)
      .join("\n");
    const project = state.workspaceName || session?.cwd || "no folder";
    return [
      "You are Lantas, answering one question side by side with another model.",
      `Workspace: ${project}${session?.branch ? ` on ${session.branch}` : ""}.`,
      "Answer directly and concretely for this workspace. Do not call tools, do not describe tool use, and never claim you edited or ran something.",
      "Short paragraphs, sentence case. Use a short code block only when code is the answer. Two models will answer the same question, so make the answer specific rather than balanced.",
      files ? `Workspace files:\n${files}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }, [session?.branch, session?.cwd, state.workspace, state.workspaceName]);

  const history = useMemo<ChatTurn[]>(
    () => (session ? buildHistory(session, 6) : []),
    [session],
  );

  const patchAnswer = (turnId: string, index: 0 | 1, patch: (answer: Answer) => Answer) => {
    setTurns((previous) =>
      previous.map((turn) =>
        turn.id === turnId
          ? {
              ...turn,
              answers: turn.answers.map((answer, spot) =>
                spot === index ? patch(answer) : answer,
              ) as [Answer, Answer],
            }
          : turn,
      ),
    );
  };

  const stop = () => {
    controller.current?.abort();
    controller.current = null;
    setRunning(false);
  };

  const sandboxSystem = (side: Side, seeds: WorkspaceFile[]): string => {
    const snapshot = seeds
      .filter((file) => typeof file.text === "string")
      .slice(0, 16)
      .map((file) => `--- ${file.path} ---\n${file.text.slice(0, 3500)}`)
      .join("\n\n")
      .slice(0, 28_000);
    return [
      "You are Lantas in a split-screen workspace race. You are one of two models with the same task, each in an isolated copy of the project folder.",
      `Workspace folder: ${state.workspaceName || session?.cwd || "project"}${session?.branch ? ` on ${session.branch}` : ""}.`,
      "Use read, list, glob, grep, write, edit and apply_patch to inspect and change files in your own sandbox. Shell, browser and network tools are not available in a race.",
      "Make the requested change with tools, then give a short summary of what changed and why. Never claim a change you did not make.",
      snapshot ? `Starting files in your sandbox:\n${snapshot}` : "The sandbox starts empty.",
    ].join("\n\n");
  };

  const ask = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || running) return;

    const id = uid("compare");
    const raceMode = mode;
    const controllerForRound = new AbortController();
    controller.current = controllerForRound;
    setRunning(true);
    setNow(Date.now());
    setQuestion("");
    stick.current = true;
    const askedOf: [Side, Side] = [{ ...sides[0] }, { ...sides[1] }];
    setTurns((previous) => [
      ...previous,
      {
        id,
        question: prompt,
        answers: [{ ...EMPTY_ANSWER }, { ...EMPTY_ANSWER }],
        sides: askedOf,
        mode: raceMode,
        startedAt: Date.now(),
      },
    ]);

    // Each column is its own conversation: it carries the thread so far plus
    // that side's own earlier answers, never the other model's.
    const messagesFor = (side: number): ChatTurn[] => {
      const prior: ChatTurn[] = turns.flatMap((turn) => {
        // A model only carries its own earlier answers; after a switch, the
        // previous model's replies are not this conversation.
        if (turn.sides[side].model !== sides[side].model) return [];
        const answer = turn.answers[side];
        return [
          { role: "user" as const, content: turn.question },
          ...(answer.text ? [{ role: "assistant" as const, content: answer.text }] : []),
        ];
      });
      return [...history, ...prior, { role: "user", content: prompt }];
    };

    const finish = (spot: 0 | 1, begun: number, usage: StreamUsage, errorText = "") => {
      patchAnswer(id, spot, (answer) => {
        const next: Answer = {
          ...answer,
          done: true,
          ms: performance.now() - begun,
          input: usage.input ?? answer.input,
          output: usage.output ?? answer.output,
          error: errorText,
        };
        return { ...next, accuracy: accuracyScore(next, prompt, raceMode === "sandbox") };
      });
    };

    await Promise.all(
      sides.map(async (side, index) => {
        const spot = index as 0 | 1;
        const begun = performance.now();
        let usage: StreamUsage = {};
        if (!isConfigured(side.provider, settings.providers[side.provider])) {
          patchAnswer(id, spot, () => ({
            ...EMPTY_ANSWER,
            done: true,
            error:
              "This provider is not connected yet. Choose another model or add a key in Settings → Providers.",
          }));
          return;
        }
        try {
          if (raceMode === "answer") {
            await streamChat({
              provider: side.provider,
              config: settings.providers[side.provider],
              model: side.model,
              system,
              messages: messagesFor(spot),
              signal: controllerForRound.signal,
              onDelta: (chunk) => {
                patchAnswer(id, spot, (answer) => ({ ...answer, text: answer.text + chunk }));
              },
              onUsage: (next) => {
                usage = { ...usage, ...next };
                patchAnswer(id, spot, (answer) => ({
                  ...answer,
                  input: usage.input ?? answer.input,
                  output: usage.output ?? answer.output,
                }));
              },
            });
            finish(spot, begun, usage);
            return;
          }

          // Workspace sandbox race: clone the folder into private memory for
          // this side, keep file writes there, and record what changed.
          const sandboxFiles: WorkspaceFile[] = state.workspace
            .filter((file) => !file.dir && typeof file.text === "string")
            .map((file) => ({ ...file }));
          const original = new Map(sandboxFiles.map((file) => [file.path, file.text]));
          const changed = new Set<string>();
          const saveSandbox = async (path: string, content: string): Promise<boolean> => {
            const existing = sandboxFiles.find((file) => file.path === path);
            if (existing) {
              existing.text = content;
              existing.size = content.length;
            } else {
              sandboxFiles.push({
                id: `sandbox-${spot}-${path}`,
                name: path.split("/").pop() ?? path,
                path,
                size: content.length,
                text: content,
                added: 0,
              });
            }
            if (original.get(path) !== content) changed.add(path);
            else changed.delete(path);
            const contents: Record<string, string> = {};
            for (const file of sandboxFiles) {
              if (changed.has(file.path)) contents[file.path] = file.text;
            }
            patchAnswer(id, spot, (answer) => ({ ...answer, files: [...changed], contents }));
            return true;
          };
          const ctx: ToolContext = {
            files: sandboxFiles,
            root: `sandbox-${spot}`,
            agent: "build",
            skills: state.skills,
            saveFile: saveSandbox,
            readFile: async (path) => sandboxFiles.find((file) => file.path === path)?.text ?? null,
            deleteFile: async (path) => {
              const at = sandboxFiles.findIndex((file) => file.path === path);
              if (at < 0) return false;
              sandboxFiles.splice(at, 1);
              changed.add(path);
              patchAnswer(id, spot, (answer) => {
                const contents = { ...answer.contents };
                delete contents[path];
                return { ...answer, files: [...changed], contents };
              });
              return true;
            },
            task: prompt,
            grants: { files: true, terminal: false, control: false },
            settings: {
              theme: settings.theme,
              reduceMotion: settings.reduceMotion,
              notifications: settings.notifications,
              sendOnEnter: settings.sendOnEnter,
              defaultAgent: settings.defaultAgent,
              provider: settings.defaultProvider,
              model: settings.defaultModel,
            },
          };
          await runToolLoop({
            provider: side.provider,
            config: settings.providers[side.provider],
            model: side.model,
            system: sandboxSystem(side, sandboxFiles),
            messages: messagesFor(spot),
            ctx,
            rules: [...defaultRules("auto", true), { tool: "*", pattern: "*", effect: "allow" }],
            signal: controllerForRound.signal,
            approve: async () => true,
            onText: (chunk) => {
              patchAnswer(id, spot, (answer) => ({ ...answer, text: answer.text + chunk }));
            },
            onToolStart: (_callId, _call, label) => {
              patchAnswer(id, spot, (answer) => ({
                ...answer,
                steps: answer.steps + 1,
                tools: [...answer.tools, label],
              }));
            },
            onToolDone: () => {},
            onUsage: (next) => {
              usage = { ...usage, ...next };
              patchAnswer(id, spot, (answer) => ({
                ...answer,
                input: usage.input ?? answer.input,
                output: usage.output ?? answer.output,
              }));
            },
            maxSteps: 6,
            only: SANDBOX_TOOLS,
          });
          finish(spot, begun, usage);
        } catch (error) {
          const aborted =
            controllerForRound.signal.aborted ||
            (error instanceof Error && error.name === "AbortError");
          finish(
            spot,
            begun,
            usage,
            aborted ? "" : error instanceof Error ? error.message : String(error),
          );
        }
      }),
    );

    // The round is over even when it was aborted (closing the view, restarting
    // the effect in development, or the Stop button). Only clear the state if
    // this is still the active round, so a newer round is never marked idle.
    if (controller.current === controllerForRound) {
      controller.current = null;
      setRunning(false);
      if (!controllerForRound.signal.aborted && settings.sound) {
        playChime(settings.chimeDone, "done");
      }
    }
  };

  // A comparison started from the setup card already has its question and
  // models, so it opens straight into two answering chats. The ref keeps
  // React's double-invoked development effects from asking twice.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoAsk || autoStarted.current) return;
    const prompt = seed.trim();
    if (!prompt) return;
    // Deferring by a frame lets a development remount cancel the first timer
    // instead of starting two rounds and aborting one of them. In production
    // this is one frame, not a visible delay.
    const timer = window.setTimeout(() => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      void ask(prompt);
    }, 40);
    return () => window.clearTimeout(timer);
    // ask is intentionally read once, with the initial sides and question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAsk, seed]);

  const tokens = (answer: Answer, prompt = "") =>
    answer.input + answer.output || estimateTokens(answer.text) + estimateTokens(prompt);

  const applyWinnerFiles = async (turn: Turn, index: 0 | 1) => {
    const answer = turn.answers[index];
    const entries = Object.entries(answer.contents ?? {});
    if (!entries.length) {
      notify("That side changed no files.");
      return;
    }
    let applied = 0;
    for (const [path, text] of entries) {
      if (state.workspaceRoot) {
        const ok = await writeWorkspacePath(state.workspaceRoot, path, text);
        if (!ok) {
          notify(`Could not write ${path}.`, "error");
          continue;
        }
      }
      patchWorkspaceFile(path, text);
      applied += 1;
    }
    if (applied) {
      notify(`Applied ${applied} file${applied === 1 ? "" : "s"} from ${prettyModel(turn.sides[index].model)}.`);
    }
  };

  return (
    <section className="chat-compare" aria-label="Compare models">
      <header className="compare-top">
        <span className="compare-top-label">
          <Icon name="diff" size={13} />
          Compare
        </span>
        <div className="compare-mode" role="group" aria-label="Race mode">
          <button
            type="button"
            className={mode === "answer" ? "is-on" : ""}
            disabled={running}
            onClick={() => setMode("answer")}
            title="Both models answer in separate chats"
          >
            Answer race
          </button>
          <button
            type="button"
            className={mode === "sandbox" ? "is-on" : ""}
            disabled={running}
            onClick={() => setMode("sandbox")}
            title="Both models edit an isolated in-memory copy of this folder"
          >
            Workspace sandbox race
          </button>
        </div>
        <div className="compare-top-models">
          {sides.map((side, index) => (
            <span className="compare-top-model" key={index}>
              <span className="compare-side-tag" aria-hidden="true">
                {index === 0 ? "A" : "B"}
              </span>
              <span className="compare-provider">
                {PROVIDERS.find((meta) => meta.id === side.provider)?.name ?? side.provider}
              </span>
              <ModelPicker
                provider={side.provider}
                model={side.model}
                placement="down"
                onPick={(provider, model) => {
                  const next: [Side, Side] = [{ ...sides[0] }, { ...sides[1] }];
                  next[index as 0 | 1] = { provider, model };
                  setSides(next);
                }}
                onConnect={() => notify("Open Settings → Providers to connect this model", "error")}
              />
              {index === 0 && <span className="compare-vs">vs</span>}
            </span>
          ))}
        </div>
        <div className="compare-top-actions">
          {turns.length > 0 && (
            <button
              type="button"
              className="compare-clear"
              onClick={() => {
                setTurns([]);
                setPreference({});
                inputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="compare-exit"
            onClick={onClose}
            title="Back to the single chat"
          >
            Exit
          </button>
        </div>
      </header>

      <div
        className="compare-stream"
        ref={streamRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        <div className="compare-inner">
          {recent.length > 0 && (
            <div className={cx("compare-history", historyOpen && "is-open")}>
              <button
                type="button"
                className="compare-history-toggle"
                onClick={() => setHistoryOpen((open) => !open)}
                aria-expanded={historyOpen}
              >
                <Icon name={historyOpen ? "chevronDown" : "chevronRight"} size={11} />
                <span>Earlier in this thread</span>
                <span className="compare-history-count">
                  {recent.length} message{recent.length === 1 ? "" : "s"}
                </span>
                <span className="compare-history-hint">Context for both chats</span>
              </button>
              {historyOpen && <Transcript messages={recent} compact />}
            </div>
          )}

          {turns.length === 0 ? (
            <div className="compare-welcome">
              <span className="compare-welcome-mark" aria-hidden="true">
                <Icon name="diff" size={18} />
              </span>
              <h2>{mode === "sandbox" ? "Two sandboxes, one task" : "Two chats, one question"}</h2>
              <p>
                {mode === "sandbox"
                  ? "Both models get their own in-memory copy of this folder and may use read, grep, edit and write tools. Nothing touches disk; compare speed, cost, accuracy and changed files, then pick the winner."
                  : "Both models answer from this thread's context in their own conversation. Ask once and read the answers side by side."}
              </p>
            </div>
          ) : (
            turns.map((turn, turnIndex) => {
              const bothDone = turn.answers.every((answer) => answer.done);
              const clean = turn.answers.filter((answer) => answer.done && !answer.error);
              const faster =
                clean.length === 2
                  ? clean[0].ms <= clean[1].ms
                    ? turn.answers.indexOf(clean[0])
                    : turn.answers.indexOf(clean[1])
                  : -1;
              const chosen = preference[turn.id];
              const fasterSide = faster === 0 || faster === 1 ? turn.sides[faster] : null;
              // Winner = higher heuristic accuracy; a tie goes to the faster side.
              const winner =
                bothDone && clean.length === 2
                  ? turn.answers[0].accuracy === turn.answers[1].accuracy
                    ? faster
                    : turn.answers[0].accuracy > turn.answers[1].accuracy
                      ? 0
                      : 1
                  : -1;

              return (
                <div className="compare-turn" key={turn.id}>
                  <div className="msg msg-user compare-question">
                    <div className="user-card">
                      <p>{turn.question}</p>
                    </div>
                  </div>

                  <div className="compare-pair">
                    {sides.map((side, index) => {
                      const answer = turn.answers[index as 0 | 1];
                      const isFast = bothDone && faster === index;
                      const isWinner = winner === index;
                      const racedSide = turn.sides[index as 0 | 1];
                      const liveTokens = tokens(answer, turn.question);
                      const liveInput = answer.input || estimateTokens(turn.question);
                      const liveOutput = answer.output || estimateTokens(answer.text);
                      const liveCost = costEstimate(racedSide.provider, racedSide.model, liveInput, liveOutput);
                      const elapsedMs = answer.done
                        ? answer.ms
                        : running && !answer.error
                          ? Math.max(0, now - turn.startedAt)
                          : 0;
                      return (
                        <article
                          className={cx("compare-pane", isFast && "is-fast", isWinner && "is-winner", chosen === index && "is-picked")}
                          key={index}
                          style={{ animationDelay: `${index * 45}ms` }}
                        >
                          <div className="compare-body">
                            {answer.error ? (
                              <div className="compare-fail">
                                <span className="compare-fail-mark" aria-hidden="true">
                                  <Icon name="plug" size={15} />
                                </span>
                                <p className="compare-fail-title">Model not connected</p>
                                <p className="compare-fail-text">{answer.error}</p>
                                <button
                                  type="button"
                                  onClick={() =>
                                    window.dispatchEvent(
                                      new CustomEvent("lantas:settings", {
                                        detail: { tab: "models" },
                                      }),
                                    )
                                  }
                                >
                                  Open provider settings
                                </button>
                              </div>
                            ) : answer.text ? (
                              <Markdown text={answer.text} />
                            ) : (
                              <div className="compare-wait">
                                <span className="compare-pulse" />
                                {running ? "Thinking…" : "No answer yet"}
                              </div>
                            )}
                            {running && !answer.done && answer.text && (
                              <span className="compare-caret" aria-hidden="true" />
                            )}
                            {answer.files.length > 0 && (
                              <div className="compare-files" aria-label="Sandbox files changed">
                                {answer.files.map((path) => (
                                  <span className="compare-chip" key={path}>
                                    <Icon name="file" size={10} /> {path}
                                  </span>
                                ))}
                              </div>
                            )}
                            {answer.tools.length > 0 && (
                              <div className="compare-tools">
                                <span className="compare-tools-label">Steps ({answer.steps})</span>
                                {answer.tools.slice(-6).map((label, stepIndex) => (
                                  <span className="compare-tool-step" key={stepIndex}>{label}</span>
                                ))}
                              </div>
                            )}
                          </div>

                          <footer className="compare-meta">
                            <span className="compare-model-name">
                              {prettyModel(turn.sides[index as 0 | 1].model)}
                            </span>
                            {isWinner && <span className="compare-win">Winner</span>}
                            {isFast && !isWinner && <span className="compare-win">Faster</span>}
                            <span className="compare-stat">
                              {answer.error
                                ? "—"
                                : elapsedMs
                                  ? `${(elapsedMs / 1000).toFixed(1)}s${running && !answer.done ? "…" : ""}`
                                  : running
                                    ? "running"
                                    : "—"}
                            </span>
                            <span className="compare-stat">
                              {liveTokens.toLocaleString()} tokens
                            </span>
                            <span className="compare-stat">
                              {answer.error
                                ? "failed"
                                : `$${liveCost.toFixed(4)}${running && !answer.done ? "…" : ""}`}
                            </span>
                            {answer.done && !answer.error && (
                              <span className={answer.accuracy >= 60 ? "compare-win" : "compare-stat"}>
                                Accuracy {answer.accuracy}%
                              </span>
                            )}
                            {answer.done && answer.error && (
                              <span className="compare-stat">Failed</span>
                            )}
                            {answer.done && !answer.error && !answerComplete(answer) && (
                              <span className="compare-stat">Empty</span>
                            )}
                            {turn.mode === "sandbox" && answer.done && !answer.error && answer.files.length > 0 && (
                              <button
                                type="button"
                                className="compare-copy"
                                onClick={() => void applyWinnerFiles(turn, index as 0 | 1)}
                                title="Apply this side's changed files to the open folder"
                                aria-label={`Apply files from ${prettyModel(turn.sides[index as 0 | 1].model)}`}
                              >
                                Apply files
                              </button>
                            )}
                            <button
                              type="button"
                              className="compare-copy"
                              onClick={() => {
                                navigator.clipboard?.writeText(answer.text).catch(() => {});
                                notify("Answer copied");
                              }}
                              disabled={!answer.text}
                              aria-label={`Copy ${prettyModel(side.model)} answer`}
                              title="Copy answer"
                            >
                              <Icon name="copy" size={12} />
                            </button>
                          </footer>
                        </article>
                      );
                    })}
                  </div>

                  <div className="compare-turn-foot">
                    <span className="compare-turn-note">
                      {bothDone && clean.length === 2 && fasterSide
                        ? `${turn.mode === "sandbox" ? "Sandbox race · " : ""}${prettyModel(fasterSide.model)} finished ${gap(
                            turn.answers[0],
                            turn.answers[1],
                          ).toFixed(1)}s sooner`
                        : bothDone && clean.length === 1
                          ? "Only one model answered"
                          : bothDone
                            ? "Connect a provider to compare answers"
                          : running
                            ? "Both models are answering…"
                            : ""}
                    </span>
                    <span className="compare-pref-label">Prefer</span>
                    <span className="compare-pref">
                      {turn.sides.map((side, index) => (
                        <button
                          key={index}
                          type="button"
                          className={chosen === index ? "is-on" : ""}
                          onClick={() =>
                            setPreference((previous) => ({
                              ...previous,
                              [turn.id]: index as 0 | 1,
                            }))
                          }
                        >
                          {prettyModel(side.model)}
                        </button>
                      ))}
                    </span>
                    <span className="compare-turn-index">#{turnIndex + 1}</span>
                  </div>
                </div>
              );
            })
          )}
          <div className="compare-tail" />
        </div>
      </div>

      <div className="composer-dock compare-dock">
        <div className={cx("composer compare-composer", running && "is-streaming")}>
          <textarea
            ref={inputRef}
            className="composer-input"
            rows={1}
            value={question}
            placeholder={mode === "sandbox" ? "Give both sandboxes a coding task…" : "Ask both models…"}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void ask(question);
              }
            }}
          />
          <div className="composer-bar">
            <div className="composer-tools">
              <span className="compare-chip">
                <Icon name="folder" size={11} />
                {state.workspaceName || session?.title || "This thread"}
              </span>
              <span className="compare-ask-note">
                {mode === "sandbox" ? "Same task, two isolated sandboxes · in-memory edits only" : "Same question, both chats · live speed, cost and accuracy"}
              </span>
            </div>
            <div className="composer-end">
              {running ? (
                <button
                  type="button"
                  className="send-button is-stop"
                  onClick={stop}
                  aria-label="Stop both models"
                  title="Stop"
                >
                  <Icon name="stop" size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-button"
                  onClick={() => void ask(question)}
                  disabled={!question.trim()}
                  aria-label="Ask both models"
                  title="Ask both models"
                >
                  <Icon name="arrowUp" size={15} strokeWidth={1.8} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
