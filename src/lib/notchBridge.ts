import type { ToolCall } from "./tools";
import type { UserAsk } from "./userAsk";

/**
 * A tiny message bus between the main window and the notch window.
 *
 * Coucou runs a local hook server so a permission card can be answered in the
 * notch while the loop that waits for it lives in the other process. Lantas has
 * two webviews of the same origin, so the request, the decision and the
 * question travel through localStorage plus a BroadcastChannel: no server, no
 * port, and the answer reaches the promise that is already waiting.
 */

export const NOTCH_BRIDGE = "lantas.notch.bridge";

const APPROVAL_KEY = "lantas.notch.approval.v1";
const DECISION_KEY = "lantas.notch.decision.v1";
const QUESTION_KEY = "lantas.notch.question.v1";
const ANSWER_KEY = "lantas.notch.question.answer.v1";
/** How long a request stays valid: a stale one must never open the notch. */
const MAX_AGE = 10 * 60_000;

export interface NotchApproval {
  id: string;
  call: ToolCall;
  resource: string;
  label: string;
  at: number;
}

export interface NotchDecision {
  id: string;
  allowed: boolean;
  remember: boolean;
  at: number;
}

export interface NotchQuestion {
  id: string;
  ask: UserAsk;
  at: number;
}

export interface NotchAnswer {
  id: string;
  answer: string;
  skip: boolean;
  at: number;
}

export interface AppControlRequest {
  id: string;
  action: string;
  params: Record<string, unknown>;
  at: number;
}

export interface AppControlResult {
  id: string;
  ok: boolean;
  summary: string;
  content: string;
}

type BridgeEvent =
  | { type: "approval"; request: NotchApproval | null }
  | { type: "decision"; decision: NotchDecision }
  | { type: "question"; request: NotchQuestion | null }
  | { type: "answer"; answer: NotchAnswer }
  | { type: "appControl"; request: AppControlRequest }
  | { type: "appControlResult"; result: AppControlResult };

function channel(): BroadcastChannel | null {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return null;
  try {
    return new BroadcastChannel(NOTCH_BRIDGE);
  } catch {
    return null;
  }
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* a full store must not stop a permission card */
  }
}

function emit(event: BridgeEvent, keep?: (event: BridgeEvent) => boolean): void {
  const bus = channel();
  if (!bus) return;
  bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    if (keep?.(message.data)) bus.close();
  };
  bus.postMessage(event);
  // A channel that closes at once can drop its own queued message.
  window.setTimeout(() => bus.close(), 120);
}

/** Main window → notch: this call waits for an answer. */
export function publishNotchApproval(request: NotchApproval): void {
  write(APPROVAL_KEY, request);
  emit({ type: "approval", request });
}

/** Main window → notch: answered (in either window), take the card down. */
export function clearNotchApproval(id?: string): void {
  const current = read<NotchApproval>(APPROVAL_KEY);
  if (id && current && current.id !== id) return;
  write(APPROVAL_KEY, null);
  emit({ type: "approval", request: null });
}

export function readNotchApproval(): NotchApproval | null {
  const request = read<NotchApproval>(APPROVAL_KEY);
  if (!request || Date.now() - request.at > MAX_AGE) return null;
  return request;
}

/** Either window → the other: the answer to the request with this id. */
export function publishNotchDecision(decision: NotchDecision): void {
  write(DECISION_KEY, decision);
  emit({ type: "decision", decision });
}

export function subscribeNotchApprovals(listener: (request: NotchApproval | null) => void): () => void {
  let seen = "";
  const report = (request: NotchApproval | null) => {
    const key = request ? request.id : "";
    if (key === seen) return;
    seen = key;
    listener(request);
  };
  report(readNotchApproval());

  const bus = channel();
  if (bus) bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    if (message.data?.type === "approval") report(message.data.request);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === APPROVAL_KEY) report(readNotchApproval());
  };
  window.addEventListener("storage", onStorage);
  const poll = window.setInterval(() => {
    if (!document.hidden) report(readNotchApproval());
  }, 900);
  return () => {
    bus?.close();
    window.removeEventListener("storage", onStorage);
    window.clearInterval(poll);
  };
}

export function subscribeNotchDecisions(listener: (decision: NotchDecision) => void): () => void {
  let last = 0;
  const report = (decision: NotchDecision | null) => {
    if (!decision || decision.at <= last) return;
    last = decision.at;
    listener(decision);
  };
  report(read<NotchDecision>(DECISION_KEY));

  const bus = channel();
  if (bus) bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    if (message.data?.type === "decision") report(message.data.decision);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === DECISION_KEY) report(read<NotchDecision>(DECISION_KEY));
  };
  window.addEventListener("storage", onStorage);
  const poll = window.setInterval(() => {
    if (!document.hidden) report(read<NotchDecision>(DECISION_KEY));
  }, 900);
  return () => {
    bus?.close();
    window.removeEventListener("storage", onStorage);
    window.clearInterval(poll);
  };
}

