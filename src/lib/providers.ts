import type { ProviderConfig, ProviderId, ProviderMeta } from "./types";
import { DEMO } from "./demoFlag";
import { PROVIDERS } from "./data";
import { opencodeServer, opencodeStatus } from "./opencode";
import { MarkerFilter, ThinkTagFilter } from "./text";

/* ------------------------------------------------------------------ *
 * HTTP bridge
 *
 * In the browser we use fetch, which is subject to CORS. Inside the
 * Tauri shell the http plugin routes through Rust instead, so any
 * provider works and API keys never hit a browser CORS preflight.
 * ------------------------------------------------------------------ */

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function httpFetch(input: string, init: RequestInit): Promise<Response> {
  if (inTauri) {
    try {
      const mod = await import("@tauri-apps/plugin-http");
      return await mod.fetch(input, init as never);
    } catch {
      /* plugin missing or blocked — fall back to webview fetch */
    }
  }
  return fetch(input, init);
}

export function getProvider(id: ProviderId): ProviderMeta {
  return PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0];
}

export function resolveBase(config: ProviderConfig, meta: ProviderMeta): string {
  const configured = (config.baseUrl || "").trim();
  // A key pasted into the Base URL field would otherwise produce an invalid URL.
  const base = /^https?:\/\//i.test(configured) ? configured : meta.baseUrl.trim();
  return base.replace(/\/+$/, "");
}

/** Keys arrive from clipboard with stray whitespace or quotes often enough to strip. */
export function apiKeyOf(config: ProviderConfig): string {
  return (config.apiKey || "").trim().replace(/^["'`]|["'`]$/g, "").trim();
}

const PRETTY: Record<string, string> = {
  "claude-opus-4-5": "Opus 4.5",
  "claude-sonnet-4-5": "Sonnet 4.5",
  "claude-haiku-4-5": "Haiku 4.5",
  "gpt-5.1": "GPT-5.1",
  "gpt-5.1-mini": "GPT-5.1 mini",
  "gpt-4.1": "GPT-4.1",
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.6-flash": "Gemini 3.6 Flash",
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite",
  "gemini-4-live": "Gemini 4 Live",
  "gemini-3.8-live": "Gemini 3.8 Live",
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "anthropic/claude-opus-4.5": "Claude Opus 4.5",
  "openai/gpt-5.1": "GPT-5.1",
  "google/gemini-3-pro": "Gemini 3 Pro",
  "qwen/qwen3-coder": "Qwen3 Coder",
  "llama-3.3-70b-versatile": "Llama 3.3 70B",
  "qwen-3-32b": "Qwen3 32B",
  "moonshotai/kimi-k2-instruct": "Kimi K2",
  "minimaxai/minimax-m3.1-flash": "MiniMax M3.1 Flash",
  "moonshotai/kimi-k3.1-pro": "Kimi K3.1 Pro",
  "z-ai/glm-5.3-flash": "GLM 5.3 Flash",
  "mistralai/mistral-large-4-1t-a52b": "Mistral Large 4",
  "google/gemma-4-31b-it": "Gemma 4 31B",
  "nvidia/nemotron-3.5-lightning-30b-a3b": "Nemotron 3.5 Lightning",
  "qwen3-coder:30b": "Qwen3 Coder 30B",
  "llama3.3:latest": "Llama 3.3",
  "deepseek-r1:14b": "DeepSeek R1 14B",
};

export function prettyModel(model: string): string {
  return PRETTY[model] ?? model.replace(/^[a-z0-9-]+\//i, "");
}

/**
 * Whether a model can take an image at all. Text-only models reject the whole
 * request when a screenshot is attached, so the browser falls back to the DOM
 * scan for them instead of spending a turn on a failed image call.
 */
const VISION_MODEL =
  /(gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|(^|[-/])o[34](-|$)|claude-(3|4)|gemini|gemma-?3|llama-?3\.2.*vision|llama-?4|qwen.*(vl|vision)|pixtral|llava|moondream|internvl|minicpm-v|grok.*vision|mistral-small-3)/i;

export function canSeeImages(_provider: ProviderId, model: string): boolean {
  const name = (model || "").toLowerCase();
  if (!name) return false;
  // Coder, reasoning and math builds are text-only even when a sibling in the
  // same family has a vision variant.
  if (/(coder|deepseek-(r1|v3)|math|reason|text-only)/.test(name)) return false;
  return VISION_MODEL.test(name);
}

export function isConfigured(id: ProviderId, config: ProviderConfig): boolean {
  // The demo build has no keys and no model: every provider looks ready so the
  // interface matches the real app. No request ever leaves the demo (streamChat
  // returns a preset line and the demo turn engine answers before it).
  if (DEMO) return Boolean(config);
  const meta = getProvider(id);
  if (!config.enabled) return false;
  // The local OpenCode install has no base URL to type and no key to paste.
  // It is offered as soon as it is enabled; the picker asks its CLI for the
  // catalog when it opens, so the first look fills the list.
  if (meta.kind === "opencode") return true;
  // The built-in local runner is ready only after at least one model is
  // downloaded; an empty server is still useful for browsing the catalog.
  if (id === "lantas") return config.enabled && config.models.length > 0;
  if (meta.needsKey && !apiKeyOf(config)) return false;
  return Boolean(resolveBase(config, meta));
}

export interface ChatImage {
  /** image/jpeg, image/png, image/webp */
  mime: string;
  /** Base64 without the data: prefix. */
  data: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  images?: ChatImage[];
}

export interface StreamUsage {
  input?: number;
  output?: number;
}

export interface StreamOptions {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  system?: string;
  messages: ChatTurn[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  /** Thinking/reasoning deltas, kept separate from the visible answer. */
  onReasoning?: (text: string) => void;
  onUsage?: (usage: StreamUsage) => void;
  /**
   * Why the stream stopped. "length" means the provider cut the reply at its
   * output-token limit, so the text or tool call is incomplete.
   */
  onFinish?: (reason: "stop" | "length") => void;
}

/* ------------------------------------------------------------------ *
 * Line reader shared by SSE and NDJSON
 * ------------------------------------------------------------------ */

async function readLines(
  response: Response,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("This provider returned an empty response body.");
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    if (signal.aborted) {
      reader.cancel().catch(() => {});
      throw new DOMException("aborted", "AbortError");
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) onLine(line.replace(/\r$/, ""));
  }
  if (buffer.trim()) onLine(buffer.trim());
}

function ssePayload(line: string): string | null {
  if (!line.startsWith("data:")) return null;
  return line.slice(5).trim();
}

/* ------------------------------------------------------------------ *
 * Anthropic Messages API
 * ------------------------------------------------------------------ */

async function streamAnthropic(options: StreamOptions): Promise<void> {
  const meta = getProvider("anthropic");
  const base = resolveBase(options.config, meta);

  const response = await httpFetch(`${base}/v1/messages`, {
    method: "POST",
    signal: options.signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKeyOf(options.config),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: options.model,
      // A 4096-token cap cut every file longer than a screen in half. Newer
      // Claude models take up to 64k output tokens; the first Claude 3 models
      // cap at 4096 and Claude 3.5 at 8192, so pick by model.
      max_tokens: /claude-3-(opus|sonnet|haiku)/i.test(options.model)
        ? 4096
        : /claude-3[.-]5/i.test(options.model)
          ? 8192
          : 32000,
      stream: true,
      // Cache the system prompt: an agent turn re-sends it on every step, and
      // Anthropic charges and processes a cached prefix far faster than a cold
      // one. Providers that ignore the field simply ignore it.
      ...(options.system
        ? {
            system: [
              {
                type: "text",
                text: options.system,
                cache_control: { type: "ephemeral" },
              },
            ],
          }
        : {}),
      messages: options.messages.map((message) =>
        message.images?.length
          ? {
              role: message.role,
              content: [
                ...message.images.map((image) => ({
                  type: "image",
                  source: { type: "base64", media_type: image.mime, data: image.data },
                })),
                ...(message.content ? [{ type: "text", text: message.content }] : []),
              ],
            }
          : { role: message.role, content: message.content },
      ),
    }),
  });

  if (!response.ok) throw await httpError(response);

  await readLines(
    response,
    (line) => {
      const payload = ssePayload(line);
      if (!payload || payload === "[DONE]") return;
      let event: any;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
        options.onDelta(event.delta.text ?? "");
      }
      if (
        event.type === "content_block_delta" &&
        event.delta?.type === "thinking_delta" &&
        typeof event.delta.thinking === "string"
      ) {
        options.onReasoning?.(event.delta.thinking);
      }
      if (event.type === "message_start") {
        options.onUsage?.({ input: event.message?.usage?.input_tokens });
      }
      if (event.type === "message_delta") {
        if (event.usage) options.onUsage?.({ output: event.usage.output_tokens });
        const stop = event.delta?.stop_reason;
        if (typeof stop === "string" && stop) {
          options.onFinish?.(stop === "max_tokens" ? "length" : "stop");
        }
      }
      if (event.type === "error") {
        throw new Error(event.error?.message ?? "Anthropic returned an error.");
      }
    },
    options.signal,
  );
}

