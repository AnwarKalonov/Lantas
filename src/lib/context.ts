import type { Session } from "./types";
import type { ContextSegment } from "../components/assistant-ui/elements/context-breakdown";

/**
 * What the context window holds, split by source: the user's messages, the
 * replies, tool work and files. Each bucket is estimated from the thread;
 * the thread's real token total (when the provider reported one) is spread
 * over them by size, so the bars always add up to the real usage.
 */
export function contextSegmentsFor(session: Session): ContextSegment[] {
  let user = 0;
  let replies = 0;
  let work = 0;
  let files = 0;
  for (const message of session.messages) {
    if (message.role === "user") {
      for (const part of message.parts) {
        if (part.kind === "text") user += Math.ceil(part.text.length / 4);
      }
      user += (message.attachments ?? []).reduce(
        (sum, file) => sum + Math.ceil((file.body?.length ?? 0) / 4),
        0,
      );
    } else {
      for (const part of message.parts) {
        if (part.kind === "text") replies += Math.ceil(part.text.length / 4);
        else if (part.kind === "reasoning") work += Math.ceil(part.text.length / 4);
        else if (part.kind === "tool")
          work += Math.ceil((part.label.length + (part.detail?.length ?? 0)) / 4);
        else if (part.kind === "shell")
          work += Math.ceil((part.command.length + part.output.join("").length) / 4);
        else if (part.kind === "diff")
          work += part.lines.reduce((sum, line) => sum + Math.ceil(line.text.length / 4), 0);
        else if (part.kind === "artifact") files += Math.ceil(part.bytes / 4);
        else if (part.kind === "showcase") files += 20 + (part.showcase.files?.length ?? 0) * 40;
      }
    }
  }
  const raw: ContextSegment[] = [
    { label: "Your messages", tokens: user, tint: "var(--brand)" },
    { label: "Replies", tokens: replies, tint: "#60a5fa" },
    { label: "Tools and thinking", tokens: work, tint: "#a78bfa" },
    { label: "Files", tokens: files, tint: "#34d399" },
  ].filter((segment) => segment.tokens > 0);
  if (!raw.length) return [];
  const total = raw.reduce((sum, segment) => sum + segment.tokens, 0);
  const real = session.tokens && session.tokens > 0 ? session.tokens : total;
  return raw.map((segment) => ({
    ...segment,
    tokens: Math.max(1, Math.round((segment.tokens / total) * real)),
  }));
}
