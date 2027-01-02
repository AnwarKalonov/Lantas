import { buildSystemPrompt } from "./prompt";
import { getProvider, isConfigured, streamChat } from "./providers";
import type { ToolCall, ToolContext, ToolOutcome } from "./tools";
import { executeTool, toolLabel } from "./tools";
import type { ChatImage, ChatTurn, Message, Part, Project, Session, Settings, ToolKind } from "./types";
import { errorText, isAbortError, uid } from "./util";

const MAX_STEPS = 8;

/* ------------------------------------------------------- tool call parsing */

function extractJsonAt(source: string, start: number): { value: unknown; end: number } | null {
  if (source[start] !== "{" && source[start] !== "[") return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const ch = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (!stack.length) break;
      const expected = stack.pop();
      if (expected !== ch) return null;
      if (!stack.length) {
        try {
          return { value: JSON.parse(source.slice(start, index + 1)), end: index + 1 };
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractFirstJson(source: string): { value: unknown; end: number } | null {
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "{" || source[index] === "[") {
      const found = extractJsonAt(source, index);
      if (found) return found;
    }
  }
  return null;
}

function coerceCall(record: any): ToolCall | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const fn = record.function && typeof record.function === "object" ? record.function : undefined;
  let name = String(record.name ?? record.tool ?? fn?.name ?? "").trim();
  let rawArgs = record.arguments ?? record.args ?? record.parameters ?? record.input ?? fn?.arguments ?? fn?.args;
  let args: Record<string, unknown> = {};
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
    } catch {
      args = {};
    }
  } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    args = { ...(rawArgs as Record<string, unknown>) };
  }
  if (!Object.keys(args).length) {
    const rest: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      if (["name", "tool", "function", "arguments", "args", "parameters", "input", "id", "type"].includes(key)) continue;
      rest[key] = value;
    }
    if (Object.keys(rest).length) args = rest;
  }
  if (!name) return null;
  name = name.toLowerCase().replace(/[^a-z_]/g, "");
  if (name === "websearch" || name === "search" || name === "websearchtool") name = "web_search";
  if (name === "webfetch" || name === "fetch" || name === "read_url" || name === "open_url_text") name = "web_fetch";
  if (name === "phoneuse" || name === "phone_use" || name === "phone_tool") name = "phone";
  if (name === "brows" || name === "browsertool") name = "browser";
  if (name === "file" || name === "project" || name === "project_files") name = "files";
  if (name === "mobile_control" || name === "phone_screen" || name === "phonescreen" || name === "screen_use") name = "mobile";
  if (name === "mcp_tool" || name === "mcps") name = "mcp";
  if (name === "git_hub") name = "github";
  return { id: uid("call"), name, args };
}

/**
 * Reads <tool_call> blocks, fenced JSON and bare `browser {…}` lines from a
 * model reply. Returns the calls and the visible text with calls removed.
 */
export function parseToolCalls(raw: string): { calls: ToolCall[]; text: string } {
  const calls: ToolCall[] = [];
  const spans: Array<[number, number]> = [];
  const covered = (index: number) => spans.some(([start, end]) => index >= start && index < end);

  const tag = /<(tool_call|tool|function_call)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(raw))) {
    const inner = match[2];
    const json = extractFirstJson(inner);
    if (!json) continue;
    const call = coerceCall(json.value);
    if (!call) continue;
    calls.push(call);
    spans.push([match.index, match.index + match[0].length]);
  }

  // A bare action object wrapped in a tagless JSON fence: ```json {"name":"phone",...}```
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  while ((match = fence.exec(raw))) {
    if (covered(match.index)) continue;
    const inner = match[1].trim();
    if (!/^[\[{]/.test(inner)) continue;
    let value: any;
    try {
      value = JSON.parse(inner);
    } catch {
      continue;
    }
    const call = coerceCall(value);
    if (call) {
      calls.push(call);
      spans.push([match.index, match.index + match[0].length]);
    }
  }

  // Bare calls written as `phone {"action":"volume_up"}` at the start of a line.
  const names = ["browser", "phone", "music", "computer", "files", "github", "mcp", "mobile", "web_search", "web_fetch"];
  for (const name of names) {
    const re = new RegExp(`(^|\\n)[ \\t]*${name}[ \\t]*(?=\\{)`, "gi");
    while ((match = re.exec(raw))) {
      const brace = raw.indexOf("{", match.index);
      if (brace < 0 || covered(brace)) continue;
      const json = extractJsonAt(raw, brace);
      if (!json) continue;
      const call = coerceCall({ name, arguments: json.value });
      if (!call) continue;
      calls.push(call);
      const start = match.index + (match[1] ? match[1].length : 0);
      spans.push([start, json.end]);
      re.lastIndex = json.end;
    }
  }

  spans.sort((a, b) => a[0] - b[0]);
  let text = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) text += raw.slice(cursor, start);
    cursor = Math.max(cursor, end);
  }
  if (cursor < raw.length) text += raw.slice(cursor);
  text = text
    .replace(/<(?:tool_call|\/tool_call|tool|function_call)\b[^>]*>/gi, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { calls, text };
}

