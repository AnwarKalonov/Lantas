import { useState } from "react";
import { PROVIDERS } from "../lib/data";
import { generateMascot } from "../lib/avatarLab";
import {
  BUILT_IN_MASCOTS,
  EXPRESSIONS,
  GROUPS,
  byName,
  resolveAvatar,
  type MascotExpression,
} from "../lib/mascot";
import { canSeeImages, isConfigured, prettyModel, type ChatImage } from "../lib/providers";
import { useStore } from "../lib/store";
import type { CustomAvatar, ProviderId } from "../lib/types";
import { cx, uid } from "../lib/util";
import { Icon } from "./Icons";
import { Mascot } from "./Mascot";

interface AvatarStudioProps {
  /** Jump to the tab that fixes a missing model or a text-only model. */
  onNavigate: (tab: "providers" | "models") => void;
}

interface Uploaded {
  dataUrl: string;
  image: ChatImage;
  name: string;
}

type Status = { kind: "working" | "ok" | "error"; text: string } | null;

const MAX_AVATARS = 8;

/** What the two vector mascots look like before anyone recolours them. */
const FALLBACK_COLORS = { body: "#e7e4da", ink: "#4c4b45", shadow: "#c9c5b8" };

const COLOR_FIELDS = [
  { key: "body", label: "Body" },
  { key: "ink", label: "Face" },
  { key: "shadow", label: "Shade" },
] as const;

function shorten(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 240 ? `${clean.slice(0, 237)}…` : clean;
}

/** Downscale to something a vision model can read cheaply. */
async function prepareImage(file: File): Promise<Uploaded> {
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("That image could not be opened."));
    element.src = source;
  });
  const scale = Math.min(1, 512 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This build cannot prepare the picture.");
  // A flat background keeps transparent PNGs readable for the model.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return {
    dataUrl,
    name: file.name,
    image: { mime: "image/jpeg", data: dataUrl.split(",")[1] ?? "" },
  };
}

/**
 * The avatar playground: every expression on the live rig, a picker that
 * includes AI-made mascots, and the builder that turns a picture or a short
 * brief into a new pixel silhouette.
 */