/* ------------------------------------------------------------------ *
 * OpenAI-compatible chat completions (OpenAI, OpenRouter, Groq,
 * LM Studio, custom gateways)
 * ------------------------------------------------------------------ */

async function streamOpenAI(options: StreamOptions): Promise<void> {
  const meta = getProvider(options.provider);
  const base = resolveBase(options.config, meta);
  const history = isLocalStream(options) ? alternatingTurns(options.messages) : options.messages;
  const messages = [
    ...(options.system ? [{ role: "system", content: options.system }] : []),
    ...history.map((message) =>
      message.images?.length
        ? {
            role: message.role,
            content: [
              ...(message.content ? [{ type: "text", text: message.content }] : []),
              ...message.images.map((image) => ({
                type: "image_url",
                image_url: { url: `data:${image.mime};base64,${image.data}` },
              })),
            ],
          }
        : { role: message.role, content: message.content },
    ),
  ];

  const response = await httpFetch(`${base}/chat/completions`, {
    method: "POST",
    signal: options.signal,
    headers: {
      "content-type": "application/json",
      ...(apiKeyOf(options.config) ? { authorization: `Bearer ${apiKeyOf(options.config)}` } : {}),
      ...(options.provider === "openrouter"
        ? { "http-referer": "https://github.com/AnwarKalonov/Lantas", "x-title": "Lantas" }
        : {}),
    },
    body: JSON.stringify({
      model: options.model,
      messages,
      stream: true,
      ...(options.provider === "nvidia" ? {} : { stream_options: { include_usage: true } }),
    }),
  });

  if (!response.ok) {
    const error = await httpError(response);
    if (options.provider === "opencode" && response.status === 403) {
      throw new Error(
        `OpenCode refused this model. Free-tier models only work inside the OpenCode app, so choose a pay-as-you-go model, or verify the key at opencode.ai/console. ${error.message}`,
      );
    }
    throw error;
  }

  await readLines(
    response,
    (line) => {
      const payload = ssePayload(line);
      if (!payload || payload === "[DONE]") return;
      let event: any;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }
      const choice = event.choices?.[0]?.delta;
      const delta = choice?.content;
      if (typeof delta === "string" && delta) options.onDelta(delta);
      const reasoning =
        choice?.reasoning_content ??
        choice?.reasoning ??
        (Array.isArray(choice?.reasoning_details)
          ? choice.reasoning_details
              .map((detail: any) => detail?.text ?? detail?.summary ?? "")
              .join("")
          : "");
      if (typeof reasoning === "string" && reasoning) {
        options.onReasoning?.(reasoning);
      }
      if (event.usage) {
        options.onUsage?.({
          input: event.usage.prompt_tokens,
          output: event.usage.completion_tokens,
        });
      }
      const finish = event.choices?.[0]?.finish_reason;
      if (typeof finish === "string" && finish) {
        options.onFinish?.(finish === "length" ? "length" : "stop");
      }
      if (event.error) throw new Error(event.error.message ?? "Provider returned an error.");
    },
    options.signal,
  );
}

