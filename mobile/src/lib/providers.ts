import { fetch as expoFetch } from "expo/fetch";
import { PROVIDERS, providerMeta } from "./providersData";
import { MarkerFilter, ThinkTagFilter } from "./text";
import type {
  ChatImage,
  ChatTurn,
  ProviderConfig,
  ProviderId,
  ProviderMeta,
  StreamOptions,
} from "./types";

/**
 * Provider layer for the phone. The same provider list, request shapes and
 * streaming parser as the desktop app (src/lib/providers.ts), using Expo's
 * streaming fetch so replies arrive token by token.
 */

export async function httpFetch(input: string, init: RequestInit): Promise<Response> {
  return (await expoFetch(input, init as never)) as unknown as Response;
}

export function getProvider(id: ProviderId): ProviderMeta {
  return PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0];
}

export function resolveBase(config: ProviderConfig, meta: ProviderMeta): string {
  const configured = (config.baseUrl || "").trim();
  const base = /^https?:\/\//i.test(configured) ? configured : meta.baseUrl.trim();
  return base.replace(/\/+$/, "");
}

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
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.6-flash": "Gemini 3.6 Flash",
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite",
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "anthropic/claude-opus-4.5": "Claude Opus 4.5",
  "openai/gpt-5.1": "GPT-5.1",
  "google/gemini-3-pro": "Gemini 3 Pro",
  "qwen/qwen3-coder": "Qwen3 Coder",
  "llama-3.3-70b-versatile": "Llama 3.3 70B",
  "qwen-3-32b": "Qwen3 32B",
  "moonshotai/kimi-k2-instruct": "Kimi K2",
};

export function prettyModel(model: string): string {
  return PRETTY[model] ?? model.replace(/^[a-z0-9-]+\//i, "");
}

const VISION_MODEL =
  /(gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|(^|[-/])o[34](-|$)|claude-(3|4)|gemini|gemma-?3|llama-?3\.2.*vision|llama-?4|qwen.*(vl|vision)|pixtral|llava|moondream|internvl|minicpm-v|grok.*vision|mistral-small-3)/i;

export function canSeeImages(_provider: ProviderId, model: string): boolean {
  const name = (model || "").toLowerCase();
  if (!name) return false;
  if (/(coder|deepseek-(r1|v3)|math|reason|text-only)/.test(name)) return false;
  return VISION_MODEL.test(name);
}

export function isConfigured(id: ProviderId, config: ProviderConfig | undefined): boolean {
  if (!config) return false;
  const meta = getProvider(id);
  if (!config.enabled) return false;
  if (meta.needsKey && !apiKeyOf(config)) return false;
  return Boolean(resolveBase(config, meta));
}

export function configuredProviders(providers: Record<ProviderId, ProviderConfig>): ProviderMeta[] {
  return PROVIDERS.filter((meta) => isConfigured(meta.id, providers[meta.id]));
}

/** First usable provider, used when the saved default has no key yet. */
export function firstConfigured(providers: Record<ProviderId, ProviderConfig>): { provider: ProviderId; model: string } | null {
  for (const meta of PROVIDERS) {
    const config = providers[meta.id];
    if (!isConfigured(meta.id, config)) continue;
    const models = config.models.length ? config.models : meta.models;
    if (models.length) return { provider: meta.id, model: models[0] };
    if (meta.id === "custom") return { provider: meta.id, model: config.models[0] ?? "" };
  }
  return null;
}

export function estimateTokens(text: string): number {
  return Math.ceil((text || "").length / 4);
}

function abortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

async function httpError(response: Response): Promise<Error> {
  let detail = "";
  try {
    const text = await response.text();
    try {
      const data = JSON.parse(text);
      detail = data?.error?.message ?? data?.message ?? data?.error ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* no body */
  }
  if (typeof detail !== "string") detail = JSON.stringify(detail);
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 400);
  return new Error(`${response.status} ${response.statusText || "Error"}${detail ? `: ${detail}` : ""}`);
}

async function readLines(
  response: Response,
  onLine: (line: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const reader = (response.body as ReadableStream<Uint8Array> | null)?.getReader();
  if (!reader) throw new Error("This provider returned an empty response body.");
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw abortError();
      }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) onLine(line.replace(/\r$/, ""));
      if (signal.aborted) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw abortError();
      }
    }
    if (buffer.trim()) onLine(buffer.trim());
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

