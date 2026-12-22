import { useEffect, useMemo, useRef, useState } from "react";
import { PROVIDERS } from "../lib/data";
import { isConfigured, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import type { CompareSide, ProviderId, Session } from "../lib/types";
import { Icon } from "./Icons";
import { ModelPicker } from "./ModelPicker";

/**
 * The step before a comparison, drawn inside the composer.
 *
 * Clicking Compare turns the text box you were typing in into the compare
 * box: the same surface, the same width, the same place. The question replaces
 * the draft, the two model pickers sit in the bottom bar where the agent and
 * model chips were, and Compare takes the send button's spot. Only that button
 * opens the two-column surface; the thread behind it never changes.
 */

function modelsOf(id: ProviderId, settings: ReturnType<typeof useStore>["state"]["settings"]) {
  const config = settings.providers[id];
  const meta = PROVIDERS.find((item) => item.id === id);
  return Array.from(new Set([...(config?.models ?? []), ...(meta?.models ?? [])]));
}

export function pickDefaultSides(
  session: Session | null,
  settings: ReturnType<typeof useStore>["state"]["settings"],
): [CompareSide, CompareSide] {
  const connected = PROVIDERS.filter((meta) =>
    isConfigured(meta.id, settings.providers[meta.id]),
  );
  // Prefer the model this chat is using, but only when it can actually answer.
  // An empty “New session” can still point at an old provider with no key; the
  // setup must fall back to a connected one instead of disabling Start.
  const sessionReady = Boolean(
    session && isConfigured(session.provider, settings.providers[session.provider]),
  );
  const defaultReady = isConfigured(
    settings.defaultProvider,
    settings.providers[settings.defaultProvider],
  );
  const leftProvider = sessionReady
    ? (session?.provider ?? settings.defaultProvider)
    : defaultReady
      ? settings.defaultProvider
      : (connected[0]?.id ?? settings.defaultProvider);
  const leftModel =
    (sessionReady && session?.model) ||
    (defaultReady && settings.defaultProvider === leftProvider && settings.defaultModel) ||
    modelsOf(leftProvider, settings)[0] ||
    "claude-sonnet-4-5";
  const left: CompareSide = { provider: leftProvider, model: leftModel };

  const alternate = modelsOf(left.provider, settings).find((entry) => entry !== left.model);
  if (alternate) return [left, { provider: left.provider, model: alternate }];

  for (const meta of connected) {
    const model = modelsOf(meta.id, settings).find(
      (entry) => !(meta.id === left.provider && entry === left.model),
    );
    if (model) return [left, { provider: meta.id, model }];
  }
  return [left, { ...left }];
}

export interface CompareSetupProps {
  session: Session | null;
  seed?: string;
  onStart: (sides: [CompareSide, CompareSide], question: string, mode: "answer" | "sandbox") => void;
  onCancel: () => void;
  onConnect: () => void;
}

export function CompareSetup({
  session,
  seed = "",
  onStart,
  onCancel,
  onConnect,
}: CompareSetupProps) {
  const { state } = useStore();
  const settings = state.settings;
  const [sides, setSides] = useState<[CompareSide, CompareSide]>(() =>
    pickDefaultSides(session, settings),
  );
  const [question, setQuestion] = useState(seed);
  const [mode, setMode] = useState<"answer" | "sandbox">("answer");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [question]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const ready = useMemo(
    () =>
      sides.every((side) => isConfigured(side.provider, settings.providers[side.provider])) &&
      question.trim().length > 0,
    [sides, settings.providers, question],
  );

  const setSide = (index: 0 | 1, provider: ProviderId, model: string) => {
    setSides((current) => {
      const next: [CompareSide, CompareSide] = [{ ...current[0] }, { ...current[1] }];
      next[index] = { provider, model };
      return next;
    });
  };

  const start = () => {
    if (!ready) return;
    onStart([{ ...sides[0] }, { ...sides[1] }], question.trim(), mode);
  };

  return (
    <div className="compare-inline">
      <textarea
        ref={inputRef}
        className="composer-input compare-inline-input"
        rows={1}
        value={question}
        placeholder={
          mode === "sandbox"
            ? "Give both models a coding task for isolated sandboxes…"
            : "Ask both models the same question…"
        }
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            start();
          }
        }}
        aria-label="Question for both models"
      />

      <div className="composer-bar compare-inline-bar">
        <div className="compare-inline-tools">
          <span className="compare-inline-label">
            <Icon name="diff" size={12} />
            Compare
          </span>
          <span className="compare-mode" role="group" aria-label="Race mode">
            <button
              type="button"
              className={mode === "answer" ? "is-on" : ""}
              onClick={() => setMode("answer")}
              title="Two separate answer chats"
            >
              Answers
            </button>
            <button
              type="button"
              className={mode === "sandbox" ? "is-on" : ""}
              onClick={() => setMode("sandbox")}
              title="Two isolated in-memory copies of this folder"
            >
              Sandbox
            </button>
          </span>
          {sides.map((side, index) => (
            <span className="compare-inline-model" key={index}>
              {index === 1 && <span className="compare-vs">vs</span>}
              <span className="compare-inline-side">{index === 0 ? "A" : "B"}</span>
              <ModelPicker
                provider={side.provider}
                model={side.model}
                placement="up"
                onPick={(provider, model) => setSide(index as 0 | 1, provider, model)}
                onConnect={onConnect}
              />
            </span>
          ))}
        </div>

        <div className="composer-end">
          <button
            type="button"
            className="compare-inline-close"
            onClick={onCancel}
            aria-label="Close compare"
            title="Close · esc"
          >
            <Icon name="close" size={12} />
          </button>
          <button
            type="button"
            className="compare-inline-start"
            onClick={start}
            disabled={!ready}
            title={
              ready
                ? `Compare ${prettyModel(sides[0].model)} and ${prettyModel(sides[1].model)} · ↵`
                : "Connect both providers and write a question first"
            }
          >
            Compare
            <Icon name="arrowUp" size={12} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}