/* ------------------------------------------------------------------ *
 * OpenCode on this Mac
 *
 * OpenCode's local server already holds the user's provider sign-ins. A
 * session message accepts a model, a system prompt and a tools map, so Lantas
 * can use those models for its own agent loop without OpenCode's tools
 * interfering. One request answers one turn; the transcript carries the
 * conversation.
 * ------------------------------------------------------------------ */

/** OpenCode 2 uses HTTP Basic auth with the fixed user name `opencode`. */
function openCodeAuth(password: string): Record<string, string> {
  if (!password) return {};
  try {
    return { authorization: `Basic ${btoa(`opencode:${password}`)}` };
  } catch {
    return {};
  }
}

/**
 * Free OpenCode rows (`…-free`, `big-pickle`) work only through OpenCode
 * itself. The hosted gateway refuses them from other clients, so a Lantas
 * chat that picked one under the gateway provider goes through the local
 * OpenCode server instead, where the same free rows are on the user's list.
 */
function isOpenCodeFreeModel(model: string): boolean {
  const id = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  return /-free$/i.test(id) || /^big-pickle$/i.test(id);
}

/** Reads the sentence out of an OpenCode error object. */
function openCodeError(data: any): string {
  const error = data?.info?.error ?? data?.error;
  if (!error) return "";
  if (typeof error === "string") return error;
  const message = error?.data?.message ?? error?.message ?? error?.name ?? error?._tag;
  if (typeof message === "string") return message;
  try {
    return JSON.stringify(error).slice(0, 300);
  } catch {
    return "";
  }
}

/**
 * OpenCode's free-tier refusal arrives as a long gateway wall of text. Turn
 * it into one short sentence that says what to do instead.
 */
function openCodeFriendlyError(reason: string): string {
  if (/free usage limit|free models work in opencode|free models are refused|free-tier|free limit/i.test(reason)) {
    return "OpenCode's free limit is reached for this model. Pick a paid OpenCode model in Settings → Providers, or connect another provider such as Google or OpenRouter. The limit resets by itself later.";
  }
  return `OpenCode: ${reason}`;
}

function wrapOpenCodeError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(openCodeFriendlyError(message));
}

/** `provider/model` from `opencode models`, or the same pairs in v2. */
function openCodeModel(model: string): { providerID: string; modelID: string } {
  const slash = model.indexOf("/");
  return slash > 0
    ? { providerID: model.slice(0, slash), modelID: model.slice(slash + 1) }
    : { providerID: "opencode", modelID: model };
}

function openCodePrompt(options: StreamOptions, transcript: string, images: number): string {
  const parts: string[] = [];
  // OpenCode 2 has no per-prompt system field, so the instructions travel in
  // the prompt text ahead of the conversation.
  if (options.system) {
    parts.push(
      `[Instructions]\nDo not call any tool. Answer in plain text only; Lantas runs tools itself.\n${options.system}`,
    );
  }
  parts.push(
    `[Conversation]\n${transcript}${
      images
        ? `\n\n[${images} image${images === 1 ? " is" : "s are"} attached to this chat but not sent to this provider.]`
        : ""
    }`,
  );
  return parts.join("\n\n");
}

/**
 * OpenCode 2 server: POST /api/session, POST /api/session/:id/prompt, then
 * poll GET /api/session/:id/message until the session records an idle message
 * and read the assistant's text parts. One session per turn.
 */
async function streamOpenCodeV2(
  options: StreamOptions,
  base: string,
  auth: Record<string, string>,
  providerID: string,
  modelID: string,
  promptText: string,
): Promise<void> {
  const headers = { ...auth, "content-type": "application/json" };
  const created = await httpFetch(`${base}/api/session`, {
    method: "POST",
    signal: options.signal,
    headers,
    body: JSON.stringify({
      title: "Lantas",
      model: { providerID, id: modelID },
      // A free OpenCode model is refused unless the model request carries at
      // least two official tools. Keep `read` and `glob` visible so free rows
      // pass that check, and deny every other tool so OpenCode never edits,
      // runs commands or opens the network during a Lantas turn. The prompt
      // also tells the model to answer without calling them.
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "*", effect: "allow" },
        { action: "glob", resource: "*", effect: "allow" },
      ],
    }),
  });
  if (!created.ok) throw wrapOpenCodeError(await httpError(created));
  const createdData: any = await created.json();
  const id: string | undefined = createdData?.data?.id ?? createdData?.id;
  if (!id) throw new Error("OpenCode did not return a session.");
  const path = `${base}/api/session/${encodeURIComponent(id)}`;

  try {
    const sent = await httpFetch(`${path}/prompt`, {
      method: "POST",
      signal: options.signal,
      headers,
      body: JSON.stringify({ text: promptText }),
    });
    if (!sent.ok) throw wrapOpenCodeError(await httpError(sent));

    let emitted = "";
    let emittedReasoning = "";
    let usageSent = false;
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      if (options.signal.aborted) {
        void httpFetch(`${path}/interrupt`, {
          method: "POST",
          headers,
          body: "{}",
        }).catch(() => {});
        throw new DOMException("aborted", "AbortError");
      }
      await new Promise((resolve) => setTimeout(resolve, 320));
      const listed = await httpFetch(`${path}/message?order=asc&limit=200`, {
        method: "GET",
        headers: auth,
        signal: options.signal,
      });
      if (!listed.ok) {
        if (listed.status >= 500) continue;
        throw wrapOpenCodeError(await httpError(listed));
      }
      const listedData: any = await listed.json();
      const messages: any[] = Array.isArray(listedData?.data) ? listedData.data : [];
      const assistants = messages.filter((message) => message?.type === "assistant");
      const content = assistants.flatMap((message) =>
        Array.isArray(message.content) ? message.content : [],
      );
      const text = content
        .filter((part: any) => part?.type === "text" && typeof part.text === "string")
        .map((part: any) => part.text)
        .join("");
      const reasoning = content
        .filter((part: any) => part?.type === "reasoning" && typeof part.text === "string")
        .map((part: any) => part.text)
        .join("");
      if (reasoning.length > emittedReasoning.length && reasoning.startsWith(emittedReasoning)) {
        options.onReasoning?.(reasoning.slice(emittedReasoning.length));
        emittedReasoning = reasoning;
      }
      if (text.length > emitted.length && text.startsWith(emitted)) {
        options.onDelta(text.slice(emitted.length));
        emitted = text;
      }
      if (!usageSent) {
        const tokens = assistants[assistants.length - 1]?.tokens;
        if (tokens && (tokens.input !== undefined || tokens.output !== undefined || tokens.prompt !== undefined || tokens.completion !== undefined)) {
          options.onUsage?.({
            input: tokens.input ?? tokens.prompt,
            output: tokens.output ?? tokens.completion,
          });
          usageSent = true;
        }
      }
      const idle = messages.find((message) => message?.type === "idle");
      if (!idle) continue;
      const failedOutcome = idle.outcome === "failed" || idle.outcome === "interrupted";
      const reason = failedOutcome
        ? openCodeError(idle) ||
          openCodeError(assistants[assistants.length - 1] ?? {}) ||
          String(idle.outcome || "failed")
        : openCodeError(assistants[assistants.length - 1] ?? {});
      // A failed turn is an error even when part of an answer arrived.
      if (reason && (failedOutcome || !emitted)) {
        throw new Error(openCodeFriendlyError(reason));
      }
      if (!emitted) {
        throw new Error(
          "OpenCode returned an empty answer. Check the model in Settings → Providers, then try again.",
        );
      }
      return;
    }
    throw new Error("OpenCode did not finish within 10 minutes.");
  } finally {
    // A session per turn keeps the transcript in Lantas; do not leave one
    // behind for every message.
    try {
      await httpFetch(path, { method: "DELETE", headers: auth });
    } catch {
      /* the session is harmless when it stays behind */
    }
  }
}

