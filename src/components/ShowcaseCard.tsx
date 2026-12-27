import type { Showcase, ShowcaseChart } from "../lib/types";
import { notchOpenPath, notchRevealPath } from "../lib/native";
import { cx } from "../lib/util";
import { Icon } from "./Icons";

/**
 * A card the assistant shows in the thread: files it found (a click reveals
 * the item in Finder), an image, or a small bar chart.
 */
export function ShowcaseCard({ showcase }: { showcase: Showcase }) {
  if (showcase.kind === "chart" && showcase.chart) {
    return <ChartShowcase showcase={showcase} chart={showcase.chart} />;
  }
  if (showcase.kind === "image") {
    return <ImageShowcase showcase={showcase} />;
  }
  if (showcase.kind === "files") {
    return <FilesShowcase showcase={showcase} />;
  }
  return null;
}

/** Opens Finder on the item, or opens the item itself when it cannot be revealed. */
function reveal(path: string) {
  void (async () => {
    const ok = await notchRevealPath(path).catch(() => false);
    if (!ok) await notchOpenPath(path).catch(() => false);
  })();
}

function dirLabel(path: string | undefined): string {
  if (!path) return "";
  const parts = path.split("/").filter(Boolean);
  if (parts.length <= 1) return "/";
  const dir = `/${parts.slice(0, -1).join("/")}`;
  return dir.replace(/^\/Users\/[^/]+/, "~");
}

function FilesShowcase({ showcase }: { showcase: Showcase }) {
  const files = (showcase.files ?? []).slice(0, 12);
  if (!files.length) return null;
  const more = (showcase.files?.length ?? 0) - files.length;
  return (
    <section className="showcase-card is-files" aria-label={showcase.title}>
      <header className="showcase-head">
        <span className="showcase-head-icon" aria-hidden="true">
          <Icon name="folder" size={14} />
        </span>
        <div className="showcase-heading">
          <h3 className="showcase-title">{showcase.title}</h3>
          {showcase.source ? <span className="showcase-source">Found in {showcase.source}</span> : null}
        </div>
        <span className="showcase-count">
          {files.length} {files.length === 1 ? "item" : "items"}
        </span>
      </header>
      <ul className="showcase-files">
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className="showcase-file"
              onClick={() => reveal(file.path)}
              title={`Show ${file.path} in Finder`}
            >
              <span className="showcase-file-icon" aria-hidden="true">
                <Icon name={file.kind === "folder" ? "folder" : "file"} size={15} />
              </span>
              <span className="showcase-file-copy">
                <span className="showcase-file-name">{file.name}</span>
                <span className="showcase-file-dir">{file.dir || dirLabel(file.path)}</span>
              </span>
              <span className="showcase-file-open" aria-hidden="true">
                Reveal
                <Icon name="chevronRight" size={11} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="showcase-more">and {more} more</p> : null}
    </section>
  );
}

function ImageShowcase({ showcase }: { showcase: Showcase }) {
  const src = String(showcase.src ?? "").trim();
  const path = showcase.files?.[0]?.path;
  const canShow = /^(data:|https?:|blob:)/i.test(src);
  const open = () => {
    if (path) reveal(path);
  };
  return (
    <section className="showcase-card is-image" aria-label={showcase.title}>
      <header className="showcase-head">
        <span className="showcase-head-icon" aria-hidden="true">
          <Icon name="camera" size={14} />
        </span>
        <div className="showcase-heading">
          <h3 className="showcase-title">{showcase.title}</h3>
          {showcase.source ? <span className="showcase-source">From {showcase.source}</span> : null}
        </div>
      </header>
      {canShow ? (
        <button
          type="button"
          className={cx("showcase-figure", !path && "is-static")}
          onClick={open}
          disabled={!path}
          title={path ? "Show this image in Finder" : showcase.title}
        >
          <img src={src} alt={showcase.caption || showcase.title} loading="lazy" />
        </button>
      ) : (
        <button
          type="button"
          className="showcase-figure is-file"
          onClick={open}
          disabled={!path}
          title={path ? `Show ${path} in Finder` : showcase.title}
        >
          <Icon name="file" size={22} />
          <span>{path ? path.split("/").pop() : "Image"}</span>
          {path ? <small>Click to show in Finder</small> : null}
        </button>
      )}
      {showcase.caption ? <p className="showcase-caption">{showcase.caption}</p> : null}
    </section>
  );
}

function numberLabel(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Number.isInteger(value)) return value.toLocaleString();
  const abs = Math.abs(value);
  return value.toFixed(abs < 10 ? 1 : 0);
}

function ChartShowcase({ showcase, chart }: { showcase: Showcase; chart: ShowcaseChart }) {
  const data = (chart.data ?? []).filter((item) => item && Number.isFinite(item.value)).slice(0, 16);
  if (!data.length) return null;
  const W = 480;
  const padX = 8;
  const top = 24;
  const plotH = 118;
  const labelH = 26;
  const H = top + plotH + labelH;
  const max = Math.max(0, ...data.map((item) => item.value));
  const min = Math.min(0, ...data.map((item) => item.value));
  const span = max - min || 1;
  const gap = data.length > 10 ? 5 : 9;
  const barW = Math.max(6, (W - padX * 2 - gap * (data.length - 1)) / data.length);
  const zeroY = top + (max / span) * plotH;
  const yOf = (value: number) => top + ((max - value) / span) * plotH;
  const labelEvery = data.length > 8 ? Math.ceil(data.length / 8) : 1;
  const unit = (chart.unit ?? showcase.source ?? "").trim();

  return (
    <section className="showcase-card is-chart" aria-label={chart.title || showcase.title}>
      <header className="showcase-head">
        <span className="showcase-head-icon" aria-hidden="true">
          <Icon name="chart" size={14} />
        </span>
        <div className="showcase-heading">
          <h3 className="showcase-title">{chart.title || showcase.title}</h3>
          {unit ? <span className="showcase-source">{unit}</span> : null}
        </div>
      </header>
      <div className="showcase-chart" role="img" aria-label={`${chart.title || showcase.title}: ${data.map((item) => `${item.label} ${item.value}${unit ? ` ${unit}` : ""}`).join(", ")}`}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="showcase-chart-svg">
          <line x1={padX} x2={W - padX} y1={zeroY} y2={zeroY} className="showcase-axis" />
          {data.map((item, index) => {
            const x = padX + index * (barW + gap);
            const valueY = yOf(item.value);
            const negative = item.value < 0;
            const height = Math.max(2, Math.abs(valueY - zeroY));
            const barY = negative ? zeroY : zeroY - height;
            const valueTextY = negative
              ? Math.min(top + plotH + 12, barY + height + 12)
              : Math.max(12, barY - 6);
            const showLabel = index % labelEvery === 0 || index === data.length - 1;
            const short = item.label.length > 10 ? `${item.label.slice(0, 9)}…` : item.label;
            return (
              <g key={`${item.label}-${index}`}>
                <rect
                  x={x}
                  y={barY}
                  width={barW}
                  height={height}
                  rx={Math.min(5, barW / 2)}
                  className={cx("showcase-bar", negative && "is-negative")}
                >
                  <title>{`${item.label}: ${numberLabel(item.value)}${unit ? ` ${unit}` : ""}`}</title>
                </rect>
                <text
                  x={x + barW / 2}
                  y={valueTextY}
                  textAnchor="middle"
                  className="showcase-bar-value"
                >
                  {numberLabel(item.value)}
                </text>
                {showLabel ? (
                  <text
                    x={x + barW / 2}
                    y={H - 7}
                    textAnchor="middle"
                    className="showcase-bar-label"
                  >
                    {short}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
