import { DEMO } from "./demoFlag";
import { isConfigured, streamChat } from "./providers";
import { resolveTaskModel } from "./taskModels";
import type { ProviderId, Session, Settings } from "./types";
import { titleFrom } from "./util";

/**
 * Short, AI-written chat titles.
 *
 * A new thread starts with a local placeholder (the first few words of the
 * message). After the first answer the app asks whichever model works right
 * now — the thread's own model when it is connected, otherwise the Chat task
 * model — for a 2–5 word title. Anything malformed or slow returns null so the
 * caller keeps the placeholder instead of showing junk.
 */

export const MAX_TITLE_LENGTH = 48;

const TITLE_SYSTEM_PROMPT = [
  "You write short titles for chat threads in an app called Lantas.",
  "Read the conversation excerpt and reply with one title of 2 to 5 words.",
  "Name the actual topic or task, not the fact that the user asked something.",
  "Use sentence case unless a product, place or file name needs its usual capitals.",
  "Never use quotes, markdown, emoji, a trailing period, or a label like Title.",
  "Reply with the title only.",
].join(" ");

/** Turns a raw model reply into a clean title, or null when it is not usable. */
export function cleanChatTitle(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const firstLine = raw
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  let text = firstLine;
  text = text.replace(/^(?:chat\s+|thread\s+|conversation\s+)?title\s*[:\-–—]\s*/i, "");
  text = text.replace(/^#{1,6}\s*/, "");
  text = text.replace(/^[>*\-•\s]+/, "");
  text = text.replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "");
  text = text.replace(/[*_`~]/g, "");
  text = text.replace(/\s+/g, " ").trim();
  text = text.replace(/[.!?,;:]+$/g, "").trim();
  if (!text) return null;

  const unusable =
    /^(new (session|chat)|untitled( (session|chat))?|conversation|chat( title)?|title|none|null|n\/a|empty)$/i;
  if (unusable.test(text)) return null;

  // A one-word generic label like "Greeting" tells the user nothing.
  if (!text.includes(" ") && /^(greeting|question|request|help|hello|hi|hey|test|general)$/i.test(text)) {
    return null;
  }

  // "The user is asking about…" is an explanation, not a title.
  if (/^(the )?(user|assistant)\b/i.test(text) && text.split(/\s+/).length > 8) return null;

  if (text.length > MAX_TITLE_LENGTH) {
    const cut = text.slice(0, MAX_TITLE_LENGTH);
    const space = cut.lastIndexOf(" ");
    text = (space >= 22 ? cut.slice(0, space) : cut).replace(/[.,;:\-–—]+$/g, "").trim();
  }
  return text || null;
}

/** The first user message text in a thread, used as the placeholder seed. */
export function firstUserText(session: Pick<Session, "messages">): string {
  const first = (session.messages || []).find((message) => message.role === "user");
  if (!first) return "";
  return first.parts
    .filter((part): part is Extract<typeof part, { kind: "text" }> => part.kind === "text")
    .map((part) => part.text)
    .join(" ")
    .trim();
}

/**
 * True while the title is still the automatic placeholder: empty, "New
 * session", or exactly what `titleFrom(firstMessage)` produces. Once the user
 * or the model gives a real title this returns false and the title is kept.
 */
export function shouldAutoTitle(
  session: Pick<Session, "title" | "messages">,
  firstUserTextOverride?: string,
): boolean {
  const title = (session.title || "").trim();
  if (!title || /^(new (session|chat)|untitled( chat| session)?)$/i.test(title)) return true;
  const seed = (firstUserTextOverride ?? firstUserText(session)).trim();
  if (!seed) return false;
  return title === titleFrom(seed);
}

export interface GenerateChatTitleInput {
  userText: string;
  assistantText?: string;
  settings: Settings;
  signal?: AbortSignal;
  /** The thread's own provider/model, preferred when it is connected. */
  session?: Pick<Session, "provider" | "model">;
  /** Upper bound for the whole request; defaults to 12 seconds. */
  timeoutMs?: number;
}

function pickModel(
  settings: Settings,
  session?: Pick<Session, "provider" | "model">,
): { provider: ProviderId; model: string } | null {
  const sessionProvider = session?.provider;
  const sessionModel = (session?.model || "").trim();
  if (
    sessionProvider &&
    sessionModel &&
    settings.providers?.[sessionProvider] &&
    isConfigured(sessionProvider, settings.providers[sessionProvider])
  ) {
    return { provider: sessionProvider, model: sessionModel };
  }
  const fallback = resolveTaskModel(settings, "chat");
  const model = (fallback.model || "").trim();
  if (!model) return null;
  const config = settings.providers?.[fallback.provider];
  if (!config || !isConfigured(fallback.provider, config)) return null;
  return { provider: fallback.provider, model };
}

/** Asks the active model for a short title. Returns null on any failure. */
export async function generateChatTitle(input: GenerateChatTitleInput): Promise<string | null> {
  const userText = (input.userText || "").trim();
  if (!userText || !input.settings) return null;
  // The demo has no model: keep the short title made from the first words.
  if (DEMO) return null;
  const picked = pickModel(input.settings, input.session);
  if (!picked) return null;
  const config = input.settings.providers?.[picked.provider];
  if (!config) return null;
  if (input.signal?.aborted) return null;

  const excerpt = [
    `User: ${userText.slice(0, 700)}`,
    input.assistantText?.trim() ? `Assistant: ${input.assistantText.trim().slice(0, 900)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const controller = new AbortController();
  const timeoutMs = Math.max(3000, Math.min(input.timeoutMs ?? 12_000, 30_000));
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    let out = "";
    await streamChat({
      provider: picked.provider,
      config,
      model: picked.model,
      system: TITLE_SYSTEM_PROMPT,
      messages: [{ role: "user", content: excerpt }],
      signal: controller.signal,
      onDelta: (chunk) => {
        out += chunk;
        // The reply should be one short line; stop as soon as we have enough.
        if (out.length > 240 && /[\n.!?]/.test(out)) controller.abort();
      },
    });
    return cleanChatTitle(out);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
  }
}