async function streamOpenCodeLocal(options: StreamOptions): Promise<void> {
  const { base, password } = await opencodeServer();
  const auth = openCodeAuth(password);

  // OpenCode 2 moved the server API under /api: POST /api/session,
  // POST /api/session/:id/prompt and GET /api/session/:id/message, and it
  // always requires Basic auth. OpenCode 1 uses POST /session and
  // POST /session/:id/message. A 1.x server answers /api/info with 404.
  let v2 = false;
  let probe = await httpFetch(`${base}/api/info`, {
    method: "GET",
    headers: auth,
    signal: options.signal,
  });
  if (!probe.ok && probe.status === 404) {
    probe = await httpFetch(`${base}/api/health`, {
      method: "GET",
      headers: auth,
      signal: options.signal,
    });
  }
  if (probe.ok) {
    v2 = true;
  } else if (probe.status === 401) {
    throw new Error(
      "OpenCode asked for its server password. Close other OpenCode servers on this Mac, or restart Lantas so it can start its own.",
    );
  } else {
    const legacy = await httpFetch(`${base}/config`, {
      method: "GET",
      headers: auth,
      signal: options.signal,
    });
    if (!legacy.ok) {
      if (legacy.status === 401) {
        throw new Error(
          "OpenCode asked for its server password. Close other OpenCode servers on this Mac, or restart Lantas so it can start its own.",
        );
      }
      throw await httpError(legacy);
    }
  }

  const transcript = options.messages
    .map(
      (message) =>
        `${message.role === "user" ? "User" : "Assistant"}:\n${message.content}`,
    )
    .join("\n\n");
  const images = options.messages.reduce(
    (total, message) => total + (message.images?.length ?? 0),
    0,
  );
  const { providerID, modelID } = openCodeModel(options.model);

  if (v2) {
    await streamOpenCodeV2(
      options,
      base,
      auth,
      providerID,
      modelID,
      openCodePrompt(options, transcript, images),
    );
    return;
  }

  const created = await httpFetch(`${base}/session`, {
    method: "POST",
    signal: options.signal,
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ title: "Lantas" }),
  });
  if (!created.ok) throw wrapOpenCodeError(await httpError(created));
  const session = (await created.json()) as { id?: string };
  const id = session.id;
  if (!id) throw new Error("OpenCode did not return a session.");

  try {
    const response = await httpFetch(`${base}/session/${id}/message`, {
      method: "POST",
      signal: options.signal,
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        model: { providerID, modelID },
        ...(options.system ? { system: options.system } : {}),
        // OpenCode is the model gateway here; Lantas owns the tools, so none
        // of OpenCode's own tools run during this turn.
        tools: { "*": false },
        parts: [
          {
            type: "text",
            text: images
              ? `${transcript}\n\n[${images} image${images === 1 ? " is" : "s are"} attached to this chat but not sent to this provider.]`
              : transcript,
          },
        ],
      }),
    });
    if (!response.ok) throw wrapOpenCodeError(await httpError(response));
    const data: any = await response.json();
    const parts: any[] = Array.isArray(data.parts) ? data.parts : [];
    const reasoning = parts
      .filter((part) => part?.type === "reasoning" && typeof part.text === "string")
      .map((part) => part.text)
      .join("");
    if (reasoning) options.onReasoning?.(reasoning);
    const text = parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("");
    if (text) options.onDelta(text);
    const tokens = data.info?.tokens;
    if (tokens) {
      options.onUsage?.({
        input: tokens.input ?? tokens.prompt,
        output: tokens.output ?? tokens.completion,
      });
    }
    if (!text) {
      const reason =
        data.info?.error?.data?.message ??
        data.info?.error?.message ??
        data.info?.error?.name;
      throw new Error(
        reason
          ? openCodeFriendlyError(String(reason))
          : "OpenCode returned an empty answer. Check the model in Settings → Providers, then try again.",
      );
    }
  } finally {
    // A session per turn keeps the transcript in Lantas; do not leave one
    // behind for every message.
    try {
      await httpFetch(`${base}/session/${id}`, { method: "DELETE", headers: auth });
    } catch {
      /* the session is harmless when it stays behind */
    }
  }
}

/* ------------------------------------------------------------------ *
 * Google Gemini (streaming generateContent)
 * ------------------------------------------------------------------ */

/** Gemini 4 Argon and its successors are served by the Interactions API only. */
export function needsInteractions(model: string): boolean {
  return /^gemini-4/i.test(model);
}

/**
 * Interactions API, stateless streaming.
 * History is resent as steps: user_input / model_output blocks.
 */
