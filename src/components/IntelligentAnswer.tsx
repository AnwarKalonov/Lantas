import { useCallback, useEffect, useRef, useState } from "react";
import { Renderer, type ActionEvent, type OpenUIError } from "@openuidev/react-lang";
import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import "../lib/intelligent/components/theme.css";
import "../lib/intelligent/components/components.css";
import "../lib/intelligent/components/map/map.css";
import { runLibraryAction } from "../lib/intelligent/actions";
import { library } from "../lib/intelligent/library";
import { webUrl } from "../lib/intelligent/components/style";
import { openExternal } from "../lib/native";
import { cx } from "../lib/util";

export type OpenUIReply = { prose: string; code: string | null };

/**
 * Finds an OpenUI Lang program in a reply. A model told to answer with UI
 * writes the program alone, starting with `root = ...`. A fenced block or a
 * short lead-in sentence before it is accepted too, so a stray wrapper never
 * turns the answer into raw code.
 */
export function splitOpenUI(text: string): OpenUIReply {
  const fence = /```(?:openui(?:-lang)?|openui lang)?[ \t]*\r?\n([\s\S]*?)```/i.exec(text);
  if (fence && /^\s*root\s*=/.test(fence[1])) {
    return { prose: text.replace(fence[0], "").trim(), code: fence[1].trim() };
  }
  const open = text.replace(/^\s+/, "");
  if (/^root\s*=/.test(open)) return { prose: "", code: open.trim() };
  const at = text.search(/\n\s*root\s*=/);
  if (at > 0) {
    const before = text.slice(0, at).trim();
    if (before.length > 0 && before.length < 400 && !before.includes("`")) {
      return { prose: before, code: text.slice(at).trim() };
    }
  }
  return { prose: text, code: null };
}

/** "dark" or "light", following the data-theme attribute Lantas sets on <html>. */
function usePageMode(): "light" | "dark" {
  const read = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  const [mode, setMode] = useState<"light" | "dark">(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return mode;
}

/**
 * Renders one OpenUI Lang answer with the Intelligent UI component library
 * (maps, SearchImage photos, charts, cards, forms and working tools), ported
 * from thesysdev/open-intelligent-ui (MIT). Interactions run here: copy and
 * open-link steps do their work, and a form submit or @ToAssistant sends the
 * message on as the next chat prompt. If the program cannot be parsed once the
 * reply is complete, the raw program is shown instead of a blank space.
 */
export function IntelligentAnswer({
  code,
  streaming,
  onFollowUp,
}: {
  code: string;
  streaming?: boolean;
  onFollowUp?: (text: string) => void;
}) {
  const mode = usePageMode();
  const [errors, setErrors] = useState<OpenUIError[]>([]);
  const streamingRef = useRef(Boolean(streaming));
  streamingRef.current = Boolean(streaming);

  const handleError = useCallback((list: OpenUIError[]) => {
    // Half-written programs fail until the stream finishes; keep only the
    // final result so a good answer is not replaced by its raw code.
    if (streamingRef.current) return;
    setErrors(list.filter((error) => error.severity !== "warning"));
  }, []);

  const handleAction = useCallback(
    (event: ActionEvent) => {
      const custom = runLibraryAction(event);
      if (custom) {
        void custom.catch(() => undefined);
        return;
      }
      if (event.type === "open_url") {
        const url = webUrl((event.params as { url?: unknown } | undefined)?.url);
        if (url) void openExternal(url, "default");
        return;
      }
      const message = (event.humanFriendlyMessage ?? "").trim();
      if (message) onFollowUp?.(message);
    },
    [onFollowUp],
  );

  if (!streaming && errors.length > 0) {
    return (
      <div className="ointel-fallback">
        <div className="ointel-fallback-note">This visual answer could not be shown.</div>
        <pre>{code}</pre>
      </div>
    );
  }

  return (
    <div className={cx("ointel", streaming && "is-streaming")}>
      <ThemeProvider mode={mode}>
        <Renderer
          response={code}
          library={library}
          isStreaming={Boolean(streaming)}
          onAction={handleAction}
          onError={handleError}
        />
      </ThemeProvider>
    </div>
  );
}