/* -------------------------------------------------- streaming hold-back */

/**
 * Holds back text that may be the start of a tool call, so the user never
 * sees tool JSON in a streaming reply. The final text is rebuilt from the raw
 * reply anyway; this only smooths the live view.
 */
class ToolStream {
  private tail = "";

  push(chunk: string): string {
    let buffer = this.tail + chunk;
    this.tail = "";
    const hold = holdIndex(buffer);
    if (hold >= 0) {
      this.tail = buffer.slice(hold);
      buffer = buffer.slice(0, hold);
    }
    return buffer;
  }

  flush(): string {
    const rest = this.tail;
    this.tail = "";
    return rest;
  }
}

function holdIndex(text: string): number {
  let index = -1;
  const lt = text.lastIndexOf("<");
  if (lt >= 0) {
    const suffix = text.slice(lt).toLowerCase();
    const openers = ["<tool_call>", "<tool_call ", "<tool_call", "<tool>", "<tool ", "<tool"];
    if (openers.some((opener) => opener.startsWith(suffix)) || suffix.startsWith("<tool_call")) {
      index = lt;
    }
  }
  const bare = /(^|\n)[ \t]*(browser|phone|music|computer|files|github|mcp|mobile|web_search|web_fetch)[ \t]*(?:\r?\n[ \t]*)?(?:\{|$)/i.exec(text);
  if (bare) {
    const position = bare.index + (bare[1] ? bare[1].length : 0);
    if (index < 0 || position < index) index = position;
  }
  return index;
}

/* ------------------------------------------------------------- history */

export function buildHistoryTurns(session: Session, limit = 40): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const messages = (session.messages ?? []).slice(-limit);
  for (const message of messages) {
    if (message.streaming) continue;
    if (message.role === "user") {
      const text = message.parts
        .filter((part): part is Extract<Part, { kind: "text" }> => part.kind === "text")
        .map((part) => part.text)
        .join("\n")
        .trim();
      const images: ChatImage[] = [];
      for (const attachment of message.attachments ?? []) {
        if (attachment.kind === "image" && attachment.body?.startsWith("data:")) {
          const [meta, data] = attachment.body.split(",");
          if (data) images.push({ mime: meta.slice(5).split(";")[0] || "image/jpeg", data });
        }
      }
      if (text || images.length) turns.push({ role: "user", content: text || "Look at this image.", images: images.length ? images : undefined });
    } else {
      const text = message.parts
        .filter((part): part is Extract<Part, { kind: "text" }> => part.kind === "text")
        .map((part) => part.text)
        .join("\n")
        .trim();
      if (text) turns.push({ role: "assistant", content: text });
    }
  }
  // Collapse consecutive roles; providers want alternating turns.
  const merged: ChatTurn[] = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) {
      last.content = [last.content, turn.content].filter(Boolean).join("\n\n");
      if (turn.images?.length) last.images = [...(last.images ?? []), ...turn.images];
    } else {
      merged.push({ ...turn });
    }
  }
  return merged;
}

/* ---------------------------------------------------------------- run */

export interface AgentRunOptions {
  session: Session;
  userText: string;
  images: ChatImage[];
  settings: Settings;
  connected: boolean;
  project?: Project;
  history: ChatTurn[];
  signal: AbortSignal;
  updateAssistant: (updater: (message: Message) => Message) => void;
  requestApproval: (call: ToolCall, label: string) => Promise<boolean>;
  updateSettings: (patch: Partial<Settings>) => void;
  openSettings: () => void;
}

export interface AgentRunResult {
  stop: "answer" | "limit" | "aborted" | "error";
}

