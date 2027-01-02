/**
 * Same text filters as the desktop app (src/lib/text.ts): provider control
 * markers and inline think tags are kept out of the visible answer.
 */

const PROVIDER_MARKER = /\s*\]?\s*<\]\s*[a-z0-9_.:-]{1,40}\s*\[>\s*\[?/gi;
const CHAT_TOKEN = /<\s*\|[\w|.:-]{1,40}\|>/g;
const ORPHAN_BRACKETS = /\]\s*\[/g;

export function stripModelMarkers(text: string): string {
  if (!text) return "";
  return text.replace(PROVIDER_MARKER, "").replace(CHAT_TOKEN, "").replace(ORPHAN_BRACKETS, "");
}

function holdbackLength(text: string): number {
  let start = Math.max(text.lastIndexOf("<]"), text.lastIndexOf("<|"));
  if (start < 0) {
    const partial = /(\]\s*<\s*|\]\s*|<\s*)$/.exec(text);
    return partial ? partial[1].length : 0;
  }
  let before = start;
  while (before > 0 && /\s/.test(text[before - 1])) before -= 1;
  if (before > 0 && text[before - 1] === "]") start = before - 1;
  const suffix = text.slice(start);
  if (suffix.length > 60) return 0;
  if (suffix.includes(">") && !suffix.endsWith("[")) return 0;
  return suffix.length;
}

export class MarkerFilter {
  private tail = "";
  private swallowBracket = false;

  push(chunk: string): string {
    const buffer = this.tail + chunk;
    this.tail = "";
    const hold = holdbackLength(buffer);
    let ready = hold > 0 ? buffer.slice(0, buffer.length - hold) : buffer;
    if (hold > 0) this.tail = buffer.slice(buffer.length - hold);
    if (this.swallowBracket) {
      this.swallowBracket = false;
      ready = ready.replace(/^(\s*)\[/, "$1");
    }
    const clean = stripModelMarkers(ready);
    if (/<\]\s*[a-z0-9_.:-]{1,40}\s*\[>\s*$/i.test(ready)) this.swallowBracket = true;
    return clean;
  }

  end(): string {
    let rest = stripModelMarkers(this.tail);
    if (this.swallowBracket) rest = rest.replace(/^(\s*)\[/, "$1");
    this.swallowBracket = false;
    this.tail = "";
    return rest;
  }
}

const THINK_OPEN = ["<think>", "<thinking>"];
const THINK_CLOSE = ["</think>", "</thinking>"];

export class ThinkTagFilter {
  private inside = false;
  private pending = "";
  private trimLeading = false;

  private static partialSuffix(text: string, tags: string[]): number {
    const lower = text.toLowerCase();
    const keep = Math.min(text.length, Math.max(...tags.map((tag) => tag.length)) - 1);
    for (let length = keep; length > 0; length -= 1) {
      const suffix = lower.slice(lower.length - length);
      if (tags.some((tag) => tag.startsWith(suffix))) return length;
    }
    return 0;
  }

  push(chunk: string): { text: string; reasoning: string } {
    let text = "";
    let reasoning = "";
    this.pending += chunk;
    for (let guard = 0; guard < 64; guard += 1) {
      const lower = this.pending.toLowerCase();
      const tags = this.inside ? THINK_CLOSE : THINK_OPEN;
      let at = -1;
      let matched = "";
      for (const tag of tags) {
        const index = lower.indexOf(tag);
        if (index >= 0 && (at < 0 || index < at)) {
          at = index;
          matched = tag;
        }
      }
      if (at < 0) {
        const keep = ThinkTagFilter.partialSuffix(this.pending, tags);
        let ready = keep > 0 ? this.pending.slice(0, this.pending.length - keep) : this.pending;
        if (this.inside) reasoning += ready;
        else {
          if (this.trimLeading) {
            ready = ready.replace(/^\s+/, "");
            if (ready) this.trimLeading = false;
          }
          text += ready;
        }
        this.pending = keep > 0 ? this.pending.slice(this.pending.length - keep) : "";
        break;
      }
      const before = this.pending.slice(0, at);
      if (this.inside) reasoning += before;
      else {
        let out = before;
        if (this.trimLeading) {
          out = out.replace(/^\s+/, "");
          if (out) this.trimLeading = false;
        }
        text += out;
      }
      this.pending = this.pending.slice(at + matched.length);
      this.inside = !this.inside;
      if (!this.inside) this.trimLeading = true;
    }
    return { text, reasoning };
  }

  end(): { text: string; reasoning: string } {
    let rest = this.pending;
    this.pending = "";
    if (!rest) return { text: "", reasoning: "" };
    if (this.inside) return { text: "", reasoning: rest };
    if (this.trimLeading) rest = rest.replace(/^\s+/, "");
    this.trimLeading = false;
    return { text: rest, reasoning: "" };
  }
}
