import type { Session } from "./types";

/**
 * Full chat search: titles, project folders and everything written inside a
 * chat. A query like "tax refund" finds a chat titled "IRS paperwork" when the
 * words appear in one of its messages. Used by the sidebar search and the
 * command palette.
 */

export interface ChatSearchHit {
  session: Session;
  score: number;
  /** Which part of the chat matched best. */
  where: "title" | "project" | "message" | "mixed";
  /** One line from the matching message, trimmed around the hit. */
  snippet?: string;
  snippetRole?: "user" | "assistant";
  matchedMessageId?: string;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "to",
  "in",
  "on",
  "for",
  "and",
  "or",
  "but",
  "me",
  "my",
  "we",
  "us",
  "i",
  "you",
  "your",
  "it",
  "its",
  "is",
  "was",
  "were",
  "are",
  "be",
  "been",
  "being",
  "about",
  "with",
  "that",
  "this",
  "these",
  "those",
  "from",
  "at",
  "by",
  "as",
  "did",
  "do",
  "does",
  "done",
  "have",
  "has",
  "had",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "how",
  "why",
  "find",
  "search",
  "show",
  "look",
  "looking",
  "get",
  "chat",
  "chats",
  "conversation",
  "conversations",
  "thread",
  "threads",
  "message",
  "messages",
  "said",
  "say",
  "saying",
  "talk",
  "talked",
  "discuss",
  "discussed",
  "mention",
  "mentioned",
  "anything",
  "something",
]);

function normalize(value: string): string {
  return (value || "")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenize(query: string): { all: string[]; meaningful: string[] } {
  const all = normalize(query).split(/\s+/).filter(Boolean);
  const meaningful = all.filter((token) => !STOP_WORDS.has(token));
  return { all, meaningful: meaningful.length ? meaningful : all };
}

/** Words of a message that a reader can see (no private reasoning). */
function visibleText(message: Session["messages"][number]): string {
  return message.parts
    .map((part) => {
      if (part.kind === "text") return part.text;
      if (part.kind === "showcase") {
        return [part.showcase?.title, part.showcase?.caption].filter(Boolean).join(" ");
      }
      return "";
    })
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function projectLabel(session: Session): string {
  const root = (session.project || session.cwd || "").trim();
  if (!root) return "";
  const parts = root.split("/").filter(Boolean);
  return parts[parts.length - 1] || root;
}

function hasToken(text: string, token: string): boolean {
  if (!text || !token) return false;
  if (text.includes(token)) return true;
  // Light plural / suffix tolerance: "emails" also finds "email".
  if (token.length >= 5 && token.endsWith("s") && text.includes(token.slice(0, -1))) return true;
  return false;
}

function wordStart(text: string, token: string): boolean {
  return ` ${text}`.includes(` ${token}`);
}

function makeSnippet(raw: string, phrase: string, tokens: string[], max = 130): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const lower = text.toLowerCase();
  let at = phrase.length >= 2 ? lower.indexOf(phrase) : -1;
  if (at < 0) {
    for (const token of tokens) {
      const index = lower.indexOf(token);
      if (index >= 0 && (at < 0 || index < at)) at = index;
    }
  }
  if (at < 0) at = 0;
  const lead = 44;
  let start = Math.max(0, at - lead);
  let end = Math.min(text.length, start + max);
  if (end - start < max) start = Math.max(0, end - max);
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > at + 8) end = space;
  }
  let out = text.slice(start, end).trim();
  if (start > 0) out = `…${out}`;
  if (end < text.length) out = `${out}…`;
  return out;
}