async function streamGoogleInteractions(options: StreamOptions): Promise<void> {
  const meta = getProvider("google");
  const base = resolveBase(options.config, meta);

  const steps = options.messages.map((message) => ({
    type: message.role === "assistant" ? "model_output" : "user_input",
    content: [
      ...(message.content ? [{ type: "text", text: message.content }] : []),
      ...(message.images ?? []).map((image) => ({
        type: "image",
        mime_type: image.mime,
        data: image.data,
      })),
    ],
  }));

  const response = await httpFetch(`${base}/interactions?alt=sse`, {
    method: "POST",
    signal: options.signal,
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKeyOf(options.config),
    },
    body: JSON.stringify({
      model: options.model,
      input: steps,
      stream: true,
      // Client-held history: nothing is retained on Google's side.
      store: false,
      ...(options.system ? { system_instruction: options.system } : {}),
    }),
  });

  if (!response.ok) throw await httpError(response);

  await readLines(
    response,
    (line) => {
      const payload = ssePayload(line);
      if (!payload) return;
      let event: any;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }
      if (event.event_type === "error" || event.error) {
        throw new Error(event.error?.message ?? "Google returned an error.");
      }
      const delta = event.delta;
      if (
        (event.event_type === "step.delta" || event.event_type === "content.delta") &&
        (delta?.type === "thought" || delta?.type === "thinking") &&
        typeof delta.text === "string"
      ) {
        options.onReasoning?.(delta.text);
      } else if (
        (event.event_type === "step.delta" || event.event_type === "content.delta") &&
        delta?.type === "text" &&
        typeof delta.text === "string"
      ) {
        options.onDelta(delta.text);
      }
      const usage = event.interaction?.usage ?? event.usage;
      if (event.event_type === "interaction.completed" && usage) {
        options.onUsage?.({
          input: usage.total_input_tokens,
          output: usage.total_output_tokens,
        });
      }
    },
    options.signal,
  );
}