function ssePayload(line: string): string | null {
  if (!line.startsWith("data:")) return null;
  return line.slice(5).trim();
}

/** Merges consecutive turns with the same role; some providers require alternating roles. */
function normalizeTurns(messages: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const turn of messages) {
    const content = turn.content ?? "";
    if (!content.trim() && !turn.images?.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === turn.role) {
      last.content = [last.content, content].filter(Boolean).join("\n\n");
      if (turn.images?.length) last.images = [...(last.images ?? []), ...turn.images];
    } else {
      out.push({ ...turn, content });
    }
  }
  if (out.length && out[0].role !== "user") out.unshift({ role: "user", content: "Continue." });
  return out;
}

function imageDataUrl(image: ChatImage): string {
  return `data:${image.mime};base64,${image.data}`;
}

/* --------------------------------------------------------- Anthropic */

async function streamAnthropic(options: StreamOptions): Promise<void> {
  const meta = getProvider("anthropic");
  const base = resolveBase(options.config, meta);
  const messages = normalizeTurns(options.messages).map((turn) => ({
    role: turn.role,
    content: [
      ...(turn.images?.length
        ? turn.images.map((image) => ({
            type: "image",
            source: { type: "base64", media_type: image.mime, data: image.data },
          }))
        : []),
      { type: "text", text: turn.content || " " },
    ],
  }));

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
      max_tokens: 8192,
      ...(options.system ? { system: options.system } : {}),
      messages,
      stream: true,
    }),
  });

  if (!response.ok) throw await httpError(response);

  let inputTokens: number | undefined;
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
      if (event.type === "message_start") {
        const usage = event.message?.usage;
        if (typeof usage?.input_tokens === "number") inputTokens = usage.input_tokens;
      } else if (event.type === "content_block_delta") {
        const delta = event.delta;
        if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text) {
          options.onDelta(delta.text);
        } else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string" && delta.thinking) {
          options.onReasoning?.(delta.thinking);
        }
      } else if (event.type === "message_delta") {
        const reason = event.delta?.stop_reason;
        if (typeof reason === "string" && reason) {
          options.onFinish?.(reason === "max_tokens" ? "length" : "stop");
        }
        if (event.usage && typeof event.usage.output_tokens === "number") {
          options.onUsage?.({ input: inputTokens, output: event.usage.output_tokens });
        }
      } else if (event.type === "error") {
        throw new Error(event.error?.message ?? "Anthropic returned an error.");
      }
    },
    options.signal,
  );
}

/* ---------------------------------------------------------- Google */