function scoreSession(
  session: Session,
  phrase: string,
  tokens: string[],
  requireAll: boolean,
): ChatSearchHit | null {
  const title = normalize(session.title);
  const project = normalize(`${session.project || ""} ${session.cwd || ""} ${projectLabel(session)}`);
  if (!title && !project && !session.messages?.length) return null;

  // Every visible message, already normalized, checked once.
  const messages = (session.messages || [])
    .map((message) => ({ message, raw: visibleText(message), text: normalize(visibleText(message)) }))
    .filter((entry) => entry.text.length > 0);

  const tokenHits = tokens.map((token) => {
    const inTitle = hasToken(title, token);
    const inProject = hasToken(project, token);
    const perMessage = messages.map((entry) => hasToken(entry.text, token));
    return { token, inTitle, inProject, perMessage, anywhere: inTitle || inProject || perMessage.some(Boolean) };
  });
  const matchedCount = tokenHits.filter((hit) => hit.anywhere).length;
  if (matchedCount === 0) return null;
  if (requireAll && matchedCount < tokenHits.length) return null;

  let score = 0;
  let titleScore = 0;
  let projectScore = 0;
  let messageScore = 0;

  if (phrase.length >= 2) {
    if (hasToken(title, phrase)) titleScore += 220;
    if (hasToken(project, phrase)) projectScore += 70;
  }
  let allInTitle = true;
  let allInProject = true;
  for (const hit of tokenHits) {
    if (hit.inTitle) {
      titleScore += 62 + (wordStart(title, hit.token) ? 14 : 0);
    } else allInTitle = false;
    if (hit.inProject) {
      projectScore += 18 + (wordStart(project, hit.token) ? 6 : 0);
    } else allInProject = false;
  }
  if (allInTitle && tokenHits.length > 1) titleScore += 70;
  if (allInProject && tokenHits.length > 1) projectScore += 20;

  let best: { index: number; raw: string; role: "user" | "assistant"; id: string; weight: number } | null =
    null;
  let matchedMessages = 0;
  messages.forEach((entry, index) => {
    let count = 0;
    let weight = 0;
    for (const hit of tokenHits) {
      if (hit.perMessage[index]) {
        count += 1;
        weight += 26 + (wordStart(entry.text, hit.token) ? 6 : 0);
      }
    }
    if (count === 0) return;
    matchedMessages += 1;
    if (phrase.length >= 2 && entry.text.includes(phrase)) weight += 90;
    if (count === tokenHits.length) weight += 28;
    if (entry.message.role === "user") weight += 4;
    if (!best || weight > best.weight) {
      best = {
        index,
        raw: entry.raw,
        role: entry.message.role,
        id: entry.message.id,
        weight,
      };
    }
  });
  if (best) {
    const chosen = best as { index: number; raw: string; role: "user" | "assistant"; id: string; weight: number };
    messageScore = chosen.weight + Math.min(24, Math.max(0, matchedMessages - 1) * 4);
  }

  if (requireAll) {
    score = titleScore + projectScore + messageScore;
  } else {
    // Partial matches rank below full matches and by how much of the query hit.
    score = (titleScore * 0.6 + projectScore * 0.6 + messageScore * 0.6) * (matchedCount / tokenHits.length);
  }
  if (score <= 0) return null;
  // Fresher chats win ties.
  score += Math.min(4, Math.max(0, session.updated || 0) / 1e15);

  let where: ChatSearchHit["where"] = "message";
  const titleHit = titleScore > 0;
  const projectHit = projectScore > 0;
  const messageHit = messageScore > 0;
  if (titleHit && (projectHit || messageHit)) where = "mixed";
  else if (titleHit) where = "title";
  else if (projectHit && !messageHit) where = "project";

  const hit: ChatSearchHit = { session, score, where };
  if (best) {
    const chosen = best as { index: number; raw: string; role: "user" | "assistant"; id: string; weight: number };
    hit.snippet = makeSnippet(chosen.raw, phrase, tokenHits.map((item) => item.token));
    hit.snippetRole = chosen.role;
    hit.matchedMessageId = chosen.id;
  }
  return hit;
}

/**
 * Rank chats for a query. All meaningful words must match somewhere (title,
 * project or any message); when nothing matches that way, partial matches are
 * returned instead so a loose query still finds something.
 */
export function searchSessions(sessions: Session[], query: string, limit = 50): ChatSearchHit[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];
  const { all, meaningful } = tokenize(query);
  if (all.length === 0) return [];
  const phrase = meaningful.join(" ");
  const fullPhrase = all.join(" ");
  let tokens = meaningful;
  let usePhrase = phrase;
  // A one-letter token like "a" matches everything; use the other words.
  tokens = tokens.filter((token) => token.length > 1 || tokens.length === 1);
  if (tokens.length === 0) return [];
  if (usePhrase.split(" ").length !== tokens.length) usePhrase = tokens.join(" ");

  const strict: ChatSearchHit[] = [];
  for (const session of sessions) {
    const hit = scoreSession(session, usePhrase, tokens, true);
    if (hit) strict.push(hit);
  }
  strict.sort((a, b) => b.score - a.score || b.session.updated - a.session.updated);
  if (strict.length > 0) return strict.slice(0, limit);

  if (tokens.length > 1) {
    const loose: ChatSearchHit[] = [];
    for (const session of sessions) {
      const hit = scoreSession(session, usePhrase, tokens, false) ?? scoreSession(session, fullPhrase, tokens, false);
      if (hit) loose.push(hit);
    }
    loose.sort((a, b) => b.score - a.score || b.session.updated - a.session.updated);
    return loose.slice(0, limit);
  }
  return [];
}

/** Map of session id -> hit for the sidebar, keeping the ranked order. */
export function searchSessionsById(sessions: Session[], query: string): ChatSearchHit[] {
  return searchSessions(sessions, query, 200);
}
