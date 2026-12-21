import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../lib/store";
import { inTauri } from "../lib/native";
import { syncLiveConfig } from "../lib/liveSync";
import {
  LOCAL_CATALOG,
  contextForModel,
  deleteLocalModel,
  downloadLocalModel,
  fitFor,
  formatBytesShort,
  formatGb,
  getEngineStats,
  getEngineStatus,
  getHardware,
  installEngine,
  listLocalModels,
  onLocalModelProgress,
  modelBudgetGb,
  recommendedModels,
  startLocalModel,
  stopLocalModel,
  type DownloadProgress,
  type EngineStats,
  type EngineStatus,
  type HardwareInfo,
  type LocalCatalogModel,
  type LocalModelFile,
} from "../lib/localModels";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "just started";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function formatMemory(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return "—";
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`;
}

/**
 * Lantas Local: shows what this computer can run, downloads a model in one
 * click, runs it with llama.cpp and keeps the app's model list in sync.
 */
export function LocalModelsPanel({ onOpenProviders }: { onOpenProviders?: () => void }) {
  const { state, setSettings, updateProvider, notify } = useStore();
  const [hardware, setHardware] = useState<HardwareInfo | null>(null);
  const [files, setFiles] = useState<LocalModelFile[]>([]);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [stats, setStats] = useState<EngineStats | null>(null);
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "fits" | "coding" | "reasoning">("all");
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (!inTauri()) return;
    try {
      const [nextEngine, nextFiles] = await Promise.all([getEngineStatus(), listLocalModels()]);
      if (!mounted.current) return;
      setEngine(nextEngine);
      setFiles(nextFiles);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (inTauri()) {
      void getHardware()
        .then((info) => mounted.current && setHardware(info))
        .catch(() => undefined);
      void refresh();
    }
    let unlisten: (() => void) | null = null;
    void onLocalModelProgress((event) => {
      if (!mounted.current) return;
      setProgress((current) => ({ ...current, [event.id]: event }));
      if (event.done && !event.error) {
        window.setTimeout(() => void refresh(), 250);
      }
    }).then((stop) => {
      unlisten = stop;
    });
    return () => {
      mounted.current = false;
      unlisten?.();
    };
  }, [refresh]);

  // Live performance while a model runs: tokens/s, memory, CPU and KV cache.
  const engineRunning = Boolean(engine?.running);
  useEffect(() => {
    if (!inTauri() || !engineRunning) {
      setStats(null);
      return;
    }
    let cancelled = false;
    const tick = () => {
      void getEngineStats()
        .then((next) => {
          if (!cancelled) setStats(next);
        })
        .catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [engineRunning, engine?.model]);

  // Keep the Lantas Local provider's model list equal to what is installed,
  // so every model picker in the app shows the same local models.
  const installedKey = files.map((file) => file.filename).sort().join("|");
  useEffect(() => {
    if (!inTauri()) return;
    const current = state.settings.providers.lantas;
    const nextModels = files.map((file) => file.filename).sort();
    const same =
      current.models.length === nextModels.length &&
      current.models.every((model, index) => model === nextModels[index]);
    if (same && current.enabled) return;
    updateProvider("lantas", { models: nextModels, enabled: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installedKey]);

  const fileByName = useMemo(() => {
    const map = new Map<string, LocalModelFile>();
    for (const file of files) map.set(file.filename.toLowerCase(), file);
    return map;
  }, [files]);

  const installed = (model: LocalCatalogModel) => fileByName.get(model.filename.toLowerCase());
  const recommended = useMemo(() => recommendedModels(hardware), [hardware]);

  const shown = useMemo(() => {
    let list = LOCAL_CATALOG;
    if (filter === "fits") {
      list = list.filter((model) => {
        const fit = fitFor(model, hardware);
        return fit.level === "great" || fit.level === "fits";
      });
    } else if (filter === "coding") {
      list = list.filter((model) => model.tags.includes("coding") || /coder|deepseek|phi/i.test(model.name));
    } else if (filter === "reasoning") {
      list = list.filter((model) => model.tags.includes("reasoning") || /r1|phi|gemma/i.test(model.name));
    }
    return [...list].sort((a, b) => fitFor(a, hardware).neededGb - fitFor(b, hardware).neededGb);
  }, [filter, hardware]);

  const download = async (model: LocalCatalogModel) => {
    if (!inTauri()) {
      notify("Local models download in the Lantas desktop app");
      return;
    }
    setError(null);
    setNotice(null);
    setBusy(model.id);
    try {
      await downloadLocalModel(model.id, model.url, model.filename);
      await refresh();
      setNotice(`${model.name} is ready. Press Run to start it.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const remove = async (model: LocalCatalogModel) => {
    const file = installed(model);
    if (!file) return;
    setError(null);
    setNotice(null);
    setBusy(model.id);
    try {
      await deleteLocalModel(file.filename);
      await refresh();
      setNotice(`${model.name} was deleted from this Mac.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const run = async (filename: string) => {
    if (!inTauri()) return;
    setError(null);
    setNotice(null);
    setStarting(filename);
    try {
      const status = await startLocalModel(filename, contextForModel(filename));
      setEngine(status);
      const nextSettings = {
        ...state.settings,
        defaultProvider: "lantas" as const,
        defaultModel: filename,
        providers: {
          ...state.settings.providers,
          lantas: {
            ...state.settings.providers.lantas,
            enabled: true,
            baseUrl: "http://127.0.0.1:1337/v1",
            models: Array.from(new Set([...state.settings.providers.lantas.models, filename])),
          },
        },
      };
      setSettings({ defaultProvider: "lantas", defaultModel: filename });
      void syncLiveConfig(nextSettings, { provider: "lantas", model: filename });
      notify(`${filename.replace(/\.gguf$/i, "")} is running locally`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setStarting(null);
    }
  };

  const stop = async () => {
    if (!inTauri()) return;
    setStarting("__stop__");
    try {
      await stopLocalModel();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setStarting(null);
    }
  };

  const install = async () => {
    if (!inTauri()) return;
    setError(null);
    setNotice(null);
    setBusy("__engine__");
    try {
      const message = await installEngine();
      setNotice(message);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const useInLantas = (filename: string) => {
    const nextSettings = {
      ...state.settings,
      defaultProvider: "lantas" as const,
      defaultModel: filename,
      providers: {
        ...state.settings.providers,
        lantas: {
          ...state.settings.providers.lantas,
          enabled: true,
          baseUrl: "http://127.0.0.1:1337/v1",
          models: Array.from(new Set([...state.settings.providers.lantas.models, filename])),
        },
      },
    };
    setSettings({ defaultProvider: "lantas", defaultModel: filename });
    void syncLiveConfig(nextSettings, { provider: "lantas", model: filename });
    notify(`Lantas now uses ${filename.replace(/\.gguf$/i, "")}`);
  };

  const renderCard = (model: LocalCatalogModel, compact = false) => {
    const fit = fitFor(model, hardware);
    const file = installed(model);
    const live = progress[model.id];
    const downloading = Boolean(live && !live.done && !live.error);
    const active = Boolean(engine?.running && engine.model === file?.filename);
    const isBusy = busy === model.id || downloading;
    return (
      <article
        key={compact ? `rec-${model.id}` : model.id}
        className={cx("local-model-card", active && "is-running", file && "is-installed", compact && "is-compact")}
      >
        <header className="local-model-head">
          <div>
            <div className="local-model-title">
              <strong>{model.name}</strong>
              {recommended.some((entry) => entry.id === model.id) && (
                <span className="local-badge is-recommend">
                  <Icon name="sparkle" size={10} /> Best for this Mac
                </span>
              )}
              {active && <span className="local-badge is-live">Running</span>}
            </div>
            <span className="local-model-sub">
              {model.family} · {model.params} · {formatGb(model.sizeGb)} · {model.context} context · Q4_K_M
            </span>
          </div>
          <span className={cx("local-fit", `is-${fit.level}`)}>
            {fit.label}
            {fit.tokensPerSecond > 0 && fit.level !== "unknown" ? ` · ~${fit.tokensPerSecond} tok/s` : ""}
          </span>
        </header>
        <p className="local-model-copy">{model.description}</p>
        <div className="local-model-tags">
          {model.tags.map((tag) => (
            <span key={tag} className="local-chip">
              {tag}
            </span>
          ))}
          <span className="local-chip is-plain">Needs ~{fit.neededGb.toFixed(1)} GB</span>
        </div>
        {live && !live.done && (
          <div className="local-progress" aria-label={`Downloading ${model.name}`}>
            <div className="local-progress-track">
              <span style={{ width: `${Math.max(2, Math.min(100, live.percent))}%` }} />
            </div>
            <span className="local-progress-text">
              {formatBytesShort(live.received)}
              {live.total > 0 ? ` of ${formatBytesShort(live.total)}` : ""} · {Math.round(live.percent)}%
            </span>
          </div>
        )}
        {live?.error && <div className="local-error-inline">{live.error}</div>}
        <div className="local-model-actions">
          {file ? (
            <>
              {active ? (
                <button
                  type="button"
                  className="button-quiet local-btn"
                  onClick={() => void stop()}
                  disabled={starting !== null}
                >
                  <Icon name="stop" size={12} /> {starting === "__stop__" ? "Stopping…" : "Stop"}
                </button>
              ) : (
                <button
                  type="button"
                  className="button-primary small local-btn"
                  onClick={() => void run(file.filename)}
                  disabled={starting !== null || !engine?.installed}
                  title={!engine?.installed ? "Install the engine first" : "Start this model"}
                >
                  <Icon name="play" size={12} /> {starting === file.filename ? "Starting…" : "Run"}
                </button>
              )}
              <button
                type="button"
                className="button-quiet local-btn"
                onClick={() => useInLantas(file.filename)}
                disabled={!active}
                title={active ? "Use this model in every Lantas chat and Lantas Live" : "Run the model first"}
              >
                <Icon name="check" size={12} /> Use in Lantas
              </button>
              <button
                type="button"
                className="button-quiet local-btn is-danger"
                onClick={() => void remove(model)}
                disabled={isBusy}
              >
                <Icon name="trash" size={12} /> Delete
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button-primary small local-btn"
              onClick={() => void download(model)}
              disabled={isBusy}
            >
              <Icon name={downloading ? "loader" : "download"} size={12} className={downloading ? "spin" : undefined} />
              {downloading ? "Downloading…" : isBusy ? "Starting…" : `Download · ${formatGb(model.sizeGb)}`}
            </button>
          )}
          {file && <span className="local-installed-note">Installed · {formatBytesShort(file.size)}</span>}
        </div>
      </article>
    );
  };

  return (
    <section className="settings-section local-models-panel">
      <header className="settings-head">
        <div>
          <h2>Local models</h2>
          <p className="settings-lede">
            Run an AI model on this Mac with no key and no cloud. Lantas checks your hardware, shows
            which models fit and how fast they should feel, then downloads and runs them with
            llama.cpp. Everything stays in <code>~/.lantas/models</code> and you can delete a model
            at any time.
          </p>
        </div>
        <button
          type="button"
          className="button-quiet"
          onClick={() => void refresh()}
          disabled={!inTauri()}
        >
          <Icon name="refresh" size={12} /> Refresh
        </button>
      </header>

      {!inTauri() && (
        <div className="notice">
          <Icon name="alert" size={14} />
          <span>This is the browser preview. Downloads and running a model work in the desktop app.</span>
        </div>
      )}

      <div className="local-hardware-card">
        <div className="local-hardware-main">
          <span className="local-hardware-label">This computer</span>
          {hardware ? (
            <strong>
              {hardware.cpu} · {hardware.cores} cores · {formatGb(hardware.ramGb)} memory
            </strong>
          ) : (
            <strong>{inTauri() ? "Reading hardware…" : "Hardware is read in the desktop app"}</strong>
          )}
          {hardware && (
            <span className="local-hardware-sub">
              {hardware.appleSilicon ? "Apple Silicon · unified memory" : hardware.gpu} ·{" "}
              {formatGb(hardware.vramGb || hardware.ramGb)} available to models · up to{" "}
              {formatGb(modelBudgetGb(hardware))} model budget
            </span>
          )}
        </div>
        <div className="local-engine-box">
          <div className="local-engine-row">
            <span className={cx("local-engine-dot", engine?.installed && "is-ready", engine?.running && "is-live")} />
            <span>
              {engine?.installed ? (engine.running ? engine.message : "llama.cpp engine ready") : "llama.cpp engine not installed"}
            </span>
          </div>
          {engine?.installed ? (
            <code className="local-engine-path">{engine.path}</code>
          ) : (
            <button
              type="button"
              className="button-primary small"
              onClick={() => void install()}
              disabled={busy === "__engine__" || !inTauri()}
            >
              <Icon name={busy === "__engine__" ? "loader" : "download"} size={12} className={busy === "__engine__" ? "spin" : undefined} />
              {busy === "__engine__" ? "Installing…" : "Install engine"}
            </button>
          )}
        </div>
      </div>

      {engine?.running && (
        <div className="local-live-card" aria-live="polite">
          <div className="local-live-head">
            <div className="local-live-title">
              <span className="local-live-dot" aria-hidden="true" />
              <strong>Live performance</strong>
              <span className="local-live-model" title={engine.model}>
                {engine.model}
              </span>
            </div>
            <span className="local-live-uptime">
              {hardware?.appleSilicon
                ? "Apple GPU (Metal) + CPU"
                : hardware?.gpu || "GPU / CPU"}{" "}
              · up {formatUptime(stats?.uptimeSec ?? 0)}
            </span>
          </div>
          <div className="local-live-grid">
            <div className="local-live-stat">
              <span className="local-live-label">Generation speed</span>
              <strong>
                {stats?.metrics
                  ? stats.tokensPerSecond > 0
                    ? `${stats.tokensPerSecond.toFixed(1)} tok/s`
                    : "Idle"
                  : "Reading…"}
              </strong>
              <span className="local-live-sub">Tokens written per second</span>
            </div>
            <div className="local-live-stat">
              <span className="local-live-label">Prompt speed</span>
              <strong>
                {stats?.metrics && stats.promptTokensPerSecond > 0
                  ? `${Math.round(stats.promptTokensPerSecond)} tok/s`
                  : "—"}
              </strong>
              <span className="local-live-sub">Reading speed for your message</span>
            </div>
            <div className="local-live-stat">
              <span className="local-live-label">Memory</span>
              <strong>{formatMemory(stats?.memoryMb ?? 0)}</strong>
              <span className="local-live-sub">RAM used by the model</span>
            </div>
            <div className="local-live-stat">
              <span className="local-live-label">CPU</span>
              <strong>
                {stats?.running ? `${Math.round(stats.cpuPercent)}%` : "—"}
              </strong>
              <span className="local-live-sub">
                {hardware ? `${hardware.cores} cores · power follows load` : "Processor load"}
              </span>
            </div>
            <div className="local-live-stat">
              <span className="local-live-label">Context cache</span>
              <strong>{stats?.metrics ? `${Math.round(stats.kvCacheUsage * 100)}%` : "—"}</strong>
              <span className="local-live-sub">KV cache in use</span>
            </div>
            <div className="local-live-stat">
              <span className="local-live-label">Requests</span>
              <strong>{stats?.running ? `${Math.round(stats.requestsProcessing)} active` : "—"}</strong>
              <span className="local-live-sub">
                {stats && stats.requestsDeferred > 0
                  ? `${Math.round(stats.requestsDeferred)} waiting`
                  : "No queue"}
              </span>
            </div>
          </div>
          {stats?.running && !stats.metrics && (
            <p className="local-live-note">
              The engine has not reported speed figures yet. They appear after the next reply.
            </p>
          )}
        </div>
      )}

      {notice && (
        <div className="local-notice">
          <Icon name="check" size={13} /> {notice}
        </div>
      )}
      {error && (
        <div className="local-error">
          <Icon name="alert" size={14} />
          <span>{error}</span>
        </div>
      )}

      <div className="local-section-head">
        <div>
          <h3>Best for this Mac</h3>
          <p>Chosen from your memory and chip. Fast enough to use every day.</p>
        </div>
      </div>
      <div className="local-recommend-grid">
        {recommended.length > 0 ? (
          recommended.map((model) => renderCard(model, true))
        ) : (
          <p className="local-empty">Hardware is read in the desktop app.</p>
        )}
      </div>

      {files.length > 0 && (
        <>
          <div className="local-section-head">
            <div>
              <h3>On this Mac</h3>
              <p>Saved in ~/.lantas/models. Delete a model to free its space at once.</p>
            </div>
          </div>
          <div className="local-installed-list">
            {files.map((file) => {
              const known = LOCAL_CATALOG.find(
                (model) => model.filename.toLowerCase() === file.filename.toLowerCase(),
              );
              return (
                <div key={file.filename} className={cx("local-installed-row", file.running && "is-running")}>
                  <div className="local-installed-info">
                    <span className={cx("local-installed-dot", file.running && "is-live")} />
                    <div>
                      <strong>{known?.name ?? file.name}</strong>
                      <span>
                        {formatBytesShort(file.size)} · {file.filename}
                      </span>
                    </div>
                  </div>
                  <div className="local-installed-actions">
                    {file.running ? (
                      <button type="button" className="button-quiet" onClick={() => void stop()} disabled={starting !== null}>
                        <Icon name="stop" size={11} /> Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button-quiet"
                        onClick={() => void run(file.filename)}
                        disabled={starting !== null || !engine?.installed}
                      >
                        <Icon name="play" size={11} /> {starting === file.filename ? "Starting…" : "Run"}
                      </button>
                    )}
                    {file.running && (
                      <button type="button" className="button-quiet" onClick={() => useInLantas(file.filename)}>
                        <Icon name="check" size={11} /> Use in Lantas
                      </button>
                    )}
                    <button
                      type="button"
                      className="button-quiet is-danger"
                      onClick={async () => {
                        setBusy(`delete-${file.filename}`);
                        try {
                          await deleteLocalModel(file.filename);
                          await refresh();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : String(err));
                        } finally {
                          if (mounted.current) setBusy(null);
                        }
                      }}
                      disabled={Boolean(busy)}
                    >
                      <Icon name="trash" size={11} /> Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <div className="local-section-head">
        <div>
          <h3>All models</h3>
          <p>Quantized to Q4_K_M for a good balance of size and quality. Sizes are the download size.</p>
        </div>
      </div>
      <div className="local-filter-row" role="tablist" aria-label="Model filter">
        {(
          [
            ["all", "All models"],
            ["fits", "Fits this Mac"],
            ["coding", "Coding"],
            ["reasoning", "Reasoning"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={cx("chip", filter === id && "is-active")}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="local-catalog-grid">{shown.map((model) => renderCard(model))}</div>

      <p className="page-note local-footnote">
        Models come from Hugging Face (GGUF format). Lantas Local starts llama-server on
        127.0.0.1:1337 only while a model is running. The model picker and Lantas Live use the
        same selected model. <button type="button" className="text-button" onClick={onOpenProviders}>See providers</button>
      </p>
    </section>
  );
}
