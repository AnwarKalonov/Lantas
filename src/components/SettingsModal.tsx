import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AGENTS, DEFAULT_SETTINGS, PROVIDERS, SLASH_COMMANDS } from "../lib/data";
import {
  getProvider,
  isConfigured,
  isFreeModel,
  listModels,
  prettyModel,
  testProvider,
} from "../lib/providers";
import { useStore } from "../lib/store";
import { APP_VERSION, checkForUpdate, checkNativeUpdate } from "../lib/updates";
import { inTauri, openExternal, openInVsCode } from "../lib/native";
import { clearAuditLog, getAuditLog, subscribeAudit } from "../lib/audit";
import { CHIME_PRESETS, playChime } from "../lib/chime";
import type {
  AccentId,
  AgentId,
  ChatSize,
  ChimeKind,
  ChimePreset,
  ProviderId,
  ProviderMeta,
  Settings,
  TaskModelId,
  ThemeMode,
  UiCustomization,
} from "../lib/types";
import {
  emptyThemePack,
  parseThemeText,
  sanitizeThemePack,
  sanitizeUi,
  themeFileName,
  themeFileText,
} from "../lib/themes";
import { modelOptionsFor, TASK_MODEL_META, taskModelLabel } from "../lib/taskModels";
import { cx, uid } from "../lib/util";
import { AvatarStudio } from "./AvatarStudio";
import { Icon, type IconName } from "./Icons";
import { Mascot } from "./Mascot";
import { NotchSettings } from "./NotchSettings";
import type { NotchSectionId } from "./NotchBoringSettings";
import { useChromeBridge } from "../lib/chrome";
import { McpManager } from "./McpManager";
import { GitHubPanel } from "./GitHubPanel";
import { GooglePanel } from "./GooglePanel";
import { ChromeBridgePanel } from "./ChromeBridgePanel";
import { KeybindsPanel } from "./KeybindsPanel";
import { SkillsView } from "./SkillsView";
import { ComposioPanel } from "./ComposioPanel";
import { VoicePanel } from "./VoicePanel";
import { LiveSettingsPanel } from "./LiveSettingsPanel";
import { LocalModelsPanel } from "./LocalModelsPanel";
import { MacPermissions } from "./MacPermissions";
import { AgentTeams } from "./AgentTeams";
import { PhonePanel } from "./PhonePanel";
import { clearEverything } from "../lib/wipe";
import "../styles-settings.css";
import "../styles-keybinds.css";
import "../styles-live.css";
import "../styles-local.css";

export type SettingsTab =
  | "general"
  | "live"
  | "voice"
  | "local"
  | "providers"
  | "models"
  | "agents"
  | "permissions"
  | "skills"
  | "commands"
  | "integrations"
  | "github"
  | "google"
  | "browser"
  | "phone"
  | "appearance"
  | "studio"
  | "notch"
  | "notch-appearance"
  | "notch-media"
  | "notch-calendar"
  | "notch-hud"
  | "notch-battery"
  | "notch-shelf"
  | "notch-shortcuts"
  | "notch-advanced"
  | "keybinds"
  | "about";

const NAV_GROUPS: Array<{ label: string; tabs: SettingsTab[] }> = [
  { label: "Assistant", tabs: ["general", "live", "voice", "keybinds"] },
  { label: "Look & feel", tabs: ["appearance", "studio"] },
  {
    label: "Notch",
    tabs: [
      "notch",
      "notch-appearance",
      "notch-media",
      "notch-calendar",
      "notch-hud",
      "notch-battery",
      "notch-shelf",
      "notch-shortcuts",
      "notch-advanced",
    ],
  },
  { label: "Models", tabs: ["providers", "local", "models", "agents"] },
  { label: "Workspace", tabs: ["permissions", "skills", "commands"] },
  { label: "Connections", tabs: ["phone", "integrations", "github", "google", "browser"] },
  { label: "About", tabs: ["about"] },
];

/** Which notch settings section each Lantas settings-bar entry shows. */
const NOTCH_TAB_SECTIONS: Partial<Record<SettingsTab, NotchSectionId>> = {
  notch: "general",
  "notch-appearance": "appearance",
  "notch-media": "media",
  "notch-calendar": "calendar",
  "notch-hud": "hud",
  "notch-battery": "battery",
  "notch-shelf": "shelf",
  "notch-shortcuts": "shortcuts",
  "notch-advanced": "advanced",
};

/**
 * Maps any tab id, including old ones still stored in state or sent by the
 * native helper, to a page that exists. Unknown ids fall back to General.
 */
export function normalizeSettingsTab(raw?: string | null): SettingsTab {
  const id = String(raw ?? "").trim();
  if (!id) return "general";
  const known = TABS.some((entry) => entry.id === id);
  if (known) return id as SettingsTab;
  const legacy: Record<string, SettingsTab> = {
    "notch-about": "notch",
    notebooks: "skills",
    library: "skills",
    routines: "general",
    safety: "permissions",
    browser: "browser",
    chrome: "browser",
    google: "google",
    gmail: "google",
    git: "github",
    connections: "integrations",
    shortcuts: "keybinds",
    keys: "keybinds",
    models: "models",
    providers: "providers",
    voice: "voice",
    live: "live",
    appearance: "appearance",
    about: "about",
  };
  return legacy[id] ?? "general";
}

const TABS: Array<{ id: SettingsTab; label: string; icon: IconName }> = [
  { id: "general", label: "General", icon: "settings" },
  { id: "live", label: "Lantas Live", icon: "sparkle" },
  { id: "voice", label: "Voice", icon: "mic" },
  { id: "local", label: "Local models", icon: "cpu" },
  { id: "providers", label: "Providers", icon: "key" },
  { id: "models", label: "Models", icon: "cpu" },
  { id: "agents", label: "Agents", icon: "bot" },
  { id: "permissions", label: "Permissions", icon: "shield" },
  { id: "skills", label: "Skills", icon: "book" },
  { id: "commands", label: "Commands", icon: "terminal" },
  { id: "phone", label: "Phone", icon: "phone" },
  { id: "integrations", label: "Integrations", icon: "plug" },
  { id: "github", label: "GitHub", icon: "branch" },
  { id: "google", label: "Google · Gmail", icon: "message" },
  { id: "browser", label: "Browser", icon: "compass" },
  { id: "appearance", label: "Appearance", icon: "palette" },
  { id: "studio", label: "Mascot", icon: "smile" },
  { id: "notch", label: "General", icon: "settings" },
  { id: "notch-appearance", label: "Appearance", icon: "eye" },
  { id: "notch-media", label: "Media", icon: "play" },
  { id: "notch-calendar", label: "Calendar", icon: "calendar" },
  { id: "notch-hud", label: "HUDs", icon: "sun" },
  { id: "notch-battery", label: "Battery", icon: "battery" },
  { id: "notch-shelf", label: "Shelf", icon: "tray" },
  { id: "notch-shortcuts", label: "Shortcuts", icon: "keyboard" },
  { id: "notch-advanced", label: "Advanced", icon: "wrench" },
  { id: "keybinds", label: "Keybinds", icon: "keyboard" },
  { id: "about", label: "About", icon: "frame" },
];

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button type="button" className="toggle-row" onClick={() => onChange(!checked)}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {description && <span className="toggle-desc">{description}</span>}
      </span>
      <span className={cx("switch", checked && "is-on")} aria-hidden="true">
        <span className="switch-knob" />
      </span>
    </button>
  );
}

/** A collapsible glass block inside a settings page. */
function Fold({
  title,
  hint,
  open,
  onToggle,
  children,
}: {
  title: string;
  hint?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className={cx("glass-block", open && "is-open")}>
      <button type="button" className="glass-block-head" onClick={onToggle} aria-expanded={open}>
        <span className="glass-block-title">{title}</span>
        {hint && <span className="glass-block-hint">{hint}</span>}
        <span className="glass-block-chevron" aria-hidden="true">
          <Icon name={open ? "chevronDown" : "chevronRight"} size={13} />
        </span>
      </button>
      {open && <div className="glass-block-body">{children}</div>}
    </section>
  );
}