function kindFor(name: string): ToolKind {
  if (name === "browser") return "browser";
  if (name === "phone") return "phone";
  if (name === "music") return "music";
  if (name === "computer") return "computer";
  if (name === "files") return "files";
  if (name === "github") return "github";
  if (name === "mcp") return "mcp";
  if (name === "mobile") return "mobile";
  if (name === "web_search") return "search";
  return "web";
}

export async function runAgentTurn(options: AgentRunOptions): Promise<AgentRunResult> {
  const { session, settings, signal, updateAssistant } = options;
  const provider = settings.defaultProvider;
  const meta = getProvider(provider);
  const config = settings.providers[provider];
  const model = settings.defaultModel || config?.models?.[0] || meta.models[0];
  if (!config || !isConfigured(provider, config) || !model) {
    updateAssistant((message) => ({
      ...message,
      parts: [
        ...message.parts,
        {
          id: uid("p"),
          kind: "note",
          text: "No provider is connected. Open Settings → Providers and add a key, or sync with your computer.",
        },
      ],
    }));
    return { stop: "error" };
  }

  const system = buildSystemPrompt({ settings, connected: options.connected, project: options.project });
  const turns: ChatTurn[] = [
    ...options.history,
    {
      role: "user",
      content: options.userText || (options.images.length ? "Look at this image." : ""),
      images: options.images.length ? options.images : undefined,
    },
  ];
  const toolContext: ToolContext = {
    settings,
    connected: options.connected,
    project: options.project,
    updateSettings: options.updateSettings,
    openSettings: options.openSettings,
    signal,
  };

  let stop: AgentRunResult["stop"] = "answer";

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    if (signal.aborted) {
      stop = "aborted";
      break;
    }

    const textId = uid("p");
    const reasoningId = uid("p");
    let hasTextPart = false;
    let hasReasoningPart = false;
    let roundText = "";
    let reasoningStarted = 0;
    let stepRaw = "";
    const filter = new ToolStream();

    const writeText = () => {
      const text = roundText;
      if (!hasTextPart) {
        hasTextPart = true;
        updateAssistant((message) => ({
          ...message,
          parts: [...message.parts, { id: textId, kind: "text", text }],
        }));
      } else {
        updateAssistant((message) => ({
          ...message,
          parts: message.parts.map((part) =>
            part.id === textId && part.kind === "text" ? { ...part, text } : part,
          ),
        }));
      }
    };

    try {
      await streamChat({
        provider,
        config,
        model,
        system,
        messages: turns,
        signal,
        onDelta: (delta) => {
          stepRaw += delta;
          const safe = filter.push(delta);
          if (safe) {
            roundText += safe;
            writeText();
          }
        },
        onReasoning: (delta) => {
          if (!delta) return;
          if (!hasReasoningPart) {
            hasReasoningPart = true;
            reasoningStarted = Date.now();
            updateAssistant((message) => ({
              ...message,
              parts: [
                ...message.parts,
                { id: reasoningId, kind: "reasoning", text: delta, state: "run" },
              ],
            }));
          } else {
            updateAssistant((message) => ({
              ...message,
              parts: message.parts.map((part) =>
                part.id === reasoningId && part.kind === "reasoning"
                  ? { ...part, text: part.text + delta }
                  : part,
              ),
            }));
          }
        },
        onUsage: (usage) => {
          const added = (usage.input ?? 0) + (usage.output ?? 0);
          if (!added) return;
          updateAssistant((message) => ({
            ...message,
            tokens: (message.tokens ?? 0) + added,
          }));
        },
      });
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        stop = "aborted";
      } else {
        stop = "error";
        if (hasReasoningPart) {
          updateAssistant((message) => ({
            ...message,
            parts: message.parts.map((part) =>
              part.id === reasoningId && part.kind === "reasoning"
                ? { ...part, state: "done", durationMs: Date.now() - reasoningStarted }
                : part,
            ),
          }));
        }
        updateAssistant((message) => ({
          ...message,
          parts: [
            ...message.parts,
            {
              id: uid("p"),
              kind: "note",
              text: `The model request failed: ${errorText(error)}`,
            },
          ],
        }));
      }
      break;
    }

    const parsed = parseToolCalls(stepRaw);
    const finalText = parsed.text.trim();

    if (hasReasoningPart) {
      const durationMs = Date.now() - reasoningStarted;
      updateAssistant((message) => ({
        ...message,
        parts: message.parts.map((part) =>
          part.id === reasoningId && part.kind === "reasoning"
            ? { ...part, state: "done", durationMs }
            : part,
        ),
      }));
    }
    if (finalText) {
      roundText = finalText;
      writeText();
    } else if (hasTextPart) {
      updateAssistant((message) => ({
        ...message,
        parts: message.parts.filter((part) => part.id !== textId),
      }));
    }

    if (!parsed.calls.length) {
      if (!finalText && !hasTextPart && !hasReasoningPart) {
        updateAssistant((message) => ({
          ...message,
          parts: [...message.parts, { id: uid("p"), kind: "note", text: "The model returned an empty reply." }],
        }));
      }
      stop = "answer";
      break;
    }

    const results: string[] = [];
    let declined = false;
    for (const call of parsed.calls) {
      if (signal.aborted) break;
      const label = toolLabel(call);
      const args = call.args ?? {};
      const action = String(args.action ?? "").toLowerCase();
      // Tools with no action pick a default from the arguments (a path plus
      // content is a write), so ask mode must use the same rule.
      const filesWrite =
        call.name === "files" &&
        (action
          ? ["write", "create", "edit", "delete", "remove"].includes(action)
          : args.content !== undefined || args.text !== undefined);
      const githubWrite =
        call.name === "github" &&
        (action
          ? ["write", "write_file", "commit", "create_repo", "delete", "delete_file"].includes(action)
          : args.content !== undefined ||
            args.text !== undefined ||
            Boolean(args.name && !args.path && !args.repo));
      const risky =
        call.name === "phone" ||
        call.name === "computer" ||
        call.name === "mobile" ||
        filesWrite ||
        githubWrite ||
        (call.name === "mcp" && action === "call");
      const needsApproval = settings.permissionMode === "ask" && risky;

      if (needsApproval) {
        const allowed = await options.requestApproval(call, label);
        if (!allowed) {
          declined = true;
          results.push(
            `TOOL RESULT ${call.name}${action ? ` (${action})` : ""}: The user declined this action. Do not run it again unless the user asks.`,
          );
          updateAssistant((message) => ({
            ...message,
            parts: [
              ...message.parts,
              {
                id: uid("p"),
                kind: "tool",
                tool: kindFor(call.name),
                name: call.name,
                label: `${label} — declined`,
                state: "error",
                detail: "The user declined this action.",
              },
            ],
          }));
          continue;
        }
      }

      const toolPartId = uid("p");
      const started = Date.now();
      updateAssistant((message) => ({
        ...message,
        parts: [
          ...message.parts,
          {
            id: toolPartId,
            kind: "tool",
            tool: kindFor(call.name),
            name: call.name,
            label,
            state: "run",
          },
        ],
      }));

      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(call, toolContext);
      } catch (error) {
        outcome = {
          label,
          tool: kindFor(call.name),
          result: `Tool error: ${errorText(error)}`,
          state: "error",
        };
      }
      const durationMs = Date.now() - started;
      const failed = outcome.state === "error";
      const detail = outcome.result.length > 400 ? `${outcome.result.slice(0, 400)}…` : outcome.result;
      updateAssistant((message) => ({
        ...message,
        parts: message.parts.map((part) =>
          part.id === toolPartId && part.kind === "tool"
            ? {
                ...part,
                label: outcome.label || label,
                state: failed ? "error" : "done",
                durationMs,
                detail,
              }
            : part,
        ),
      }));
      if (outcome.showcase) {
        updateAssistant((message) => ({
          ...message,
          parts: [...message.parts, { id: uid("p"), kind: "showcase", showcase: outcome.showcase! }],
        }));
      }
      results.push(`TOOL RESULT ${call.name}${action ? ` (${action})` : ""}:\n${outcome.result}`);
    }

    if (signal.aborted) {
      stop = "aborted";
      break;
    }
    if (!results.length) {
      stop = declined ? "answer" : "answer";
      break;
    }

    turns.push({ role: "assistant", content: (parsed.text || "Using tools.").slice(0, 4000) });
    turns.push({
      role: "user",
      content: `${results.join("\n\n")}\n\nUse another tool if you still need one. Otherwise give the user the final answer now with no tool call.`,
    });

    if (step === MAX_STEPS) {
      stop = "limit";
      updateAssistant((message) => ({
        ...message,
        parts: [
          ...message.parts,
          { id: uid("p"), kind: "note", text: "Stopped after 8 tool steps. Ask me to continue if you want more." },
        ],
      }));
    }
  }

  return { stop };
}