async function streamGoogle(options: StreamOptions): Promise<void> {
  if (needsInteractions(options.model)) return streamGoogleInteractions(options);

  const meta = getProvider("google");
  const base = resolveBase(options.config, meta);

  const contents = options.messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [
      ...(message.content ? [{ text: message.content }] : []),
      ...(message.images ?? []).map((image) => ({
        inline_data: { mime_type: image.mime, data: image.data },
      })),
    ],
  }));

  const response = await httpFetch(
    `${base}/models/${encodeURIComponent(options.model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      signal: options.signal,
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKeyOf(options.config),
      },
      body: JSON.stringify({
        contents,
        ...(options.system ? { systemInstruction: { parts: [{ text: options.system }] } } : {}),
      }),
    },
  );

  if (!response.ok) {
    const error = await httpError(response);
    if (/interactions api/i.test(error.message)) {
      // This model moved to the newer transport.
      return streamGoogleInteractions(options);
    }
    throw error;
  }

  // Gemini sends usageMetadata on every chunk, and each one carries the
  // running totals. Keep the last values and report them once when the
  // stream ends, so the app does not add the prompt tokens many times.
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  await readLines(
    response,
    (line) => {
      const payload = ssePayload(line);
      if (!payload) return;
      let event: any;
      try {
        event = JSON.parse(payload);
      } catch {
        return;
      }
      const parts = event.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((part: any) => !part.thought)
        .map((part: any) => part.text ?? "")
        .join("");
      if (text) options.onDelta(text);
      const thought = parts
        .filter((part: any) => part.thought)
        .map((part: any) => part.text ?? "")
        .join("");
      if (thought) options.onReasoning?.(thought);
      const finishReason = event.candidates?.[0]?.finishReason;
      if (typeof finishReason === "string" && finishReason && finishReason !== "STOP") {
        options.onFinish?.(finishReason === "MAX_TOKENS" ? "length" : "stop");
      }
      if (event.usageMetadata) {
        if (typeof event.usageMetadata.promptTokenCount === "number") {
          inputTokens = event.usageMetadata.promptTokenCount;
        }
        if (typeof event.usageMetadata.candidatesTokenCount === "number") {
          outputTokens = event.usageMetadata.candidatesTokenCount;
        }
      }
    },
    options.signal,
  );
  if (inputTokens !== undefined || outputTokens !== undefined) {
    options.onUsage?.({ input: inputTokens, output: outputTokens });
  }
}

/* ------------------------------------------------------------------ *
 * Ollama native chat API
 * ------------------------------------------------------------------ */

async function streamOllama(options: StreamOptions): Promise<void> {
  const meta = getProvider("ollama");
  const base = resolveBase(options.config, meta);
  const history = alternatingTurns(options.messages);
  const messages = [
    ...(options.system ? [{ role: "system", content: options.system }] : []),
    ...history.map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.images?.length ? { images: message.images.map((image) => image.data) } : {}),
    })),
  ];

  const response = await httpFetch(`${base}/api/chat`, {
    method: "POST",
    signal: options.signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: options.model, messages, stream: true }),
  });

  if (!response.ok) throw await httpError(response);

  await readLines(
    response,
    (line) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      const chunk = event.message?.content;
      if (typeof chunk === "string" && chunk) options.onDelta(chunk);
      const thinking = event.message?.thinking;
      if (typeof thinking === "string" && thinking) options.onReasoning?.(thinking);
      if (event.error) throw new Error(event.error);
      if (event.done) {
        options.onUsage?.({ input: event.prompt_eval_count, output: event.eval_count });
        if (typeof event.done_reason === "string" && event.done_reason) {
          options.onFinish?.(event.done_reason === "length" ? "length" : "stop");
        }
      }
    },
    options.signal,
  );
}

async function httpError(response: Response): Promise<Error> {
  let detail = "";
  try {
    const text = await response.text();
    detail = text.slice(0, 400);
    // Providers answer with {error:{message}}; show the sentence, not the wrapper.
    const parsed = JSON.parse(text);
    detail =
      parsed?.error?.message ??
      parsed?.error?.data?.message ??
      parsed?.data?.message ??
      parsed?.message ??
      detail;
  } catch {
    /* keep the raw text */
  }
  const auth = response.status === 401 || response.status === 403;
  const hint = auth ? " Check the API key in Settings → Providers." : "";
  // Some providers send no status text. A code alone still needs a sentence,
  // so the common ones get their name instead of “401 .”.
  const label = (response.statusText || STATUS_TEXT[response.status] || "Request failed").trim();
  return new Error(`${response.status} ${label}.${hint} ${detail}`.replace(/\s+/g, " ").trim());
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not found",
  408: "Timed out",
  413: "Request too large",
  422: "Unreadable request",
  429: "Rate limited",
  500: "Provider error",
  502: "Bad gateway",
  503: "Provider unavailable",
  504: "Provider timed out",
};

function retryable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(429|500|502|503|504)\b/.test(message) ||
    /failed to fetch|network|timed?\s*out|connection reset|econnreset/i.test(message);
}

/**
 * A local chat template can echo the system prompt back as the assistant reply.
 * The user then sees their own instructions, not an answer.
 */
class SystemEchoError extends Error {
  constructor() {
    super(
      "Your local model repeated its instructions instead of answering. Try a larger local model or restart the server.",
    );
    this.name = "SystemEchoError";
  }
}

/** True when the stream talks to a model on this computer. */
function isLocalStream(options: StreamOptions): boolean {
  const meta = getProvider(options.provider);
  if (meta.local) return true;
  const base = resolveBase(options.config, meta).toLowerCase();
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/.test(base);
}

/**
 * Local chat templates such as Gemma's require the history to alternate user
 * and assistant. A failed turn leaves a user message with no answer, so the
 * next message makes two user turns in a row and every later request fails.
 * Merge neighbours with the same role and start on a user turn.
 */
function alternatingTurns(messages: ChatTurn[]): ChatTurn[] {
  const merged: ChatTurn[] = [];
  for (const message of messages) {
    const content = message.content ?? "";
    const images = message.images ?? [];
    if (!content.trim() && images.length === 0) continue;
    const last = merged[merged.length - 1];
    if (last && last.role === message.role) {
      last.content = [last.content, content].filter(Boolean).join("\n\n");
      if (images.length) last.images = [...(last.images ?? []), ...images];
      continue;
    }
    merged.push({ role: message.role, content, ...(images.length ? { images } : {}) });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  return merged;
}

/** True when the start of a reply copies the instructions instead of answering. */
function echoesSystemPrompt(text: string, system?: string): boolean {
  const low = text.trim().toLowerCase();
  if (!low) return false;
  if (low.startsWith("you are lantas, a fast") || low.startsWith("you are lantas,")) return true;
  const head = low.slice(0, 240);
  if (head.includes("always call `execute_batch`") || head.includes("always call execute_batch")) {
    return true;
  }
  const prompt = (system ?? "").trim().toLowerCase();
  if (prompt.length >= 40 && low.startsWith(prompt.slice(0, 48))) return true;
  return false;
}

/**
 * Retry only before the first token has been emitted. Replaying a stream after
 * text is visible would duplicate output and corrupt the transcript.
 * Local streams hold the first few characters back so an echoed system prompt
 * is caught before it reaches the chat, then retried once without the system
 * prompt.
 */
export async function streamChat(input: StreamOptions): Promise<void> {
  // Lantas Demo: never touch the network. Every preset prompt is answered by
  // src/lib/demo.ts before it gets here; anything else gets one plain line.
  if (DEMO) {
    input.onDelta("This is the Lantas demo. Try one of the preset prompts.");
    input.onFinish?.("stop");
    return;
  }
  const dropImages = (source: StreamOptions): StreamOptions => ({
    ...source,
    messages: source.messages.map((turn) => {
      if (!turn.images?.length) return turn;
      const copy = { ...turn };
      delete copy.images;
      return copy;
    }),
  });
  // A text-only model (for example NVIDIA Nemotron on NIM) rejects the whole
  // request when an image is attached: "Received multimodal data but
  // multimodal processing is not enabled". Drop the images before any
  // provider adapter sees them, whatever surface sent them.
  let options: StreamOptions = canSeeImages(input.provider, input.model)
    ? input
    : dropImages(input);
  let hadImages = input.messages.some((turn) => Boolean(turn.images?.length));
  let droppedForRetry = false;
  const meta = getProvider(options.provider);
  const guardEcho = isLocalStream(options);
  let plainLocal = false;
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const active: StreamOptions = plainLocal ? { ...options, system: undefined } : options;
    let started = false;
    // Strip provider control markers before they reach the transcript, while
    // keeping the raw text available to the tool parser. Inline think tags
    // are split out first so thinking never appears in the answer.
    const filter = new MarkerFilter();
    const think = new ThinkTagFilter();
    const echo = guardEcho && !plainLocal;
    let held = "";
    let released = !echo;
    const emit = (clean: string) => {
      if (!clean) return;
      if (released) {
        started = true;
        options.onDelta(clean);
        return;
      }
      held += clean;
      if (held.length < 80 && !echoesSystemPrompt(held, options.system)) return;
      if (echoesSystemPrompt(held, options.system)) throw new SystemEchoError();
      released = true;
      started = true;
      options.onDelta(held);
      held = "";
    };
    const forward = (chunk: string) => {
      const clean = filter.push(chunk);
      if (!clean) return;
      emit(clean);
    };
    const wrapped: StreamOptions = {
      ...active,
      onDelta: (chunk) => {
        const split = think.push(chunk);
        if (split.reasoning) options.onReasoning?.(split.reasoning);
        if (split.text) forward(split.text);
      },
      onReasoning: options.onReasoning,
    };

    try {
      if (meta.kind === "anthropic") await streamAnthropic(wrapped);
      else if (meta.kind === "google") await streamGoogle(wrapped);
      else if (meta.kind === "ollama") await streamOllama(wrapped);
      else if (meta.kind === "opencode") await streamOpenCodeLocal(wrapped);
      else if (options.provider === "opencode" && isOpenCodeFreeModel(options.model)) {
        const modelId = options.model.includes("/")
          ? options.model.slice(options.model.indexOf("/") + 1)
          : options.model;
        await streamOpenCodeLocal({
          ...wrapped,
          provider: "opencode_local",
          model: `opencode/${modelId}`,
        });
      } else await streamOpenAI(wrapped);
      const splitTail = think.end();
      if (splitTail.reasoning) options.onReasoning?.(splitTail.reasoning);
      if (splitTail.text) forward(splitTail.text);
      const rest = filter.end();
      if (rest) {
        if (released) {
          started = true;
          options.onDelta(rest);
        } else {
          held += rest;
        }
      }
      if (!released && held) {
        if (echoesSystemPrompt(held, options.system)) throw new SystemEchoError();
        started = true;
        options.onDelta(held);
      }
      return;
    } catch (error) {
      lastError = error;
      if (error instanceof SystemEchoError) {
        if (!plainLocal && !options.signal.aborted) {
          plainLocal = true;
          continue;
        }
        throw error;
      }
      // A cloud model marked as vision-capable can still refuse images. Retry
      // once with the images removed when the error names the problem.
      const detail = error instanceof Error ? error.message : String(error);
      if (
        !started &&
        !droppedForRetry &&
        hadImages &&
        /multimodal|vision|image/i.test(detail)
      ) {
        options = dropImages(options);
        droppedForRetry = true;
        hadImages = false;
        attempt -= 1;
        continue;
      }
      if (started || options.signal.aborted || attempt === 3 || !retryable(error)) {
        throw error;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/* ------------------------------------------------------------------ *
 * Model discovery and connection tests
 * ------------------------------------------------------------------ */

const FREE_GOOGLE = new Set([
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-4-hydrogen",
]);

/** Free today: OpenRouter's :free variants and Google's free-tier rows. */
export function isFreeModel(provider: ProviderId, model: string): boolean {
  if (model.includes(":free")) return true;
  if (provider === "opencode" || provider === "opencode_local") {
    return /-free$/.test(model) || model === "big-pickle";
  }
  if (provider === "google") return FREE_GOOGLE.has(model);
  return false;
}

/** The cheapest thing worth spending on a connection test. */
export function pickTestModel(provider: ProviderId, models: string[]): string {
  // OpenCode's live catalog includes free ids that only work inside its own
  // app. Testing one of those would fail every otherwise-valid paid key.
  if (provider === "opencode" || provider === "opencode_local") {
    return (
      models.find((model) => /(^|-)flash($|-)/i.test(model) && !isFreeModel(provider, model)) ??
      models.find((model) => /glm|kimi|deepseek|qwen|minimax|sonnet|gpt/i.test(model) && !isFreeModel(provider, model)) ??
      models.find((model) => !isFreeModel(provider, model)) ??
      models.find((model) => /(^|-)flash($|-)/i.test(model)) ??
      models[0]
    );
  }
  return (
    models.find((model) => isFreeModel(provider, model)) ??
    models.find((model) => !/pro|opus|sonnet/i.test(model)) ??
    models[0]
  );
}

export interface ProviderStatus {
  ok: boolean;
  detail: string;
  models?: string[];
}

export async function listModels(
  id: ProviderId,
  config: ProviderConfig,
): Promise<ProviderStatus> {
  const meta = getProvider(id);
  const base = resolveBase(config, meta);

  try {
    if (meta.kind === "opencode") {
      const status = await opencodeStatus();
      return {
        ok: status.found,
        detail: status.detail,
        models: status.models,
      };
    }

    if (id === "opencode") {
      // The Console catalog lives at /inference/v1/models; the chat base is
      // /inference/openai/v1, so appending /models to the chat base was a 404.
      // Free rows are listed too: they run from OpenCode itself, which is why
      // the local provider exists.
      const headers = apiKeyOf(config)
        ? { authorization: `Bearer ${apiKeyOf(config)}` }
        : undefined;
      const read = async (url: string): Promise<string[]> => {
        try {
          const response = await httpFetch(url, { method: "GET", headers });
          if (!response.ok) return [];
          const data = await response.json();
          return (data.data ?? [])
            .map((model: any) => String(model.id ?? model.name ?? ""))
            .filter(Boolean);
        } catch {
          return [];
        }
      };
      const [zen, go] = await Promise.all([
        read("https://opencode.ai/inference/v1/models"),
        read("https://opencode.ai/inference/go/v1/models"),
      ]);
      const models = Array.from(new Set([...zen, ...go])).sort((a, b) =>
        a.localeCompare(b),
      );
      return {
        ok: true,
        detail: models.length
          ? `${models.length} models · free rows run inside OpenCode, so use “OpenCode on this Mac” for those`
          : "The catalog answered with no models. Check your key at opencode.ai/console.",
        models,
      };
    }

    if (meta.kind === "ollama") {
      const response = await httpFetch(`${base}/api/tags`, { method: "GET" });
      if (!response.ok) return { ok: false, detail: await failure(response) };
      const data = await response.json();
      const models = (data.models ?? []).map((model: any) => model.name as string);
      return {
        ok: true,
        detail: models.length ? `${models.length} local models` : "Ollama is running, no models pulled yet",
        models,
      };
    }

    if (meta.kind === "anthropic") {
      return { ok: true, detail: "Curated model list", models: meta.models };
    }

    if (id === "google") {
      // AI Studio keys can list their own models, so the picker reflects what
      // this key can actually call instead of a hardcoded guess.
      const response = await httpFetch(`${base}/models?pageSize=200`, {
        method: "GET",
        headers: { "x-goog-api-key": apiKeyOf(config) },
      });
      if (!response.ok) return { ok: false, detail: await failure(response) };
      const data = await response.json();
      const models: string[] = (data.models ?? [])
        .filter((model: any) =>
          (model.supportedGenerationMethods ?? []).includes("generateContent"),
        )
        .map((model: any) => String(model.name ?? "").replace(/^models\//, ""))
        .filter(
          (name: string) =>
            name && !/(embedding|tts|live|image|transcribe|lyria|omni|veo)/i.test(name),
        )
        .sort();
      // Interactions-only models (Gemini 4) may not appear in models.list.
      const merged = Array.from(new Set([...meta.models, ...models]));
      return {
        ok: true,
        detail: `${merged.length} models`,
        models: merged,
      };
    }

    const response = await httpFetch(`${base}/models`, {
      method: "GET",
      headers: apiKeyOf(config) ? { authorization: `Bearer ${apiKeyOf(config)}` } : undefined,
    });
    if (!response.ok) return { ok: false, detail: await failure(response) };
    const data = await response.json();
    const models: string[] = (data.data ?? data.models ?? [])
      .map((model: any) => model.id ?? model.name)
      .filter(Boolean)
      .filter((name: string) =>
        id === "nvidia"
          ? !/(embed|embedqa|nvclip|gliner|safety|guard|nemoguard|detector|retriever|riva|arctic-embed|calibration)/i.test(
              name,
            )
          : true,
      )
      .sort((a: string, b: string) => {
        if (id === "openrouter") {
          const free = Number(b.includes(":free")) - Number(a.includes(":free"));
          if (free !== 0) return free;
        }
        if (id === "nvidia") {
          const rank = (name: string) =>
            /minimax/i.test(name) ? 0 : /kimi/i.test(name) ? 1 : /glm/i.test(name) ? 2 : 3;
          const diff = rank(a) - rank(b);
          if (diff !== 0) return diff;
        }
        return a.localeCompare(b);
      });
    return { ok: true, detail: `${models.length} models`, models };
  } catch (error) {
    return { ok: false, detail: describeError(error, meta) };
  }
}

async function failure(response: Response): Promise<string> {
  let text = "";
  try {
    const raw = await response.text();
    text = raw.slice(0, 200);
    // Providers answer with {error:{message}}; show the sentence, not the wrapper.
    try {
      const parsed = JSON.parse(raw);
      text = parsed?.error?.message ?? parsed?.message ?? text;
    } catch {
      /* not JSON — keep the text */
    }
  } catch {
    /* ignore */
  }
  const status = `${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
  return `${status}${text ? ` · ${text}` : ""}`;
}

function describeError(error: unknown, meta: ProviderMeta): string {
  if (error instanceof TypeError) {
    const detail = error.message && error.message !== "Failed to fetch" ? ` (${error.message})` : "";
    return meta.local
      ? `Could not reach ${meta.name} at ${meta.baseUrl}. Is it running?${detail}`
      : `Could not reach ${meta.name}. The request never left the app${detail}. Check that the Base URL is ${meta.baseUrl} and that this machine is online.`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Fast, read-only key checks, adapted from OpenSky (vendor/opensky,
 * `app/connections.js` `checkKey`). Each provider gets one small GET with a
 * 10 second deadline. No chat turn is sent, so a busy model can never turn a
 * valid key into a 503 "test failed" after a long wait.
 */
const KEY_CHECKS: Partial<
  Record<
    ProviderId,
    {
      path: (base: string, model: string) => string;
      headers: (key: string) => Record<string, string>;
    }
  >
> = {
  openai: {
    path: (base, model) => `${base}/models/${encodeURIComponent(model)}`,
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
  google: {
    path: (base, model) => `${base}/models/${encodeURIComponent(model)}`,
    headers: (key) => ({ "x-goog-api-key": key }),
  },
  anthropic: {
    path: (base, model) => `${base}/v1/models/${encodeURIComponent(model)}`,
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
  },
  openrouter: {
    path: (base) => `${base}/key`,
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
  deepseek: {
    path: (base) => `${base}/models`,
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
};

async function fastKeyCheck(
  id: ProviderId,
  config: ProviderConfig,
  model: string,
): Promise<ProviderStatus | null> {
  const check = KEY_CHECKS[id];
  const key = apiKeyOf(config);
  if (!check || !key) return null;
  const meta = getProvider(id);
  const base = resolveBase(config, meta);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await httpFetch(check.path(base, model), {
      method: "GET",
      headers: check.headers(key),
      signal: controller.signal,
      redirect: "error",
    });
    const status = response.status;
    // Models and key endpoints answer with small JSON bodies. Read one so the
    // connection is released at once.
    try {
      await response.text();
    } catch {
      /* no body is fine */
    }
    if (status >= 200 && status < 300) return { ok: true, detail: "Key works" };
    if (status === 401 || status === 403 || (id === "google" && status === 400)) {
      return {
        ok: false,
        detail: `${meta.name} did not accept this key. Copy the whole key and try again.`,
      };
    }
    if (status === 404) {
      return {
        ok: false,
        detail: `This key cannot use the model "${model}". Choose another model, or check the key.`,
      };
    }
    if (status === 402 || status === 429) {
      return {
        ok: false,
        detail: `${meta.name} accepted the key, but the account is out of credit or over its limit.`,
      };
    }
    if (status >= 500) {
      return {
        ok: false,
        detail: `${meta.name} is temporarily unavailable (${status}). This is not a key error. Try again soon.`,
      };
    }
    return {
      ok: false,
      detail: `${meta.name} returned ${status} while checking the key. Try again.`,
    };
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") {
      return {
        ok: false,
        detail: `${meta.name} took longer than 10 seconds to answer. Check your connection, then try again.`,
      };
    }
    return { ok: false, detail: describeError(error, meta) };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function testProvider(
  id: ProviderId,
  config: ProviderConfig,
): Promise<ProviderStatus> {
  const meta = getProvider(id);

  if (meta.needsKey && !apiKeyOf(config)) {
    return { ok: false, detail: "Add an API key first" };
  }

  const started = Date.now();
  let timer = 0;
  const result = await Promise.race([
    listModels(id, config),
    new Promise<ProviderStatus>((resolve) => {
      timer = window.setTimeout(
        () =>
          resolve({
            ok: false,
            detail: `${meta.name} took longer than 12 seconds to answer. Check your connection, then try again.`,
          }),
        12_000,
      );
    }),
  ]);
  window.clearTimeout(timer);
  if (!result.ok) return result;
  if (id === "opencode" || id === "opencode_local") return result;

  // One read-only key check on a cheap model. The old test sent a full chat
  // turn and waited up to 60 seconds; a 503 "high demand" from that turn made
  // a working key look broken.
  const available = result.models?.length ? result.models : meta.models;
  const model = pickTestModel(id, available);
  if (!model) return result;
  const checked = await fastKeyCheck(id, config, model);
  if (!checked) return result;
  if (!checked.ok) return checked;
  const seconds = Math.max(0.1, (Date.now() - started) / 1000).toFixed(1);
  return { ...result, detail: `${result.detail} · Key works (${seconds}s)` };
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 3.6));
}
