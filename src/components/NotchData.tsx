import type { CSSProperties, ReactNode } from "react";
import type { NotchStats, NotchSystemInfo } from "../lib/native";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

interface NotchDataProps {
  stats: NotchStats | null;
  system: NotchSystemInfo | null;
  cpuHistory: number[];
  volume: number | null;
  onVolume: (value: number) => void;
}

export function NotchData({ stats, system, cpuHistory, volume, onVolume }: NotchDataProps) {
  const memoryPercent =
    stats?.memoryTotal ? Math.min(100, (stats.memoryUsed / stats.memoryTotal) * 100) : 0;
  const diskPercent =
    stats?.diskTotal ? Math.min(100, (stats.diskUsed / stats.diskTotal) * 100) : 0;
  const battery = stats?.battery;

  return (
    <div className="nn-data">
      <header className="nn-pane-bar">
        <span className="nn-pane-title">
          <Icon name="chart" size={12} /> This Mac
        </span>
        <span className="nn-pane-badge">Live</span>
      </header>

      <div className="nn-machine">
        <strong>{system?.name || system?.model || "This Mac"}</strong>
        <span>
          {[system?.model, system?.chip, system?.os].filter(Boolean).join(" · ") ||
            "Reading this Mac…"}
        </span>
        {system && system.uptime > 0 && (
          <span className="nn-machine-uptime">
            Up {Math.floor(system.uptime / 86400)}d{" "}
            {Math.floor((system.uptime % 86400) / 3600)}h{" "}
            {Math.floor((system.uptime % 3600) / 60)}m
          </span>
        )}
      </div>

      <div className="nn-stat-grid">
        <StatCard
          icon="battery"
          label="Battery"
          value={battery != null ? `${battery}%` : "—"}
          note={battery == null ? "Desktop" : stats?.charging ? "Charging" : "On battery"}
          percent={battery ?? 0}
          tone={battery != null && battery <= 20 && !stats?.charging ? "red" : stats?.charging ? "green" : "neutral"}
          trailing={stats?.charging ? <Icon name="bolt" size={12} /> : undefined}
        />
        <StatCard
          icon="cpu"
          label="Memory"
          value={stats?.memoryTotal ? formatBytes(stats.memoryUsed) : "—"}
          note={stats?.memoryTotal ? `of ${formatBytes(stats.memoryTotal)}` : "—"}
          percent={memoryPercent}
          trailing={<span className="nn-stat-percent">{Math.round(memoryPercent)}%</span>}
        />
        <StatCard
          icon="chart"
          label="CPU"
          value={stats ? `${stats.cpu.toFixed(0)}%` : "—"}
          note={stats ? `${stats.cores} cores` : "—"}
          percent={stats?.cpu ?? 0}
          trailing={<span className="nn-stat-percent">{stats?.cores ?? "—"}</span>}
        />
        <StatCard
          icon="archive"
          label="Storage"
          value={stats?.diskTotal ? formatBytes(stats.diskUsed) : "—"}
          note={stats?.diskTotal ? `${formatBytes(stats.diskTotal - stats.diskUsed)} free` : "—"}
          percent={diskPercent}
          trailing={<span className="nn-stat-percent">{Math.round(diskPercent)}%</span>}
        />
      </div>

      <section className="nn-volume-card">
        <div className="nn-volume-head">
          <span>
            <Icon name={volume === 0 ? "volumeOff" : "volume"} size={14} /> Output volume
          </span>
          <span>{volume == null ? "Desktop only" : `${volume}%`}</span>
        </div>
        <div className="nn-volume-row">
          <button
            type="button"
            className="nn-icon-btn is-quiet"
            onClick={() => onVolume(volume === 0 ? 50 : 0)}
            aria-label={volume === 0 ? "Unmute" : "Mute"}
            disabled={volume == null}
          >
            <Icon name={volume === 0 ? "volumeOff" : "volume"} size={13} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={volume ?? 0}
            onChange={(event) => onVolume(Number(event.target.value))}
            disabled={volume == null}
            aria-label="Output volume"
            style={{ "--value": `${volume ?? 0}%` } as CSSProperties}
          />
          <span className="nn-volume-value">{volume == null ? "—" : `${volume}%`}</span>
        </div>
      </section>

      <section className="nn-spark-card">
        <div className="nn-spark-head">
          <span>
            <Icon name="chart" size={12} /> CPU over time
          </span>
          <span>Last few minutes</span>
        </div>
        <div className="nn-spark" aria-hidden="true">
          {cpuHistory.length === 0 ? (
            <span className="nn-spark-wait">Waiting for a sample…</span>
          ) : (
            cpuHistory.map((value, index) => (
              <span
                key={index}
                className="nn-spark-bar"
                style={{
                  height: `${Math.max(6, Math.min(100, value))}%`,
                  opacity: 0.28 + Math.min(0.72, value / 100),
                }}
              />
            ))
          )}
        </div>
        <div className="nn-spark-scale">
          <span>0%</span>
          <span>100%</span>
        </div>
      </section>

    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  note,
  percent,
  tone = "neutral",
  trailing,
}: {
  icon: "battery" | "cpu" | "chart" | "archive";
  label: string;
  value: string;
  note: string;
  percent: number;
  tone?: "neutral" | "green" | "red";
  trailing?: ReactNode;
}) {
  return (
    <div className={cx("nn-stat", `is-${tone}`)}>
      <div className="nn-stat-head">
        <span>
          <Icon name={icon} size={12} /> {label}
        </span>
        {trailing}
      </div>
      <strong className="nn-stat-value">{value}</strong>
      <div className="nn-stat-track">
        <span style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
      </div>
      <span className="nn-stat-note">{note}</span>
    </div>
  );
}

function formatBytes(value: number): string {
  if (!value) return "—";
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
}
