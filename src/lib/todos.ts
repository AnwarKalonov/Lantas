import type { Todo } from "./types";

const TODO_REQUEST =
  /\b(to[\s-]?do(?:\s+list)?|todo(?:\s+list)?|checklist|task\s+list|shopping\s+list|packing\s+list|to[\s-]?dos)\b/i;

/** True when the user asked for a to-do list, checklist or task list. */
export function asksForTodoList(prompt: string): boolean {
  return TODO_REQUEST.test(prompt);
}

const LIST_LINE = /^\s*(?:[-*•+]|\d+[.)])\s+(.+?)\s*$/;

/**
 * The bullet or numbered items of a reply, cleaned of Markdown marks. Used
 * when the user asked for a checklist and the model answered in prose
 * without calling the todo tool, so the shared list still gets the items.
 */
export function todosFromReply(reply: string): Todo[] {
  const items: Todo[] = [];
  const seen = new Set<string>();
  for (const raw of reply.split(/\r?\n/)) {
    const match = LIST_LINE.exec(raw);
    if (!match) continue;
    const text = match[1]
      .replace(/^\[( |x|X)\]\s*/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    // A line that is only punctuation or a bare number is not a task.
    if (!text || text.length > 240 || !/[a-zA-Z0-9]/.test(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `todo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}_${items.length}`,
      text,
      done: false,
      by: "ai",
    });
  }
  return items.slice(0, 60);
}