export function AvatarStudio({ onNavigate }: AvatarStudioProps) {
  const { state, setSettings, notify } = useStore();
  const settings = state.settings;
  const [preview, setPreview] = useState<MascotExpression>("idle");
  const [nonce, setNonce] = useState(0);
  const [builder, setBuilder] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [upload, setUpload] = useState<Uploaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const active = byName[preview] ?? byName.idle;
  const customs = settings.customAvatars;
  const selected = settings.avatar;
  const selectedSpec = resolveAvatar(selected, customs);
  const colors = settings.avatarColors[selected] ?? selectedSpec.colors ?? FALLBACK_COLORS;
  const customized = Boolean(settings.avatarColors[selected]);
  const selectedName =
    BUILT_IN_MASCOTS.find((entry) => entry.id === selected)?.name ??
    customs.find((entry) => entry.id === selected)?.name ??
    "Mascot";

  const configured = PROVIDERS.filter((meta) =>
    isConfigured(meta.id, settings.providers[meta.id]),
  );
  const preferred: { provider: ProviderId; model: string } | null = (() => {
    const defaultConfig = settings.providers[settings.defaultProvider];
    if (settings.defaultModel && isConfigured(settings.defaultProvider, defaultConfig)) {
      return { provider: settings.defaultProvider, model: settings.defaultModel };
    }
    const meta = configured[0];
    if (!meta) return null;
    const config = settings.providers[meta.id];
    const model = config.models[0] ?? meta.models[0] ?? "";
    return model ? { provider: meta.id, model } : null;
  })();
  const canSee = preferred ? canSeeImages(preferred.provider, preferred.model) : false;
  const imageBlocked = Boolean(upload && preferred && !canSee);
  const atLimit = customs.length >= MAX_AVATARS;
  const ready = Boolean(preferred) && !busy && !atLimit && !imageBlocked;

  const play = (name: MascotExpression) => {
    setPreview(name);
    setNonce((value) => value + 1);
  };

  const random = () => {
    const options = EXPRESSIONS.filter((expression) => expression.name !== preview);
    const next = options[Math.floor(Math.random() * options.length)] ?? byName.idle;
    play(next.name);
  };

  const setColor = (key: "body" | "ink" | "shadow", value: string) => {
    setSettings({
      avatarColors: {
        ...settings.avatarColors,
        [selected]: { ...colors, [key]: value },
      },
    });
  };

  const resetColors = () => {
    const next = { ...settings.avatarColors };
    delete next[selected];
    setSettings({ avatarColors: next });
    notify("Colours reset");
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setStatus({ kind: "error", text: "Use a PNG, JPEG or WebP picture." });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setStatus({ kind: "error", text: "Keep the picture under 8 MB." });
      return;
    }
    try {
      const next = await prepareImage(file);
      setUpload(next);
      setStatus(null);
    } catch (error) {
      setStatus({
        kind: "error",
        text: error instanceof Error ? error.message : "That picture could not be used.",
      });
    }
  };

  const remove = (custom: CustomAvatar) => {
    if (!window.confirm(`Remove ${custom.name}?`)) return;
    const nextColors = { ...settings.avatarColors };
    delete nextColors[custom.id];
    setSettings({
      customAvatars: customs.filter((entry) => entry.id !== custom.id),
      avatarColors: nextColors,
      ...(selected === custom.id ? { avatar: "cloud" } : {}),
    });
    notify(`${custom.name} removed`);
  };

  const create = async () => {
    if (!preferred) {
      setStatus({ kind: "error", text: "Connect a model first." });
      return;
    }
    if (!prompt.trim() && !upload) {
      setStatus({ kind: "error", text: "Describe the mascot or add a picture." });
      return;
    }
    if (atLimit) {
      setStatus({
        kind: "error",
        text: `You can keep ${MAX_AVATARS} mascots. Remove one to make room.`,
      });
      return;
    }
    if (upload && !canSee) {
      setStatus({
        kind: "error",
        text: "This model can't see pictures. Choose a vision model, or describe the mascot instead.",
      });
      return;
    }

    setBusy(true);
    setStatus({ kind: "working", text: `Asking ${prettyModel(preferred.model)}…` });
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 90_000);
    try {
      const blueprint = await generateMascot({
        provider: preferred.provider,
        config: settings.providers[preferred.provider],
        model: preferred.model,
        prompt,
        image: upload?.image,
        signal: controller.signal,
        onStatus: (text) => setStatus({ kind: "working", text }),
      });
      const custom: CustomAvatar = {
        ...blueprint,
        id: uid("avatar"),
        createdAt: Date.now(),
      };
      setSettings({
        customAvatars: [...customs, custom].slice(-MAX_AVATARS),
        avatar: custom.id,
      });
      setPreview("success");
      setNonce((value) => value + 1);
      setStatus({ kind: "ok", text: `${custom.name} is ready and wearing your colours.` });
      setPrompt("");
      setUpload(null);
      setBuilder(false);
      notify(`${custom.name} joined your mascots`);
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError";
      setStatus({
        kind: "error",
        text: aborted
          ? "The model took too long. Try again with a shorter brief."
          : shorten(error instanceof Error ? error.message : "The mascot could not be built."),
      });
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  };

  return (
    <div className="studio">
      <div className="studio-top">
        <div className="studio-stage">
          <span className="studio-grid" aria-hidden="true" />
          <Mascot
            key={`${selected}-${nonce}`}
            expression={preview}
            size={168}
            label="Playground mascot"
          />
          <span className="studio-tag">{active.group}</span>
        </div>
        <div className="studio-copy">
          <span className="studio-kicker">Now playing</span>
          <strong className="studio-expression">{active.label}</strong>
          <p>{active.blurb}</p>
          <div className="studio-actions">
            <button type="button" className="button-quiet small" onClick={random}>
              Random
            </button>
            <button type="button" className="button-quiet small" onClick={() => play("idle")}>
              Idle
            </button>
          </div>
          <p className="field-help">
            Poke it four times and it snaps. Rub it side to side and it melts. Leave it alone
            and it dozes off.
          </p>
        </div>
      </div>

      <div className="studio-colors">
        <div className="studio-picker-head">
          <span className="studio-label">Colours · {selectedName}</span>
          {customized && (
            <button type="button" className="text-button" onClick={resetColors}>
              Reset
            </button>
          )}
        </div>
        <div className="studio-color-row">
          {COLOR_FIELDS.map((field) => (
            <label className="studio-color" key={field.key}>
              <span className="studio-color-swatch" style={{ background: colors[field.key] }}>
                <input
                  type="color"
                  value={colors[field.key]}
                  onChange={(event) => setColor(field.key, event.target.value)}
                  aria-label={`${field.label} colour`}
                />
              </span>
              <span>{field.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="studio-picker">
        <div className="studio-picker-head">
          <span className="studio-label">Mascot</span>
          <span className="studio-count">
            {customs.length + BUILT_IN_MASCOTS.length} of{" "}
            {MAX_AVATARS + BUILT_IN_MASCOTS.length}
          </span>
        </div>
        <div className="studio-chips">
          {BUILT_IN_MASCOTS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={cx("studio-chip", selected === option.id && "is-active")}
              onClick={() => setSettings({ avatar: option.id })}
              aria-pressed={selected === option.id}
            >
              <Mascot
                avatar={option.id}
                size={26}
                follow={false}
                interactive={false}
                ambient={false}
                label={`${option.name} avatar`}
              />
              <span className="studio-chip-text">
                <strong>{option.name}</strong>
                <span>{option.blurb}</span>
              </span>
              {selected === option.id && <Icon name="check" size={13} />}
            </button>
          ))}
          {customs.map((custom) => (
            <div
              key={custom.id}
              className={cx("studio-chip", "is-custom", selected === custom.id && "is-active")}
            >
              <button
                type="button"
                className="studio-chip-main"
                onClick={() => setSettings({ avatar: custom.id })}
                aria-pressed={selected === custom.id}
              >
                <Mascot
                  avatar={custom.id}
                  size={26}
                  follow={false}
                  interactive={false}
                  ambient={false}
                  label={`${custom.name} avatar`}
                />
                <span className="studio-chip-text">
                  <strong>{custom.name}</strong>
                  <span>Made with AI</span>
                </span>
                {selected === custom.id && <Icon name="check" size={13} />}
              </button>
              <button
                type="button"
                className="studio-chip-remove"
                onClick={() => remove(custom)}
                aria-label={`Remove ${custom.name}`}
              >
                <Icon name="trash" size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={cx("studio-chip", "studio-new", builder && "is-active")}
            onClick={() => setBuilder((open) => !open)}
          >
            <span className="studio-plus">
              <Icon name={builder ? "close" : "plus"} size={13} />
            </span>
            <span className="studio-chip-text">
              <strong>{builder ? "Close" : "New avatar"}</strong>
              <span>Picture or prompt</span>
            </span>
          </button>
        </div>
      </div>

      {builder && (
        <div className="studio-builder">
          <div className="studio-builder-head">
            <div>
              <strong>Make your own</strong>
              <p>
                Add a reference picture, describe the mascot, or both. The model draws a pixel
                silhouette; the app keeps only the finished mascot, never the upload.
              </p>
            </div>
            <span className="studio-model">
              {preferred ? `With ${prettyModel(preferred.model)}` : "No model connected"}
            </span>
          </div>

          <div className="studio-build-row">
            <label className={cx("studio-drop", upload && "has-image")}>
              {upload ? (
                <img className="studio-thumb" src={upload.dataUrl} alt="" />
              ) : (
                <span className="studio-drop-icon">
                  <Icon name="plus" size={18} />
                </span>
              )}
              <span className="studio-drop-text">
                <strong>{upload ? upload.name : "Add a reference picture"}</strong>
                <span>{upload ? "Click to replace" : "PNG, JPEG or WebP · up to 8 MB"}</span>
              </span>
              <input
                className="studio-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void pickImage(file);
                }}
              />
            </label>
            {upload && (
              <button type="button" className="text-button" onClick={() => setUpload(null)}>
                Remove
              </button>
            )}
          </div>

          <label className="studio-prompt-wrap">
            <span className="studio-label">Describe it</span>
            <textarea
              className="studio-prompt"
              value={prompt}
              maxLength={280}
              rows={2}
              placeholder="A grumpy storm cloud with tiny lightning ears"
              onChange={(event) => setPrompt(event.target.value)}
            />
            <span className="studio-prompt-count">{prompt.length}/280</span>
          </label>

          <div className="studio-build-foot">
            <div className="studio-build-notes">
              {!preferred && (
                <button type="button" className="text-button" onClick={() => onNavigate("providers")}>
                  Connect a model in Providers →
                </button>
              )}
              {preferred && imageBlocked && (
                <button type="button" className="text-button" onClick={() => onNavigate("models")}>
                  {prettyModel(preferred.model)} can't see pictures. Choose a vision model →
                </button>
              )}
              {preferred && !imageBlocked && (
                <span className="field-help">The model reads the brief once and returns a design.</span>
              )}
            </div>
            <button
              type="button"
              className="studio-create"
              onClick={() => void create()}
              disabled={!ready}
            >
              {busy ? "Sketching…" : atLimit ? "Full" : "Create avatar"}
            </button>
          </div>

          {status && (
            <p
              className={cx(
                "studio-status",
                status.kind === "error" && "is-error",
                status.kind === "ok" && "is-ok",
              )}
              role={status.kind === "error" ? "alert" : "status"}
            >
              {status.kind === "working" && <span className="studio-spinner" aria-hidden="true" />}
              {status.text}
            </p>
          )}

          {atLimit && (
            <p className="field-help">
              You can keep {MAX_AVATARS} made mascots. Remove one above to make room.
            </p>
          )}
        </div>
      )}

      {status && !builder && (
        <p
          className={cx(
            "studio-status",
            status.kind === "error" && "is-error",
            status.kind === "ok" && "is-ok",
          )}
        >
          {status.text}
        </p>
      )}

      <div className="studio-expressions">
        {GROUPS.map((group) => {
          const entries = EXPRESSIONS.filter((expression) => expression.group === group);
          if (!entries.length) return null;
          return (
            <div className="studio-group" key={group}>
              <span className="studio-group-label">{group}</span>
              <div className="studio-exprs">
                {entries.map((expression) => (
                  <button
                    key={expression.name}
                    type="button"
                    className={cx(
                      "studio-expr",
                      preview === expression.name && "is-active",
                    )}
                    title={expression.blurb}
                    onClick={() => play(expression.name)}
                  >
                    {expression.label}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {!builder && (
        <p className="field-help">
          The same roster runs everywhere: the title bar, the thinking row, the composer and
          the screen panel.
        </p>
      )}
    </div>
  );
}