async function streamGoogle(options: StreamOptions): Promise<void> {
  const meta = getProvider("google");
  const base = resolveBase(options.config, meta);
  const contents = normalizeTurns(options.messages).map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [
      ...(turn.content ? [{ text: turn.content }] : []),
      ...(turn.images ?? []).map((image) => ({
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
  if (!response.ok) throw await httpError(response);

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
      if (event.error) throw new Error(event.error.message ?? "Google returned an error.");
    },
    options.signal,
  );
  if (inputTokens !== undefined || outputTokens !== undefined) {
    options.onUsage?.({ input: inputTokens, output: outputTokens });
  }
}

/* -------------------------------------------- OpenAI-compatible */

async function streamOpenAI(options: StreamOptions): Promise<void> {
  const meta = getProvider(options.provider);
  const base = resolveBase(options.config, meta);
  const messages = [
    ...(options.system ? [{ role: "system", content: options.system }] : []),
    ...normalizeTurns(options.messages).map((message) =>
      message.images?.length
        ? {
            role: message.role,
            content: [
              ...(message.content ? [{ type: "text", text: message.content }] : []),
              ...message.images.map((image) => ({
                type: "image_url",
                image_url: { url: imageDataUrl(image) },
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
        ? {
            "http-referer": "https://github.com/AnwarKalonov/Lantas",
            "x-title": "Lantas Mobile",
          }
        : {}),
    },
    body: JSON.stringify({
      model: options.model,
      messages,
      stream: true,
      ...(options.provider === "nvidia" ? {} : { stream_options: { include_usage: true } }),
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
      if (event.error) {
        throw new Error(event.error.message ?? "Provider returned an error.");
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
      if (typeof reasoning === "string" && reasoning) options.onReasoning?.(reasoning);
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
    },
    options.signal,
  );
}

/** Streams one model reply. Same contract as the desktop streamChat. */
export async function streamChat(input: StreamOptions): Promise<void> {
  const meta = getProvider(input.provider);
  const filter = new MarkerFilter();
  const think = new ThinkTagFilter();
  const emit = (chunk: string) => {
    const clean = filter.push(chunk);
    if (clean) input.onDelta(clean);
  };
  const wrapped: StreamOptions = {
    ...input,
    onDelta: (chunk) => {
      const split = think.push(chunk);
      if (split.reasoning) input.onReasoning?.(split.reasoning);
      if (split.text) emit(split.text);
    },
    onReasoning: input.onReasoning,
  };

  if (meta.kind === "anthropic") await streamAnthropic(wrapped);
  else if (meta.kind === "google") await streamGoogle(wrapped);
  else await streamOpenAI(wrapped);

  const tailThink = think.end();
  if (tailThink.reasoning) input.onReasoning?.(tailThink.reasoning);
  if (tailThink.text) emit(tailThink.text);
  const tail = filter.end();
  if (tail) input.onDelta(tail);
}

/* ---------------------------------------------------- model catalog */

export async function listModels(id: ProviderId, config: ProviderConfig): Promise<string[]> {
  const meta = getProvider(id);
  const base = resolveBase(config, meta);
  if (!base) throw new Error("Add a Base URL for this provider first.");
  let url = `${base}/models`;
  const headers: Record<string, string> = {};
  if (meta.kind === "anthropic") {
    url = `${base}/v1/models?limit=100`;
    headers["x-api-key"] = apiKeyOf(config);
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (meta.kind === "google") {
    url = `${base}/models?pageSize=200`;
    headers["x-goog-api-key"] = apiKeyOf(config);
  } else if (apiKeyOf(config)) {
    headers.authorization = `Bearer ${apiKeyOf(config)}`;
  }
  const response = await httpFetch(url, { method: "GET", headers });
  if (!response.ok) throw await httpError(response);
  const data: any = await response.json();
  let ids: string[] = [];
  if (Array.isArray(data?.data)) ids = data.data.map((row: any) => String(row?.id ?? "")).filter(Boolean);
  else if (Array.isArray(data?.models))
    ids = data.models
      .filter((row: any) => !row?.supportedGenerationMethods || row.supportedGenerationMethods.includes("generateContent"))
      .map((row: any) => String(row?.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
  else if (Array.isArray(data)) ids = data.map((row: any) => String(row?.id ?? row?.name ?? "")).filter(Boolean);
  return [...new Set(ids)].sort();
}

export async function testProvider(
  id: ProviderId,
  config: ProviderConfig,
): Promise<{ ok: boolean; detail: string; models: string[] }> {
  try {
    const models = await listModels(id, config);
    return {
      ok: true,
      detail: models.length ? `Connected. ${models.length} models found.` : "Connected.",
      models,
    };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error), models: [] };
  }
}

export { PROVIDERS, providerMeta };