/** Main window → notch: the assistant is waiting on a typed answer. */
export function publishNotchQuestion(request: NotchQuestion): void {
  write(QUESTION_KEY, request);
  emit({ type: "question", request });
}

export function clearNotchQuestion(id?: string): void {
  const current = read<NotchQuestion>(QUESTION_KEY);
  if (id && current && current.id !== id) return;
  write(QUESTION_KEY, null);
  emit({ type: "question", request: null });
}

export function readNotchQuestion(): NotchQuestion | null {
  const request = read<NotchQuestion>(QUESTION_KEY);
  if (!request || Date.now() - request.at > MAX_AGE) return null;
  return request;
}

export function publishNotchAnswer(answer: NotchAnswer): void {
  write(ANSWER_KEY, answer);
  emit({ type: "answer", answer });
}

export function subscribeNotchQuestions(listener: (request: NotchQuestion | null) => void): () => void {
  let seen = "";
  const report = (request: NotchQuestion | null) => {
    const key = request ? request.id : "";
    if (key === seen) return;
    seen = key;
    listener(request);
  };
  report(readNotchQuestion());

  const bus = channel();
  if (bus) bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    if (message.data?.type === "question") report(message.data.request);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === QUESTION_KEY) report(readNotchQuestion());
  };
  window.addEventListener("storage", onStorage);
  const poll = window.setInterval(() => {
    if (!document.hidden) report(readNotchQuestion());
  }, 900);
  return () => {
    bus?.close();
    window.removeEventListener("storage", onStorage);
    window.clearInterval(poll);
  };
}

export function subscribeNotchAnswers(listener: (answer: NotchAnswer) => void): () => void {
  let last = 0;
  const report = (answer: NotchAnswer | null) => {
    if (!answer || answer.at <= last) return;
    last = answer.at;
    listener(answer);
  };
  report(read<NotchAnswer>(ANSWER_KEY));

  const bus = channel();
  if (bus) bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    if (message.data?.type === "answer") report(message.data.answer);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === ANSWER_KEY) report(read<NotchAnswer>(ANSWER_KEY));
  };
  window.addEventListener("storage", onStorage);
  const poll = window.setInterval(() => {
    if (!document.hidden) report(read<NotchAnswer>(ANSWER_KEY));
  }, 900);
  return () => {
    bus?.close();
    window.removeEventListener("storage", onStorage);
    window.clearInterval(poll);
  };
}

/**
 * Side chat window → main window: runs an app action (install a skill, connect
 * an MCP server, manage chats or settings) on the store the main window owns.
 * Resolves null when the main window does not answer.
 */
export function requestAppControl(
  action: string,
  params: Record<string, unknown>,
  timeoutMs = 25_000,
): Promise<AppControlResult | null> {
  return new Promise((resolve) => {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let bus: BroadcastChannel | null = null;
    let timer = 0;
    try {
      bus = channel();
    } catch {
      bus = null;
    }
    if (!bus) {
      resolve(null);
      return;
    }
    const close = (result: AppControlResult | null) => {
      window.clearTimeout(timer);
      bus?.close();
      resolve(result);
    };
    timer = window.setTimeout(() => close(null), timeoutMs);
    bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
      const data = message.data;
      if (data?.type !== "appControlResult" || data.result?.id !== id) return;
      close(data.result);
    };
    const request: AppControlRequest = { id, action, params, at: Date.now() };
    const event: BridgeEvent = { type: "appControl", request };
    bus.postMessage(event);
  });
}

/** Main window: answers app actions asked for by the side chat window. */
export function serveAppControl(
  handler: (
    action: string,
    params: Record<string, unknown>,
  ) => Promise<{ ok: boolean; summary: string; content: string }>,
): () => void {
  const bus = channel();
  if (!bus) return () => undefined;
  bus.onmessage = (message: MessageEvent<BridgeEvent>) => {
    const data = message.data;
    if (data?.type !== "appControl" || !data.request?.id) return;
    const { id, action, params } = data.request;
    void Promise.resolve()
      .then(() => handler(action, params ?? {}))
      .catch((error: unknown) => ({
        ok: false,
        summary: "App action failed",
        content: error instanceof Error ? error.message : String(error),
      }))
      .then((outcome) => {
        const reply = channel();
        if (!reply) return;
        const event: BridgeEvent = {
          type: "appControlResult",
          result: { id, ok: outcome.ok, summary: outcome.summary, content: outcome.content },
        };
        reply.postMessage(event);
        window.setTimeout(() => reply.close(), 120);
      });
  };
  return () => bus.close();
}