function ProviderCard({ meta }: { meta: ProviderMeta }) {
  const { state, updateProvider, setSettings, notify } = useStore();
  const config = state.settings.providers[meta.id];
  const [busy, setBusy] = useState<"test" | "models" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [newModel, setNewModel] = useState("");
  const addModel = () => {
    const id = newModel.trim();
    if (!id) return;
    if (!config.models.includes(id)) {
      updateProvider(meta.id, { models: Array.from(new Set([...config.models, id])) });
      notify(`Added ${id}`);
    }
    setNewModel("");
  };
  const ready =
    isConfigured(meta.id, config) &&
    (meta.kind !== "opencode" || config.models.length > 0);
  const models = Array.from(new Set([...config.models, ...meta.models]));

  const connectOpenCode = async () => {
    updateProvider(meta.id, { enabled: true });
    await fetchModels();
  };

  const runTest = async () => {
    setBusy("test");
    setStatus(null);
    const result = await testProvider(meta.id, config);
    setBusy(null);
    setStatus(result.ok ? `Connected · ${result.detail}` : result.detail);
    if (result.ok && result.models?.length) {
      updateProvider(meta.id, {
        models: result.models,
        ...(meta.kind === "opencode" ? { enabled: true } : {}),
      });
    }
    notify(
      result.ok ? `${meta.name} connected` : `${meta.name}: ${result.detail}`,
      result.ok ? "default" : "error",
    );
  };

  const fetchModels = async () => {
    setBusy("models");
    const result = await listModels(meta.id, config);
    setBusy(null);
    setStatus(result.ok ? result.detail : result.detail);
    if (result.ok && result.models?.length) {
      updateProvider(meta.id, {
        models: result.models,
        ...(meta.kind === "opencode" ? { enabled: true } : {}),
      });
      notify(`${result.models.length} models from ${meta.name}`);
    } else if (!result.ok) {
      notify(result.detail, "error");
    }
  };

  return (
    <article className={cx("provider-card", ready && "is-connected")}>
      <header className="provider-head">
        <div className="provider-title">
          <span className="provider-name">{meta.name}</span>
          {meta.local && <span className="tag">local</span>}
          {ready ? (
            <span className="provider-status is-ready">ready</span>
          ) : (
            <span className="provider-status">
              {meta.needsKey
                ? "no key"
                : meta.kind === "opencode"
                  ? config.enabled
                    ? "no models"
                    : "off"
                  : "not connected"}
            </span>
          )}
        </div>
        <span className="provider-desc">{meta.description}</span>
      </header>

      <div className="provider-body">
        {(meta.needsKey || meta.id === "custom") && (
          <label className="field">
            <span>{meta.id === "custom" ? "API key (optional)" : "API key"}</span>
            <input
              type="password"
              value={config.apiKey}
              onChange={(event) => updateProvider(meta.id, { apiKey: event.target.value })}
              onBlur={(event) => updateProvider(meta.id, { apiKey: event.target.value.trim() })}
              placeholder={meta.id === "custom" ? "Leave empty for a local server" : "Paste a key"}
              autoComplete="off"
              spellCheck={false}
            />
            {meta.needsKey && meta.docs && (
              <a
                className="text-button provider-link"
                href={`https://${meta.docs}`}
                target="_blank"
                rel="noreferrer"
              >
                Get a key
              </a>
            )}
          </label>
        )}

        {meta.kind !== "opencode" && (
          <label className="field">
            <span>Base URL</span>
            <input
              value={config.baseUrl}
              onChange={(event) => updateProvider(meta.id, { baseUrl: event.target.value })}
              placeholder={meta.baseUrl || "https://your-endpoint/v1"}
              spellCheck={false}
            />
          </label>
        )}

        {meta.id === "custom" && (
          <div className="field">
            <span>Models</span>
            <div className="settings-inline">
              <input
                value={newModel}
                onChange={(event) => setNewModel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addModel();
                  }
                }}
                placeholder="Model id, e.g. qwen3-coder:30b"
                spellCheck={false}
              />
              <button
                type="button"
                className="button-quiet"
                onClick={addModel}
                disabled={!newModel.trim()}
              >
                <Icon name="plus" size={12} /> Add model
              </button>
            </div>
            <span className="field-help">
              Type a base URL ending in /v1 (or the full server URL), add one model id, and press
              Test connection. Fetch models reads /models from the server when it offers that.
            </span>
          </div>
        )}

        {meta.kind === "opencode" && (
          <p className="provider-hint">
            Lantas starts OpenCode's own local server and reads the providers you already
            signed in to. Run <code>opencode auth login</code> once in Terminal, then find your
            models here. Nothing is sent anywhere except the model call itself.
          </p>
        )}

        <div className="provider-actions">
          {meta.kind === "opencode" && (
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                if (config.enabled) {
                  updateProvider(meta.id, { enabled: false });
                } else {
                  void connectOpenCode();
                }
              }}
              disabled={busy !== null}
            >
              {config.enabled ? "Disconnect" : "Connect OpenCode"}
            </button>
          )}
          <button
            type="button"
            className="button-quiet"
            onClick={runTest}
            disabled={busy !== null || (meta.needsKey && !config.apiKey.trim())}
          >
            {busy === "test" ? "Testing" : "Test connection"}
          </button>
          <button type="button" className="button-quiet" onClick={fetchModels} disabled={busy !== null}>
            {busy === "models"
              ? "Loading"
              : meta.kind === "opencode"
                ? "Find my OpenCode models"
                : "Fetch models"}
          </button>
          <button
            type="button"
            className="text-button provider-link"
            onClick={() => setAdvanced(!advanced)}
          >
            {advanced ? "Hide details" : "Details"}
          </button>
        </div>

        {status && <p className="status-line">{status}</p>}

        {advanced && (
          <div className="provider-detail">
            <div className="kv">
              <span className="kv-key">Adapter</span>
              <span className="kv-val mono">
                {meta.kind === "anthropic"
                  ? "messages"
                  : meta.kind === "google"
                    ? "generateContent"
                    : meta.kind === "ollama"
                      ? "ollama /api/chat"
                      : meta.kind === "opencode"
                        ? "opencode serve (this Mac)"
                        : "openai chat/completions"}
              </span>
            </div>
            <div className="kv">
              <span className="kv-key">Get a key</span>
              <span className="kv-val mono">{meta.docs}</span>
            </div>
            {meta.local && (
              <p className="provider-hint">
                For Ollama, allow this app's origin:{" "}
                <code>OLLAMA_ORIGINS=* ollama serve</code>. In the desktop build the HTTP bridge
                bypasses this.
              </p>
            )}
          </div>
        )}

        {models.length > 0 && (
          <div className="model-chips">
            {models.slice(0, 8).map((model) => (
              <button
                key={model}
                type="button"
                className={cx(
                  "model-chip",
                  state.settings.defaultProvider === meta.id &&
                    state.settings.defaultModel === model &&
                    "is-active",
                )}
                onClick={() => {
                  setSettings({ defaultProvider: meta.id, defaultModel: model });
                  notify(`Default model: ${prettyModel(model)}`);
                }}
              >
                {prettyModel(model)}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

/** The browser connection page: Chrome bridge status and the extension steps. */
function BrowserSettingsPanel() {
  // Polls the desktop bridge only while this page is on screen.
  const bridge = useChromeBridge(true);
  return <ChromeBridgePanel status={bridge.status} onRefresh={bridge.refresh} />;
}

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  /** Reopens the consent sheet so the user can review every capability at once. */
  onReviewPermissions?: () => void;
}

const ACCENTS: Array<{ id: AccentId; label: string }> = [
  { id: "mono", label: "Mono" },
  { id: "violet", label: "Violet" },
  { id: "green", label: "Green" },
  { id: "amber", label: "Amber" },
  { id: "rose", label: "Rose" },
];

/**
 * Custom look editor and `.lantas-theme` import/export. The chat can set all
 * of this too (settings ui / create_theme); this is where a theme made by
 * someone else is installed and where your own theme is saved to share.
 */
function ThemeStudio() {
  const { state, setSettings, notify } = useStore();
  const settings = state.settings;
  const ui: UiCustomization = settings.ui ?? {};
  const pack = settings.themePack ?? null;
  const fileRef = useRef<HTMLInputElement>(null);

  const updateUi = (patch: Partial<UiCustomization>, clear: Array<keyof UiCustomization> = []) => {
    const next: Record<string, unknown> = { ...ui, ...patch };
    for (const key of clear) delete next[key];
    setSettings({ ui: next as UiCustomization });
  };

  const exportTheme = () => {
    const theme = sanitizeThemePack({
      ...(pack ?? emptyThemePack("My Lantas theme")),
      name: pack?.name ?? "My Lantas theme",
      ui: { ...(pack?.ui ?? {}), ...ui },
    });
    if (!theme) {
      notify("Set a colour, shape or wallpaper first, then export", "error");
      return;
    }
    const blob = new Blob([themeFileText(theme)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = themeFileName(theme.name);
    link.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${themeFileName(theme.name)}`);
  };

  const importTheme = async (file: File) => {
    const parsed = parseThemeText(await file.text());
    if (!parsed.ok) {
      notify(parsed.error, "error");
      return;
    }
    setSettings({ themePack: parsed.theme, ui: sanitizeUi(parsed.theme.ui ?? {}) });
    notify(`Installed theme ${parsed.theme.name}`);
  };

  return (
    <div className="settings-field">
      <span className="field-label">Custom look and themes</span>
      <p className="settings-lede compact">
        Ask Lantas in chat to change its buttons, icons, colours and background, or install a{" "}
        <code>.lantas-theme</code> file someone shared. Anyone can export their theme as one file
        to send.
      </p>
      <p className="theme-studio-name">
        {pack ? `Theme: ${pack.name}${pack.author ? ` · by ${pack.author}` : ""}` : "Default look"}
      </p>
      <div className="theme-studio-actions">
        <button type="button" className="button-secondary small" onClick={exportTheme}>
          <Icon name="download" size={13} /> Export theme
        </button>
        <button
          type="button"
          className="button-secondary small"
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="folder" size={13} /> Import theme
        </button>
        <button
          type="button"
          className="button-secondary small"
          onClick={() => {
            setSettings({ ui: {}, themePack: null });
            notify("Custom look reset");
          }}
        >
          Reset look
        </button>
        <input
          ref={fileRef}
          className="theme-studio-file"
          type="file"
          accept=".lantas-theme,.json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void importTheme(file);
          }}
        />
      </div>
      <div className="theme-studio-controls">
        <div className="theme-studio-row">
          <span className="field-label">Corner roundness</span>
          <input
            type="range"
            min={0}
            max={24}
            step={1}
            value={ui.radius ?? 12}
            aria-label="Corner roundness"
            onChange={(event) => updateUi({ radius: Number(event.target.value) })}
          />
          <span className="field-help">
            {ui.radius === undefined ? "Default" : `${ui.radius} px`}
          </span>
          {ui.radius !== undefined && (
            <button type="button" className="section-link" onClick={() => updateUi({}, ["radius"])}>
              Use default
            </button>
          )}
        </div>
        <div className="theme-studio-row">
          <span className="field-label">Buttons</span>
          <div className="segmented">
            {(
              [
                { id: "", label: "Default" },
                { id: "rounded", label: "Rounded" },
                { id: "pill", label: "Pill" },
                { id: "square", label: "Square" },
              ] as Array<{ id: "" | NonNullable<UiCustomization["buttons"]>; label: string }>
            ).map((option) => (
              <button
                key={option.id || "default"}
                type="button"
                className={cx((ui.buttons ?? "") === option.id && "is-active")}
                onClick={() =>
                  option.id ? updateUi({ buttons: option.id }) : updateUi({}, ["buttons"])
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="theme-studio-row">
          <span className="field-label">Icons</span>
          <div className="segmented">
            {(
              [
                { id: "", label: "Default" },
                { id: "line", label: "Line" },
                { id: "bold", label: "Bold" },
                { id: "thin", label: "Thin" },
              ] as Array<{ id: "" | NonNullable<UiCustomization["icons"]>; label: string }>
            ).map((option) => (
              <button
                key={option.id || "default"}
                type="button"
                className={cx((ui.icons ?? "") === option.id && "is-active")}
                onClick={() => option.id ? updateUi({ icons: option.id }) : updateUi({}, ["icons"])}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="theme-studio-row">
          <span className="field-label">Chat wallpaper</span>
          <div className="segmented">
            {(
              [
                { id: "", label: "None" },
                { id: "dots", label: "Dots" },
                { id: "grid", label: "Grid" },
                { id: "glow", label: "Glow" },
                { id: "aurora", label: "Aurora" },
              ] as Array<{ id: "" | NonNullable<UiCustomization["backdrop"]>; label: string }>
            ).map((option) => (
              <button
                key={option.id || "none"}
                type="button"
                className={cx((ui.backdrop ?? "") === option.id && "is-active")}
                onClick={() =>
                  option.id ? updateUi({ backdrop: option.id }) : updateUi({}, ["backdrop"])
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <div className="theme-studio-row">
          <span className="field-label">Window colour</span>
          <input
            type="color"
            aria-label="Window background colour"
            value={ui.background ?? "#171717"}
            onChange={(event) => updateUi({ background: event.target.value })}
          />
          {ui.background && (
            <button
              type="button"
              className="section-link"
              onClick={() => updateUi({}, ["background"])}
            >
              Use theme
            </button>
          )}
        </div>
        <div className="theme-studio-row">
          <span className="field-label">Accent colour</span>
          <input
            type="color"
            aria-label="Accent colour"
            value={ui.accentColor ?? "#ececee"}
            onChange={(event) => updateUi({ accentColor: event.target.value })}
          />
          {ui.accentColor && (
            <button
              type="button"
              className="section-link"
              onClick={() => updateUi({}, ["accentColor"])}
            >
              Use preset
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  initialTab = "general",
  onClose,
  onReviewPermissions,
}: SettingsModalProps) {
  const { state, setSettings, setCommands, recoverSession, notify } = useStore();
  const [tab, setTab] = useState<SettingsTab>(() => normalizeSettingsTab(initialTab));
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [navQuery, setNavQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    // Only the group that holds the open page starts expanded; the rest stay
    // folded so the rail reads as a short list of sections.
    const defaults: Record<string, boolean> = {
      "Look & feel": true,
      Notch: true,
      Models: true,
      Workspace: true,
      Connections: true,
      About: true,
    };
    try {
      const saved = JSON.parse(localStorage.getItem("lantas.settings.groups.v1") ?? "{}");
      return saved && typeof saved === "object"
        ? { ...defaults, ...(saved as Record<string, boolean>) }
        : defaults;
    } catch {
      return defaults;
    }
  });
  const [folds, setFolds] = useState<Record<string, boolean>>({
    generalComposer: true,
    generalCues: false,
    generalDefaults: true,
    generalComputer: true,
    generalWorkspace: true,
    modelsTasks: false,
  });
  const [audit, setAudit] = useState(getAuditLog);
  const [draft, setDraft] = useState({ name: "", description: "", template: "" });
  const [modelQuery, setModelQuery] = useState("");
  const [providerQuery, setProviderQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const settings = state.settings;
  const notchSection = NOTCH_TAB_SECTIONS[tab];
  const groupKeyForTab = (id: SettingsTab) =>
    NAV_GROUPS.find((group) => group.tabs.includes(id))?.label || "About";
  const navNeedle = navQuery.trim().toLowerCase();
  const visibleGroups = NAV_GROUPS.map((group) => {
    if (!navNeedle) return group;
    const groupHit = group.label.toLowerCase().includes(navNeedle);
    return {
      ...group,
      tabs: group.tabs.filter((id) => {
        if (groupHit) return true;
        const item = TABS.find((entry) => entry.id === id);
        return Boolean(item && item.label.toLowerCase().includes(navNeedle)) || id.includes(navNeedle);
      }),
    };
  }).filter((group) => group.tabs.length > 0);
  const saveCollapsedGroups = (next: Record<string, boolean>) => {
    setCollapsedGroups(next);
    try {
      localStorage.setItem("lantas.settings.groups.v1", JSON.stringify(next));
    } catch {
      /* the nav still works for this session */
    }
  };
  const toggleGroup = (key: string) =>
    saveCollapsedGroups({ ...collapsedGroups, [key]: !collapsedGroups[key] });
  const toggleFold = (key: string) => setFolds((prev) => ({ ...prev, [key]: !prev[key] }));
  const replayTour = useCallback(() => {
    window.dispatchEvent(new CustomEvent("lantas:onboarding"));
    onClose();
  }, [onClose]);

  const settingsFileRef = useRef<HTMLInputElement>(null);
  const exportSettings = () => {
    // Never export secrets: API keys stay on this Mac.
    const providers = Object.fromEntries(
      Object.entries(state.settings.providers).map(([id, config]) => [id, { ...config, apiKey: "" }]),
    );
    const voice = {
      ...state.settings.voice,
      customVoices: state.settings.voice.customVoices.map((item) => ({ ...item, apiKey: "" })),
    };
    const payload = {
      app: "Lantas",
      kind: "settings",
      version: APP_VERSION,
      exported: new Date().toISOString(),
      settings: { ...state.settings, providers, voice },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `lantas-settings-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify("Settings exported without API keys");
  };

  const importSettings = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = (
        parsed?.settings && typeof parsed.settings === "object" ? parsed.settings : parsed
      ) as Partial<Settings>;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
        throw new Error("Not a Lantas settings file");
      }
      const allowed = new Set([
        "theme",
        "accent",
        "chatSize",
        "voice",
        "sendOnEnter",
        "reduceMotion",
        "defaultAgent",
        "defaultProvider",
        "defaultModel",
        "taskModels",
        "permissionMode",
        "controlPointer",
        "activationFx",
        "sound",
        "chimeDone",
        "chimeError",
        "chimeAsk",
        "notifications",
        "telemetry",
        "favoriteModels",
      ]);
      const next: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(incoming)) {
        if (allowed.has(key) && value !== undefined) next[key] = value;
      }
      if (next.theme && !["dark", "light", "system"].includes(String(next.theme))) {
        delete next.theme;
      }
      // A settings file must not grant access or erase keys: permissions and
      // API keys always stay as they are on this Mac.
      if (next.voice && typeof next.voice === "object" && !Array.isArray(next.voice)) {
        const current = state.settings.voice;
        const incomingVoice = next.voice as Partial<Settings["voice"]>;
        const keys = new Map(current.customVoices.map((item) => [item.id, item.apiKey]));
        const customVoices = Array.isArray(incomingVoice.customVoices)
          ? incomingVoice.customVoices.map((item) => ({
              ...item,
              apiKey: keys.get(item.id) ?? item.apiKey ?? "",
            }))
          : current.customVoices;
        next.voice = { ...current, ...incomingVoice, customVoices };
      }
      setSettings(next as Partial<Settings>);
      notify(`Settings imported (${Object.keys(next).length} values). API keys and permissions were kept.`);
    } catch (error) {
      notify(
        error instanceof Error ? `Could not import: ${error.message}` : "Could not import that file",
        "error",
      );
    }
  };

  const resetSettings = () => {
    if (!window.confirm("Reset settings to their defaults? Chats, API keys and permission grants stay.")) {
      return;
    }
    const defaults = { ...DEFAULT_SETTINGS };
    setSettings({
      ...defaults,
      providers: state.settings.providers,
      fileAccess: state.settings.fileAccess,
      terminalAccess: state.settings.terminalAccess,
      screenAccess: state.settings.screenAccess,
      computerControl: state.settings.computerControl,
      permissionsReviewed: state.settings.permissionsReviewed,
      onboardingDone: state.settings.onboardingDone,
      allowedRules: state.settings.allowedRules,
    });
    notify("Settings reset to defaults");
  };

  useEffect(() => subscribeAudit(() => setAudit(getAuditLog())), []);

  const openWorkspaceInCode = async () => {
    if (!state.workspaceRoot) {
      notify("Open a folder in Lantas first", "error");
      return;
    }
    const ok = await openInVsCode(state.workspaceRoot);
    notify(
      ok ? "Opening the workspace in VS Code" : "VS Code was not found on this Mac",
      ok ? "default" : "error",
    );
  };

  useEffect(() => {
    if (open) setTab(normalizeSettingsTab(initialTab));
  }, [open, initialTab]);

  // Every page opens at its top, even when the last page was scrolled far down.
  useEffect(() => {
    if (open) bodyRef.current?.scrollTo({ top: 0 });
  }, [open, tab]);

  // The group that owns the active page always opens, so a collapsed rail
  // never hides where you are.
  useEffect(() => {
    if (!open) return;
    const key = groupKeyForTab(tab);
    if (collapsedGroups[key]) {
      saveCollapsedGroups({ ...collapsedGroups, [key]: false });
    }
    // Only react to page/open changes; collapsing a group by hand must stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const checkUpdates = async () => {
    setCheckingUpdate(true);
    try {
      const native = await checkNativeUpdate();
      if (native) {
        notify(`Lantas ${native.version} is available — install it from the title bar`);
        return;
      }
      const next = await checkForUpdate(APP_VERSION, { ignoreDismissed: true });
      if (next) {
        notify(`Lantas ${next.version} is available — opening the release`);
        openExternal(next.url);
      } else {
        notify(`You are on the newest release (${APP_VERSION})`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not reach GitHub", "error");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const favoriteKey = (provider: ProviderId, model: string) => `${provider}/${model}`;
  const isFavorite = (provider: ProviderId, model: string) =>
    settings.favoriteModels.includes(favoriteKey(provider, model));
  const toggleFavorite = (provider: ProviderId, model: string) => {
    const key = favoriteKey(provider, model);
    setSettings({
      favoriteModels: settings.favoriteModels.includes(key)
        ? settings.favoriteModels.filter((entry) => entry !== key)
        : [...settings.favoriteModels, key],
    });
  };

  const query = modelQuery.trim().toLowerCase();
  const matches = (provider: ProviderId, model: string) => {
    if (freeOnly && !isFreeModel(provider, model)) return false;
    if (!query) return true;
    return (
      model.toLowerCase().includes(query) || prettyModel(model).toLowerCase().includes(query)
    );
  };
  const activeModels = PROVIDERS.filter((meta) =>
    isConfigured(meta.id, settings.providers[meta.id]),
  ).flatMap((meta) =>
    Array.from(new Set([...settings.providers[meta.id].models, ...meta.models])).map((model) => ({
      provider: meta.id,
      providerName: meta.name,
      model,
    })),
  );
  const pinned = activeModels.filter(
    (entry) => isFavorite(entry.provider, entry.model) && matches(entry.provider, entry.model),
  );

  const configured = PROVIDERS.filter((meta) =>
    isConfigured(meta.id, settings.providers[meta.id]),
  );
  // Local servers need no key, so they count as configured before they are
  // running. A non-local endpoint is the one that makes hosted calls.
  const remote = configured.filter((meta) => !meta.local);
  const providerNeedle = providerQuery.trim().toLowerCase();
  const visibleProviders = PROVIDERS.filter((meta) => {
    if (!providerNeedle) return true;
    return (
      meta.name.toLowerCase().includes(providerNeedle) ||
      meta.description.toLowerCase().includes(providerNeedle) ||
      meta.id.toLowerCase().includes(providerNeedle) ||
      meta.models.some((model) => model.toLowerCase().includes(providerNeedle))
    );
  });
  const providerQuick = [
    "NVIDIA NIM",
    "xAI",
    "DeepSeek",
    "Mistral AI",
    "Together AI",
    "Fireworks AI",
    "Groq",
    "OpenRouter",
    "Perplexity",
    "Lantas Local",
    "OpenAI-compatible API",
  ];
  const taskModelChoices = modelOptionsFor(settings);
  const setTaskModel = (task: TaskModelId, key: string) => {
    const next = { ...(settings.taskModels ?? {}) };
    if (!key) {
      delete next[task];
    } else {
      const picked = taskModelChoices.find((option) => option.key === key);
      if (picked) next[task] = { provider: picked.provider, model: picked.model };
    }
    setSettings({ taskModels: next });
  };
  const roleOverrides = TASK_MODEL_META.filter(
    (task) => taskModelLabel(settings, task.id) !== "Same as default",
  ).length;
  const modelGroups = configured
    .map((meta) => {
      const config = settings.providers[meta.id];
      const all = Array.from(new Set([...config.models, ...meta.models]));
      const models = all
        .filter((model) => matches(meta.id, model))
        .sort((a, b) => a.localeCompare(b));
      return { meta, total: all.length, models };
    })
    .filter((group) => group.models.length > 0 || (!query && !freeOnly));
  const modelMatches = modelGroups.reduce((sum, group) => sum + group.models.length, 0);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className={cx("settings", tab === "studio" && "settings-studio")}
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
        aria-label="Settings"
      >
        <aside className="settings-nav">
          <div className="settings-brand">
            <span className="settings-brand-mark" aria-hidden="true">
              <Icon name="settings" size={13} />
            </span>
            <span className="settings-brand-name">
              Lantas <em>Settings</em>
            </span>
            <button
              type="button"
              className="settings-close"
              onClick={onClose}
              aria-label="Close settings"
            >
              <Icon name="close" size={13} />
            </button>
          </div>

          <div className="settings-search">
            <Icon name="search" size={13} />
            <input
              value={navQuery}
              onChange={(event) => setNavQuery(event.target.value)}
              placeholder="Find a setting"
              aria-label="Find a setting"
            />
            {navQuery && (
              <button type="button" onClick={() => setNavQuery("")} aria-label="Clear search">
                <Icon name="close" size={11} />
              </button>
            )}
          </div>

          <nav className="settings-nav-list" aria-label="Settings sections">
            {visibleGroups.length === 0 && (
              <p className="settings-nav-empty">No setting matches “{navQuery.trim()}”.</p>
            )}
            {visibleGroups.map((group) => {
              const key = group.label || "About";
              const collapsed = navNeedle ? false : Boolean(group.label && collapsedGroups[key]);
              const hasActive = NAV_GROUPS.find((entry) => entry.label === group.label)?.tabs.includes(tab) ?? false;
              return (
                <div
                  className={cx("settings-group", collapsed && "is-collapsed", hasActive && "has-active")}
                  key={key}
                >
                  {group.label ? (
                    <button
                      type="button"
                      className="settings-group-label"
                      onClick={() => toggleGroup(key)}
                      aria-expanded={!collapsed}
                      title={collapsed ? `Show ${group.label}` : `Hide ${group.label}`}
                    >
                      <span>{group.label}</span>
                      <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={11} />
                    </button>
                  ) : null}
                  {!collapsed && (
                    <div className="settings-group-items">
                      {group.tabs.map((id) => {
                        const item = TABS.find((entry) => entry.id === id);
                        if (!item) return null;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={cx("settings-tab", tab === item.id && "is-active")}
                            onClick={() => setTab(item.id)}
                            aria-current={tab === item.id ? "page" : undefined}
                          >
                            <Icon name={item.icon} size={14} />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          <div className="settings-rail-foot">
            <kbd>esc</kbd>
            <span>Closes settings</span>
          </div>
        </aside>

        <div className="settings-body" ref={bodyRef}>
          <div className="settings-pane" key={tab}>
          {tab === "general" && (
            <section className="settings-section glass-settings">
              <header className="settings-head">
                <div>
                  <h2>General</h2>
                  <p className="settings-lede">How the composer, cues and files behave.</p>
                </div>
              </header>

              <Fold
                title="Composer"
                hint="Sending and motion"
                open={folds.generalComposer}
                onToggle={() => toggleFold("generalComposer")}
              >
                <Toggle
                  label="Send on Enter"
                  description="Shift+Enter adds a new line. ⌘Enter always sends."
                  checked={settings.sendOnEnter}
                  onChange={(next) => setSettings({ sendOnEnter: next })}
                />
                <Toggle
                  label="Reduce motion"
                  description="Turns off the streaming caret and panel transitions."
                  checked={settings.reduceMotion}
                  onChange={(next) => setSettings({ reduceMotion: next })}
                />
              </Fold>

              <Fold
                title="Sounds"
                hint={settings.sound ? "On" : "Off"}
                open={folds.generalCues}
                onToggle={() => toggleFold("generalCues")}
              >
                <Toggle
                  label="Chimes"
                  description="A cue when a turn finishes, fails, or needs an answer from you."
                  checked={settings.sound}
                  onChange={(next) => {
                    setSettings({ sound: next });
                    if (next) playChime(settings.chimeDone, "done");
                  }}
                />
                {settings.sound && (
                  <div className="settings-field chime-field">
                    <span className="field-label">Which sound, for what</span>
                    {(
                      [
                        { kind: "done" as ChimeKind, label: "Turn finishes", key: "chimeDone" as const },
                        { kind: "error" as ChimeKind, label: "Something fails", key: "chimeError" as const },
                        { kind: "ask" as ChimeKind, label: "Lantas needs you", key: "chimeAsk" as const },
                      ]
                    ).map((row) => (
                      <div className="chime-row" key={row.kind}>
                        <span className="chime-row-label">{row.label}</span>
                        <select
                          className="settings-select"
                          value={settings[row.key]}
                          onChange={(event) => {
                            const next = event.target.value as ChimePreset;
                            setSettings({ [row.key]: next });
                            playChime(next, row.kind);
                          }}
                          aria-label={`Sound when ${row.label.toLowerCase()}`}
                        >
                          {CHIME_PRESETS.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="button-quiet small chime-play"
                          onClick={() => playChime(settings[row.key], row.kind)}
                          disabled={settings[row.key] === "none"}
                        >
                          Play
                        </button>
                      </div>
                    ))}
                    <span className="field-help">
                      Each cue is synthesised locally. “Silent” keeps the event quiet without turning
                      the others off.
                    </span>
                  </div>
                )}
                <Toggle
                  label="Desktop notifications"
                  description="An alert when a reply finishes while Lantas is in the background."
                  checked={settings.notifications}
                  onChange={(next) => setSettings({ notifications: next })}
                />
              </Fold>

              <Fold
                title="Defaults"
                hint={`${settings.defaultAgent.charAt(0).toUpperCase()}${settings.defaultAgent.slice(1)} agent`}
                open={folds.generalDefaults}
                onToggle={() => toggleFold("generalDefaults")}
              >
                <div className="settings-field glass-field">
                  <span className="field-label">Default agent</span>
                  <div className="segmented">
                    {(["build", "plan", "chat"] as AgentId[]).map((agent) => (
                      <button
                        key={agent}
                        type="button"
                        className={cx(settings.defaultAgent === agent && "is-active")}
                        onClick={() => setSettings({ defaultAgent: agent })}
                      >
                        {agent.charAt(0).toUpperCase() + agent.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <Toggle
                  label="Usage telemetry"
                  description="Off. This build sends nothing anywhere."
                  checked={settings.telemetry}
                  onChange={(next) => {
                    setSettings({ telemetry: next });
                    if (next) notify("Nothing is collected in this build");
                  }}
                />
              </Fold>

              <Fold
                title="Computer use"
                hint={settings.controlPointer === "system" ? "System pointer" : "AI pointer"}
                open={folds.generalComputer}
                onToggle={() => toggleFold("generalComputer")}
              >
                <div className="settings-field glass-field">
                  <span className="field-label">Pointer style</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={cx(settings.controlPointer !== "system" && "is-active")}
                      onClick={() => setSettings({ controlPointer: "ai" })}
                    >
                      AI pointer
                    </button>
                    <button
                      type="button"
                      className={cx(settings.controlPointer === "system" && "is-active")}
                      onClick={() => setSettings({ controlPointer: "system" })}
                    >
                      System pointer
                    </button>
                  </div>
                  <span className="field-help">
                    AI pointer moves a gradient pointer on the overlay instead of gliding your real cursor; clicks still land at the spot.
                    System pointer moves your real cursor the whole time, the fast way.
                  </span>
                </div>
                <Toggle
                  label="Wake animation"
                  description="A heartbeat pulse across the screen and a gradient cursor when Ctrl+Option or “Hey Lantas” wakes Lantas."
                  checked={settings.activationFx}
                  onChange={(next) => setSettings({ activationFx: next })}
                />
                <div className="settings-field glass-field">
                  <span className="field-label">Draw around a target</span>
                  <span className="field-help">
                    Press Ctrl+Alt+D anywhere, or use “Draw a loop” on the Safety page, to circle something on screen instead of hovering.
                  </span>
                </div>
              </Fold>

              <Fold
                title="Workspace & backup"
                hint={state.workspaceRoot ? "Folder open" : "No folder"}
                open={folds.generalWorkspace}
                onToggle={() => toggleFold("generalWorkspace")}
              >
                <div className="settings-field glass-field">
                  <span className="field-label">Workspace</span>
                  <div className="settings-inline">
                    <span className="settings-muted mono">
                      {state.workspaceRoot || "No folder open"}
                    </span>
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => void openWorkspaceInCode()}
                      disabled={!state.workspaceRoot}
                    >
                      <Icon name="external" size={13} />
                      Open in VS Code
                    </button>
                  </div>
                </div>

                <div className="settings-field glass-field">
                  <span className="field-label">Session backup</span>
                  <div className="settings-inline">
                    <span className="settings-muted settings-note">
                      Lantas saves to a disk file after every turn. Restore it if browser storage
                      was cleared or corrupted.
                    </span>
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => void recoverSession()}
                    >
                      <Icon name="refresh" size={13} />
                      Restore from disk
                    </button>
                  </div>
                </div>

                <div className="settings-field glass-field">
                  <span className="field-label">Settings backup</span>
                  <input
                    ref={settingsFileRef}
                    type="file"
                    accept="application/json,.json"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void importSettings(file);
                    }}
                  />
                  <span className="field-help">
                    Export theme, voice, model and composer choices to a JSON file. API keys and
                    permission grants stay on this Mac.
                  </span>
                  <div className="settings-inline">
                    <button type="button" className="button-quiet" onClick={exportSettings}>
                      <Icon name="download" size={13} /> Export
                    </button>
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => settingsFileRef.current?.click()}
                    >
                      <Icon name="folder" size={13} /> Import
                    </button>
                    <button type="button" className="button-quiet" onClick={resetSettings}>
                      <Icon name="refresh" size={13} /> Reset
                    </button>
                  </div>
                </div>
              </Fold>

              <p className="glass-note">
                <button type="button" className="text-button" onClick={replayTour}>
                  Replay the welcome tour
                </button>
              </p>
            </section>
          )}

          {tab === "local" && <LocalModelsPanel onOpenProviders={() => setTab("providers")} />}

          {tab === "providers" && (
            <section className="settings-section">
              <h2>Providers</h2>
              <p className="settings-lede">
                Bring your own keys, or point at a local server. Keys are saved in this app's
                local data, not a server. {PROVIDERS.length} providers are built in, including
                NVIDIA NIM, xAI, DeepSeek, Mistral, Together, Fireworks, Cerebras and more.
              </p>

              <div className="notice">
                <Icon name="shield" size={14} />
                <span>
                  Stored unencrypted on this machine. Use a scoped key you can rotate. The
                  desktop build sends provider requests through the native HTTP client.
                </span>
              </div>

              <div className="provider-search-bar">
                <label className="code-filter model-search">
                  <Icon name="search" size={13} />
                  <input
                    value={providerQuery}
                    onChange={(event) => setProviderQuery(event.target.value)}
                    placeholder="Search providers — try NVIDIA, Grok, DeepSeek, local"
                    spellCheck={false}
                    aria-label="Search providers"
                  />
                </label>
                {providerQuery && (
                  <button type="button" className="text-button" onClick={() => setProviderQuery("")}>
                    Clear
                  </button>
                )}
              </div>
              <div className="provider-quick-row" aria-label="Popular providers">
                {providerQuick.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={cx("chip", providerQuery === name && "is-active")}
                    onClick={() => setProviderQuery(providerQuery === name ? "" : name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <p className="provider-count-line">
                Showing {visibleProviders.length} of {PROVIDERS.length} providers
              </p>

              {visibleProviders.map((meta) => (
                <ProviderCard key={meta.id} meta={meta} />
              ))}
              {visibleProviders.length === 0 && (
                <div className="empty-state">
                  <p>No provider matches “{providerQuery}”. Try “NVIDIA”, “local” or “OpenAI”.</p>
                  <button type="button" className="text-button" onClick={() => setProviderQuery("")}>
                    Show all providers
                  </button>
                </div>
              )}
            </section>
          )}

          {tab === "models" && (
            <section className="settings-section models-page">
              <h2>Models</h2>
              <p className="settings-lede">
                Pick the default model for new chats. Each surface can use its own model.
              </p>

              <div className="models-now">
                <span className="models-now-mark" aria-hidden="true">
                  <Icon name="cpu" size={16} />
                </span>
                <span className="models-now-text">
                  <span className="models-now-label">Default model</span>
                  <span className="models-now-name">
                    {settings.defaultModel ? prettyModel(settings.defaultModel) : "No model selected"}
                    {settings.defaultModel &&
                      isFreeModel(settings.defaultProvider, settings.defaultModel) && (
                        <span className="models-free">free</span>
                      )}
                  </span>
                  <span className="models-now-sub">
                    {getProvider(settings.defaultProvider).name}
                    {settings.defaultModel ? ` · ${settings.defaultModel}` : ""}
                  </span>
                </span>
              </div>

              <Fold
                title="Models by task"
                hint={roleOverrides > 0 ? `${roleOverrides} set` : "Optional"}
                open={folds.modelsTasks}
                onToggle={() => toggleFold("modelsTasks")}
              >
                <div className="models-roles">
                  {TASK_MODEL_META.map((task) => {
                    const choice = settings.taskModels?.[task.id];
                    const currentKey = choice ? `${choice.provider}/${choice.model}` : "";
                    const inList =
                      Boolean(currentKey) && taskModelChoices.some((o) => o.key === currentKey);
                    const custom =
                      Boolean(currentKey) && taskModelLabel(settings, task.id) !== "Same as default";
                    return (
                      <label key={task.id} className="models-role">
                        <span className="models-role-text">
                          <span className="models-role-name">
                            {task.label}
                            {custom && <span className="models-role-badge">Custom</span>}
                          </span>
                          <span className="models-role-desc">{task.description}</span>
                        </span>
                        <select
                          className="settings-select models-select"
                          value={inList ? currentKey : ""}
                          onChange={(event) => setTaskModel(task.id, event.target.value)}
                          aria-label={`${task.label} model`}
                        >
                          <option value="">Same as default</option>
                          {!inList && currentKey && (
                            <option value={currentKey}>{taskModelLabel(settings, task.id)}</option>
                          )}
                          {taskModelChoices.map((option) => (
                            <option key={option.key} value={option.key}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </div>
                <p className="models-footnote">
                  A surface with no choice here follows the default model.
                </p>
              </Fold>

              {configured.length === 0 ? (
                <div className="models-empty">
                  <span className="models-empty-title">No provider connected yet</span>
                  <span className="models-empty-copy">
                    Connect a provider to see its models and pick a default.
                  </span>
                  <button
                    type="button"
                    className="button-primary"
                    onClick={() => setTab("providers")}
                  >
                    Configure a provider
                  </button>
                </div>
              ) : (
                <>
                  <div className="models-toolbar">
                    <label className="models-search">
                      <Icon name="search" size={13} />
                      <input
                        value={modelQuery}
                        onChange={(event) => setModelQuery(event.target.value)}
                        placeholder="Search models"
                        spellCheck={false}
                        aria-label="Search models"
                      />
                      {modelQuery && (
                        <button
                          type="button"
                          className="models-search-clear"
                          aria-label="Clear search"
                          onClick={() => setModelQuery("")}
                        >
                          <Icon name="close" size={11} />
                        </button>
                      )}
                    </label>
                    <button
                      type="button"
                      className={cx("models-filter", freeOnly && "is-active")}
                      aria-pressed={freeOnly}
                      onClick={() => setFreeOnly((value) => !value)}
                    >
                      <Icon name="sparkle" size={12} />
                      Free only
                    </button>
                  </div>

                  {modelMatches === 0 ? (
                    <div className="models-empty">
                      <span className="models-empty-title">No models match</span>
                      <span className="models-empty-copy">
                        Try another search, or turn off Free only.
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          setModelQuery("");
                          setFreeOnly(false);
                        }}
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <div className="models-list">
                      {pinned.length > 0 && (
                        <div className="models-group">
                          <div className="models-group-head">
                            <span className="models-group-name">Pinned</span>
                            <span className="models-group-count">{pinned.length}</span>
                          </div>
                          <div className="models-rows">
                            {pinned.map(({ provider, providerName, model }) => {
                              const active =
                                settings.defaultProvider === provider &&
                                settings.defaultModel === model;
                              return (
                                <div
                                  key={`pin-${provider}-${model}`}
                                  className={cx("models-row", active && "is-active")}
                                >
                                  <button
                                    type="button"
                                    className="models-row-pick"
                                    aria-pressed={active}
                                    onClick={() =>
                                      setSettings({ defaultProvider: provider, defaultModel: model })
                                    }
                                  >
                                    <span className="models-radio" aria-hidden="true">
                                      {active && <span />}
                                    </span>
                                    <span className="models-row-text">
                                      <span className="models-row-name">
                                        {prettyModel(model)}
                                        {isFreeModel(provider, model) && (
                                          <span className="models-free">free</span>
                                        )}
                                      </span>
                                      <span className="models-row-id">
                                        {providerName} · {model}
                                      </span>
                                    </span>
                                    {active && <Icon name="check" size={14} />}
                                  </button>
                                  <button
                                    type="button"
                                    className="models-pin is-pinned"
                                    aria-label={`Unpin ${model}`}
                                    title="Unpin"
                                    onClick={() => toggleFavorite(provider, model)}
                                  >
                                    <Icon name="sparkle" size={13} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {modelGroups.map(({ meta, total, models }) => (
                        <div className="models-group" key={meta.id}>
                          <div className="models-group-head">
                            <span className="models-group-name">{meta.name}</span>
                            <span className="models-group-count">
                              {query || freeOnly
                                ? `${models.length} of ${total}`
                                : `${total} model${total === 1 ? "" : "s"}`}
                            </span>
                          </div>
                          {models.length > 0 ? (
                            <div className="models-rows">
                              {models.map((model) => {
                                const active =
                                  settings.defaultProvider === meta.id &&
                                  settings.defaultModel === model;
                                const pinnedRow = isFavorite(meta.id, model);
                                return (
                                  <div
                                    key={model}
                                    className={cx("models-row", active && "is-active")}
                                  >
                                    <button
                                      type="button"
                                      className="models-row-pick"
                                      aria-pressed={active}
                                      onClick={() =>
                                        setSettings({
                                          defaultProvider: meta.id,
                                          defaultModel: model,
                                        })
                                      }
                                    >
                                      <span className="models-radio" aria-hidden="true">
                                        {active && <span />}
                                      </span>
                                      <span className="models-row-text">
                                        <span className="models-row-name">
                                          {prettyModel(model)}
                                          {isFreeModel(meta.id, model) && (
                                            <span className="models-free">free</span>
                                          )}
                                        </span>
                                        <span className="models-row-id">{model}</span>
                                      </span>
                                      {active && <Icon name="check" size={14} />}
                                    </button>
                                    <button
                                      type="button"
                                      className={cx("models-pin", pinnedRow && "is-pinned")}
                                      aria-label={pinnedRow ? `Unpin ${model}` : `Pin ${model}`}
                                      title={pinnedRow ? "Unpin" : "Pin"}
                                      onClick={() => toggleFavorite(meta.id, model)}
                                    >
                                      <Icon name="sparkle" size={13} />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="models-empty-line">
                              No models found yet. Fetch them in Providers → {meta.name}.
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {tab === "agents" && (
            <section className="settings-section">
              <h2>Agents</h2>
              <p className="settings-lede">
                What a run is allowed to do by default, and teams of models that work together.
              </p>

              <div className="agent-list">
                {AGENTS.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    className={cx("agent-row", settings.defaultAgent === agent.id && "is-active")}
                    onClick={() => setSettings({ defaultAgent: agent.id })}
                  >
                    <span className="model-radio">
                      {settings.defaultAgent === agent.id && <span />}
                    </span>
                    <span className="agent-text">
                      <span className="agent-name">
                        {agent.name}
                        {agent.readOnly && <span className="tag">read-only</span>}
                      </span>
                      <span className="agent-desc">{agent.description}</span>
                    </span>
                  </button>
                ))}
              </div>

              <p className="page-note">
                Plan and Chat never write files. Build may propose edits and commands, and follows
                the approval mode set in Permissions. Computer control follows its own switch in
                Permissions in every agent.
              </p>

              <AgentTeams />
            </section>
          )}

          {tab === "permissions" && (
            <section className="settings-section">
              <h2>Permissions</h2>
              <p className="settings-lede">What Lantas may touch. Nothing here is on by default.</p>

              {onReviewPermissions && (
                <div className="settings-inline permissions-review">
                  <span className="field-help">
                    Show the same list Lantas asks about on first launch.
                  </span>
                  <button type="button" className="button-quiet small" onClick={onReviewPermissions}>
                    Review permissions
                  </button>
                </div>
              )}

              <div className="settings-field">
                <span className="field-label">Edits and commands</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={cx(settings.permissionMode === "auto" && "is-active")}
                    onClick={() => setSettings({ permissionMode: "auto" })}
                  >
                    Auto-approve
                  </button>
                  <button
                    type="button"
                    className={cx(settings.permissionMode === "ask" && "is-active")}
                    onClick={() => setSettings({ permissionMode: "ask" })}
                  >
                    Ask first
                  </button>
                </div>
                <span className="field-help">
                  {settings.permissionMode === "auto"
                    ? "Read, edit and shell tools run without a prompt inside the workspace."
                    : "Every file edit and command waits for approval."}
                </span>
              </div>

              <Toggle
                label="File access"
                description="Read and edit files in the folder you open. Off blocks every file tool."
                checked={settings.fileAccess}
                onChange={(next) => setSettings({ fileAccess: next })}
              />
              <Toggle
                label="Run commands"
                description="Run builds, tests and git in that folder."
                checked={settings.terminalAccess}
                onChange={(next) => setSettings({ terminalAccess: next })}
              />
              <Toggle
                label="Screen access"
                description="Attach a fresh screenshot to a turn while it is on."
                checked={settings.screenAccess}
                onChange={(next) => setSettings({ screenAccess: next })}
              />
              <Toggle
                label="Computer control"
                description="Lets Lantas click, type and scroll in the browser and in Lantas Live, including other apps. Off by default."
                checked={settings.computerControl}
                onChange={(next) => setSettings({ computerControl: next })}
              />

              <div className="notice">
                <Icon name="alert" size={14} />
                <span>
                  Screen and Control are also permissioned by macOS. The app requests Screen
                  Recording and Accessibility the first time either is used in the desktop build.
                </span>
              </div>

              <MacPermissions compact />

              <div className="settings-field">
                <div className="settings-inline">
                  <span className="field-label">Recent decisions</span>
                  {audit.length > 0 && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        clearAuditLog();
                        setAudit([]);
                      }}
                    >
                      Clear log
                    </button>
                  )}
                </div>
                {audit.length === 0 ? (
                  <span className="field-help">
                    No approvals or denials yet. Tool calls that need permission appear here.
                  </span>
                ) : (
                  <div className="audit-list">
                    {audit.slice(0, 40).map((entry) => (
                      <div className="audit-row" key={entry.id}>
                        <span className="audit-tool">{entry.tool}</span>
                        <span className="audit-resource" title={entry.resource}>
                          {entry.resource}
                        </span>
                        <span
                          className={cx(
                            "audit-decision",
                            entry.decision === "allowed" ? "is-allowed" : "is-denied",
                          )}
                        >
                          {entry.decision}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {tab === "skills" && (
            <section className="settings-section settings-skills">
              <h2>Skills</h2>
              <p className="settings-lede">
                Skills are instruction files the AI follows for one kind of task, such as
                reviewing a change or writing docs. A skill that is on is sent with every turn;
                one that is off stays in your library and loads only when you ask for it.
              </p>
              <p className="panel-empty-meta settings-hint-line">
                Upload a <code>SKILL.md</code> or a <code>.zip</code>, pick a folder, write one below,
                or add one from the live skills.sh market. You can also ask Lantas in chat, for
                example “install the pdf skill from skills.sh”.
              </p>
              <div className="settings-embed settings-skills-embed">
                <SkillsView embedded />
              </div>
            </section>
          )}

          {tab === "commands" && (
            <section className="settings-section settings-commands">
              <h2>Commands</h2>
              <p className="settings-lede">
                A slash command is a shortcut you type in the message box. Lantas has built-in
                commands, and here you can add your own. Type a name and a prompt template, then
                type <code>/name your text</code> in the composer: Lantas sends the template as
                your message with <code>$ARGUMENTS</code> replaced by your text.
              </p>
              <div className="settings-subsection command-example">
                <span className="field-label">Example</span>
                <p className="panel-empty-meta">
                  Name <code>ship</code>, template <code>Commit and push: $ARGUMENTS</code>. Typing{" "}
                  <code>/ship fix login</code> sends <code>Commit and push: fix login</code> as your
                  prompt.
                </p>
              </div>

              <div className="settings-subhead">Built-in commands</div>
              <p className="panel-empty-meta settings-hint-line">
                Type <code>/</code> in the message box to pick one from the menu. These are ready to
                use and cannot be deleted.
              </p>
              <details className="command-builtins">
                <summary>Show {SLASH_COMMANDS.length} built-in commands</summary>
                <div className="command-builtin-list">
                  {SLASH_COMMANDS.map((item) => (
                    <div className="command-builtin-row" key={item.command}>
                      <code>{item.command}</code>
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>
              </details>

              <div className="settings-subhead">Your commands</div>
              {state.commands.length > 0 ? (
                <div className="settings-skill-list">
                  {state.commands.map((item) => (
                    <div className="settings-skill" key={item.id}>
                      <span className="mono">/{item.name}</span>
                      <span className="settings-skill-desc">{item.description || item.template}</span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          setCommands(state.commands.filter((entry) => entry.id !== item.id))
                        }
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-empty-meta">
                  Nothing custom yet. Add one with the form below.
                </p>
              )}

              <div className="settings-subhead">New command</div>
              <div className="cmd-form">
                <div className="cmd-form-row">
                  <label className="settings-field">
                    <span className="field-label">Name</span>
                    <input
                      className="text-input"
                      value={draft.name}
                      placeholder="ship"
                      spellCheck={false}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    />
                  </label>
                  <label className="settings-field">
                    <span className="field-label">Description</span>
                    <input
                      className="text-input"
                      value={draft.description}
                      placeholder="Commit, push and open the PR"
                      onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                    />
                  </label>
                </div>
                <label className="settings-field">
                  <span className="field-label">Prompt template</span>
                  <textarea
                    className="text-input cmd-template"
                    rows={4}
                    value={draft.template}
                    placeholder={"Commit and push: $ARGUMENTS"}
                    onChange={(event) => setDraft({ ...draft, template: event.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="button-primary"
                  disabled={!draft.name.trim() || !draft.template.trim()}
                  onClick={() => {
                    const name = draft.name.replace(/^\/+/, "").replace(/\s+/g, "-").toLowerCase();
                    if (!name) return;
                    if (state.commands.some((item) => item.name === name)) {
                      notify(`/${name} already exists`, "error");
                      return;
                    }
                    setCommands([
                      ...state.commands,
                      {
                        id: uid("cmd"),
                        name,
                        description: draft.description.trim() || "Custom command",
                        template: draft.template.trim(),
                      },
                    ]);
                    setDraft({ name: "", description: "", template: "" });
                    notify(`/${name} added`);
                  }}
                >
                  Add command
                </button>
              </div>
            </section>
          )}

          {tab === "integrations" && (
            <section className="settings-section settings-integrations">
              <h2>Integrations</h2>
              <p className="settings-lede">
                Connect tools and apps once. Every chat can use them while Lantas is open on this
                Mac. GitHub, Google and the browser each have their own page too.
              </p>

              <div className="settings-subsection">
                <div className="settings-subhead">
                  <h3>Accounts and browsers</h3>
                  <p>Each connection has a home. Open one to sign in, check its status or fix it.</p>
                </div>
                <div className="conn-links">
                  <button type="button" className="conn-link" onClick={() => setTab("github")}>
                    <span className="conn-link-icon">
                      <Icon name="branch" size={15} />
                    </span>
                    <span className="conn-link-text">
                      <span className="conn-link-title">GitHub</span>
                      <span className="conn-link-desc">Sign in, clone repos, push branches</span>
                    </span>
                  </button>
                  <button type="button" className="conn-link" onClick={() => setTab("google")}>
                    <span className="conn-link-icon">
                      <Icon name="message" size={15} />
                    </span>
                    <span className="conn-link-text">
                      <span className="conn-link-title">Google · Gmail</span>
                      <span className="conn-link-desc">Google sign-in and inbox access</span>
                    </span>
                  </button>
                  <button type="button" className="conn-link" onClick={() => setTab("browser")}>
                    <span className="conn-link-icon">
                      <Icon name="compass" size={15} />
                    </span>
                    <span className="conn-link-text">
                      <span className="conn-link-title">Browser</span>
                      <span className="conn-link-desc">Chrome extension and page reading</span>
                    </span>
                  </button>
                  <button type="button" className="conn-link" onClick={() => setTab("permissions")}>
                    <span className="conn-link-icon">
                      <Icon name="shield" size={15} />
                    </span>
                    <span className="conn-link-text">
                      <span className="conn-link-title">Permissions</span>
                      <span className="conn-link-desc">Screen, files, terminal and control</span>
                    </span>
                  </button>
                </div>
              </div>

              <div className="settings-subsection">
                <div className="settings-subhead">
                  <h3>MCP servers</h3>
                  <p>
                    Add a custom MCP by hand, or test a server you already run. Local servers run
                    on this computer; remote servers connect over HTTP.
                  </p>
                </div>
                <McpManager compact />
              </div>

              <div className="settings-subsection">
                <div className="settings-subhead">
                  <h3>Composio apps</h3>
                  <p>
                    Connect Gmail, Slack, Notion and more with one Composio key. Sending, posting
                    or deleting always asks you first in a card you can edit.
                  </p>
                </div>
                <div className="settings-embed">
                  <ComposioPanel embedded />
                </div>
              </div>
            </section>
          )}

          {tab === "appearance" && (
            <section className="settings-section">
              <h2>Appearance</h2>
              <p className="settings-lede">
                Choose how Lantas looks. Every option on this page changes the app right away.
              </p>

              <div className="settings-field">
                <span className="field-label">Theme</span>
                <div className="theme-options">
                  {(
                    [
                      { id: "dark", label: "Dark", icon: "moon" },
                      { id: "light", label: "Light", icon: "sun" },
                      { id: "system", label: "System", icon: "monitor" },
                    ] as Array<{ id: ThemeMode; label: string; icon: IconName }>
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className={cx("theme-option", settings.theme === option.id && "is-active")}
                      onClick={() => setSettings({ theme: option.id })}
                      aria-pressed={settings.theme === option.id}
                    >
                      <Icon name={option.icon} size={16} />
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-field">
                <span className="field-label">Accent colour</span>
                <p className="settings-lede compact">
                  Used for icons, the send button and focus rings. Mono keeps them white.
                </p>
                <div className="accent-options" role="radiogroup" aria-label="Accent colour">
                  {ACCENTS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={settings.accent === option.id}
                      className={cx("accent-option", settings.accent === option.id && "is-active")}
                      onClick={() => setSettings({ accent: option.id })}
                      title={option.label}
                    >
                      <span className="accent-swatch" data-swatch={option.id} aria-hidden="true" />
                      <span className="accent-name">{option.label}</span>
                      {settings.accent === option.id && <Icon name="check" size={13} />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-field">
                <span className="field-label">Chat text size</span>
                <div className="segmented">
                  {(
                    [
                      { id: "small", label: "Small" },
                      { id: "default", label: "Default" },
                      { id: "large", label: "Large" },
                    ] as Array<{ id: ChatSize; label: string }>
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className={cx(settings.chatSize === option.id && "is-active")}
                      onClick={() => setSettings({ chatSize: option.id })}
                      aria-pressed={settings.chatSize === option.id}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <span className="field-help">
                  Sets the message text size in threads and in the composer.
                </span>
              </div>

              <ThemeStudio />

              <Toggle
                label="Reduce motion"
                description="No caret blink, no panel transitions, no intro animations."
                checked={settings.reduceMotion}
                onChange={(next) => setSettings({ reduceMotion: next })}
              />
            </section>
          )}

          {tab === "voice" && (
            <VoicePanel onOpenLive={() => setTab("live")} />
          )}

          {tab === "live" && (
            <LiveSettingsPanel onOpenVoice={() => setTab("voice")} onOpenTour={replayTour} />
          )}

          {tab === "studio" && (
            <section className="settings-section">
              <h2>Avatar playground</h2>
              <p className="settings-lede">
                Try every state, swap silhouettes, recolour any mascot, or have your model
                design one from a picture or a short brief.
              </p>
              <AvatarStudio onNavigate={(next) => setTab(next)} />
            </section>
          )}

          {tab === "github" && (
            <section className="settings-section settings-connections">
              <GitHubPanel />
            </section>
          )}

          {tab === "google" && (
            <section className="settings-section settings-connections">
              <GooglePanel />
            </section>
          )}

          {tab === "phone" && <PhonePanel />}

          {tab === "browser" && (
            <section className="settings-section settings-connections">
              <h2>Browser</h2>
              <p className="settings-lede">
                Lantas reads pages with Obscura for speed. Connect the Chrome extension when you
                want it to click around in your own Chrome window too.
              </p>
              <BrowserSettingsPanel />
            </section>
          )}

          {notchSection && <NotchSettings section={notchSection} />}

          {tab === "keybinds" && <KeybindsPanel />}

          {tab === "about" && (
            <section className="settings-section about">
              <div className="about-mark">
                <Mascot size={54} label="Lantas" />
              </div>
              <h2>Lantas</h2>
              <p className="settings-lede">
                A coding agent for the desktop, built around sessions, providers and skills.
              </p>
              <div className="about-rows">
                <div className="kv">
                  <span className="kv-key">Version</span>
                  <span className="kv-val mono">{APP_VERSION}</span>
                </div>
                <div className="kv">
                  <span className="kv-key">Welcome</span>
                  <span className="kv-val">
                    <button type="button" className="text-button" onClick={replayTour}>
                      Replay welcome tour
                    </button>
                  </span>
                </div>
                <div className="kv">
                  <span className="kv-key">Updates</span>
                  <span className="kv-val">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void checkUpdates()}
                      disabled={checkingUpdate}
                    >
                      {checkingUpdate ? "Checking…" : "Check for updates"}
                    </button>
                  </span>
                </div>
                <div className="kv">
                  <span className="kv-key">Runtime</span>
                  <span className="kv-val mono">
                    {inTauri() ? "tauri 2 · webview" : "browser preview"}
                  </span>
                </div>
                <div className="kv">
                  <span className="kv-key">Providers</span>
                  <span className="kv-val mono">{configured.length} configured</span>
                </div>
                <div className="kv">
                  <span className="kv-key">Agent runtime</span>
                  <span className="kv-val mono">
                    {remote.length > 0
                      ? "live model calls"
                      : configured.length > 0
                        ? "local servers only"
                        : "waiting for a provider"}
                  </span>
                </div>
              </div>
              <p className="page-note">
                <strong>Erase everything</strong> removes every trace of Lantas from this
                device: all chats and projects, settings, API keys, MCP servers and provider
                config, the audit log, downloaded local models, cached voice files, Kokoro
                storage, Lantas Live settings, notch bridge files and helper preferences. The app
                then restarts like a fresh install. This cannot be undone.
              </p>
              {!wipeConfirm ? (
                <button
                  type="button"
                  className="danger-button"
                  onClick={() => setWipeConfirm(true)}
                >
                  Erase everything…
                </button>
              ) : (
                <div className="wipe-confirm-card" role="alert">
                  <strong>Erase all Lantas data on this computer?</strong>
                  <p>
                    Chats, keys, settings, models, voice cache and helper data are removed
                    permanently. Lantas restarts with a clean state. Export anything you need
                    before you continue.
                  </p>
                  <div className="wipe-confirm-actions">
                    <button
                      type="button"
                      className="button-quiet"
                      onClick={() => setWipeConfirm(false)}
                      disabled={wiping}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="danger-button"
                      disabled={wiping}
                      onClick={() => {
                        setWiping(true);
                        void clearEverything().then((result) => {
                          if (result.warning) {
                            setWiping(false);
                            notify(result.warning, "error");
                          } else if (!result.native) {
                            notify("All local data erased");
                          }
                        });
                      }}
                    >
                      {wiping ? "Erasing and restarting…" : "Erase everything and restart"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
