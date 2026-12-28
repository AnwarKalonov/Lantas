import { useEffect, useState } from "react";
import type { Showcase, ShowcaseChart, ShowcasePlace } from "../lib/types";
import { notchOpenPath, notchRevealPath, openExternal } from "../lib/native";
import { brandIconForUrl, hostOf, BRAND_LABELS } from "../lib/brands";
import { cx } from "../lib/util";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icons";

interface ShowcaseCardProps {
  showcase: Showcase;
  /** Open a URL inside the Lantas Browser tab. */
  onOpenInBrowser?: (url: string) => void;
  /** Open a URL in the user's default browser. */
  onOpenExternal?: (url: string) => void;
}

/**
 * A card the assistant shows in the thread: files it found (a click reveals
 * the item in Finder), an image, a small bar chart, a website bubble with
 * open buttons, or a map guide with its places.
 */
export function ShowcaseCard({ showcase, onOpenInBrowser, onOpenExternal }: ShowcaseCardProps) {
  const openExternalUrl =
    onOpenExternal ??
    ((url: string) => {
      void openExternal(url, "default").catch(() => {});
    });
  const openBrowserUrl =
    onOpenInBrowser ??
    ((url: string) => {
      // App.tsx handles this event by setting the browser URL and switching to
      // Browser mode. As a last resort, in a plain browser, open a new tab.
      window.dispatchEvent(new CustomEvent("lantas:open-browser", { detail: { url } }));
    });

  if (showcase.kind === "chart" && showcase.chart) {
    return <ChartShowcase showcase={showcase} chart={showcase.chart} />;
  }
  if (showcase.kind === "image") {
    return <ImageShowcase showcase={showcase} />;
  }
  if (showcase.kind === "site" && showcase.site) {
    return (
      <SiteShowcase
        showcase={showcase}
        onOpenInBrowser={openBrowserUrl}
        onOpenExternal={openExternalUrl}
      />
    );
  }
  if (showcase.kind === "map" && showcase.map) {
    return <MapShowcase showcase={showcase} onOpenExternal={openExternalUrl} />;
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

/* ------------------------------------------------------------- files card */

function fileBadge(name: string, kind?: string): { label: string; tone: string } {
  if (kind === "folder") return { label: "DIR", tone: "folder" };
  if (kind === "app") return { label: "APP", tone: "app" };
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "bmp", "tiff"].includes(ext)) {
    return { label: ext.toUpperCase().slice(0, 4), tone: "image" };
  }
  if (["mp4", "mov", "m4v", "webm", "avi", "mkv"].includes(ext)) return { label: "VIDEO", tone: "video" };
  if (["mp3", "wav", "m4a", "aiff", "flac", "ogg"].includes(ext)) return { label: "AUDIO", tone: "audio" };
  if (["pdf"].includes(ext)) return { label: "PDF", tone: "pdf" };
  if (["doc", "docx", "pages", "rtf", "odt"].includes(ext)) return { label: "DOC", tone: "doc" };
  if (["xls", "xlsx", "csv", "numbers", "ods"].includes(ext)) return { label: "SHEET", tone: "sheet" };
  if (["ppt", "pptx", "key", "odp"].includes(ext)) return { label: "SLIDES", tone: "slides" };
  if (["zip", "rar", "7z", "tar", "gz", "dmg", "pkg"].includes(ext)) return { label: ext.toUpperCase().slice(0, 4), tone: "archive" };
  if (["txt", "md", "rtf", "log", "json", "xml", "yml", "yaml"].includes(ext)) return { label: ext.toUpperCase().slice(0, 4), tone: "text" };
  if (["js", "ts", "tsx", "jsx", "py", "rb", "go", "rs", "swift", "java", "c", "cpp", "h", "sh", "html", "css"].includes(ext)) {
    return { label: ext.toUpperCase().slice(0, 4), tone: "code" };
  }
  return { label: ext ? ext.toUpperCase().slice(0, 4) : "FILE", tone: "file" };
}

function FilesShowcase({ showcase }: { showcase: Showcase }) {
  const files = (showcase.files ?? []).slice(0, 24);
  if (!files.length) return null;
  const total = Math.max(showcase.total ?? 0, showcase.files?.length ?? 0, files.length);
  const items = `${total} ${total === 1 ? "item" : "items"}`;
  return (
    <section className="showcase-card is-files" aria-label={showcase.title || items}>
      <header className="showcase-head showcase-finder-head">
        <span className="showcase-head-icon showcase-finder-icon" aria-hidden="true">
          <BrandMark id="finder" size={22} />
        </span>
        <div className="showcase-heading">
          <h3 className="showcase-title showcase-finder-count">{items}</h3>
          <span className="showcase-source">
            {showcase.source
              ? `Found in ${showcase.source}`
              : showcase.title && showcase.title !== items
                ? showcase.title
                : "Files on this Mac"}
          </span>
        </div>
        <span className="showcase-count">Click to show in Finder</span>
      </header>
      <ul className="showcase-files-strip" aria-label={showcase.title || items}>
        {files.map((file) => {
          const badge = fileBadge(file.name, file.kind);
          return (
            <li key={file.path}>
              <button
                type="button"
                className="showcase-tile"
                onClick={() => reveal(file.path)}
                title={`Show ${file.path} in Finder`}
              >
                <span className={cx("showcase-tile-icon", `tone-${badge.tone}`)} aria-hidden="true">
                  {file.kind === "folder" ? (
                    <Icon name="folder" size={26} />
                  ) : (
                    <BrandMark id="file" size={30} />
                  )}
                  <span className="showcase-tile-ext">{badge.label}</span>
                </span>
                <span className="showcase-tile-copy">
                  <span className="showcase-file-name">{file.name}</span>
                  <span className="showcase-file-dir">{file.dir || dirLabel(file.path)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {total > files.length ? (
        <p className="showcase-more">
          Showing {files.length} of {total}. Ask to narrow the search for the rest.
        </p>
      ) : null}
      {showcase.caption ? <p className="showcase-caption showcase-finder-caption">{showcase.caption}</p> : null}
    </section>
  );
}

/* -------------------------------------------------------------- site bubble */

function SiteIcon({ site, host }: { site: Showcase["site"]; host: string }) {
  const [failed, setFailed] = useState(false);
  const known = brandIconForUrl(site?.url || host);
  const custom = (site?.icon || "").trim();
  useEffect(() => setFailed(false), [custom]);
  if (known) {
    return (
      <span className="showcase-site-icon" aria-hidden="true">
        <BrandMark id={known} size={24} />
      </span>
    );
  }
  if (custom && !failed) {
    return (
      <span className="showcase-site-icon" aria-hidden="true">
        <img src={custom} alt="" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className="showcase-site-icon is-generic" aria-hidden="true">
      <BrandMark id="globe" size={22} />
    </span>
  );
}

function SiteShowcase({
  showcase,
  onOpenInBrowser,
  onOpenExternal,
}: {
  showcase: Showcase;
  onOpenInBrowser: (url: string) => void;
  onOpenExternal: (url: string) => void;
}) {
  const site = showcase.site;
  if (!site?.url) return null;
  const host = (site.host || hostOf(site.url) || site.url).replace(/^www\./i, "");
  const known = brandIconForUrl(site.url);
  const title = (site.title || showcase.title || host || "Website").trim();
  const summary = (site.summary || showcase.caption || "").trim();
  const label = known ? BRAND_LABELS[known] : host;
  return (
    <section className={cx("showcase-card", "is-site")} aria-label={`Website: ${title}`}>
      <div className="showcase-site-main">
        <SiteIcon site={site} host={host} />
        <div className="showcase-site-copy">
          <span className="showcase-site-kicker">{label}</span>
          <h3 className="showcase-title">{title}</h3>
          <span className="showcase-site-host">{host}</span>
          {summary ? <p className="showcase-site-summary">{summary}</p> : null}
        </div>
      </div>
      <div className="showcase-site-actions">
        <button
          type="button"
          className="showcase-site-btn is-primary"
          onClick={() => onOpenInBrowser(site.url)}
          title={`Open ${host} in Lantas Browser`}
        >
          <Icon name="compass" size={13} />
          Open in Lantas Browser
        </button>
        <button
          type="button"
          className="showcase-site-btn"
          onClick={() => onOpenExternal(site.url)}
          title={`Open ${host} in your default browser`}
        >
          <Icon name="external" size={13} />
          Default browser
        </button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- map card */

function placeQuery(place: ShowcasePlace): string {
  return [place.name, place.address].filter(Boolean).join(", ");
}

function mapsLink(showcase: Showcase): string {
  const map = showcase.map;
  if (map?.link) return map.link;
  const query = (map?.query || map?.places?.[0] ? placeQuery(map!.places![0]) : showcase.title) || "";
  if (!query) return "https://maps.apple.com/";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    map?.query && map?.places?.length ? `${map.query} ${map.places[0].name}` : query,
  )}`;
}

function MapShowcase({
  showcase,
  onOpenExternal,
}: {
  showcase: Showcase;
  onOpenExternal: (url: string) => void;
}) {
  const map = showcase.map;
  if (!map) return null;
  const places = (map.places ?? []).filter((place) => place && place.name).slice(0, 10);
  const link = mapsLink(showcase);
  const guideUrl = (map.guideUrl || "").trim();
  const title = showcase.title || map.query || "Places";
  return (
    <section className="showcase-card is-map" aria-label={`Map: ${title}`}>
      <header className="showcase-head showcase-map-head">
        <span className="showcase-head-icon showcase-map-icon" aria-hidden="true">
          <BrandMark id="maps" size={22} />
        </span>
        <div className="showcase-heading">
          <h3 className="showcase-title">{title}</h3>
          <span className="showcase-source">
            {[map.mode ? `${map.mode}` : "", places.length ? `${places.length} ${places.length === 1 ? "place" : "places"}` : map.query || "Open in Maps"]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <button
          type="button"
          className="showcase-site-btn is-primary is-compact"
          onClick={() => onOpenExternal(link)}
          title="Open these places in Maps"
        >
          <Icon name="external" size={12} />
          Open in Maps
        </button>
      </header>
      {places.length > 0 ? (
        <ol className="showcase-places">
          {places.map((place, index) => {
            const href = place.url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(place))}`;
            return (
              <li key={`${place.name}-${index}`} className="showcase-place">
                <span className="showcase-place-pin" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="showcase-place-copy">
                  <span className="showcase-place-name">{place.name}</span>
                  {place.address ? <span className="showcase-place-addr">{place.address}</span> : null}
                  {place.note ? <span className="showcase-place-note">{place.note}</span> : null}
                </span>
                <button
                  type="button"
                  className="showcase-place-open"
                  onClick={() => onOpenExternal(href)}
                  title={`Open ${place.name} in Maps`}
                  aria-label={`Open ${place.name} in Maps`}
                >
                  <Icon name="external" size={12} />
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
      {guideUrl ? (
        <div className="showcase-map-foot">
          <button
            type="button"
            className="showcase-site-btn"
            onClick={() => onOpenExternal(guideUrl)}
            title="Open the guide"
          >
            <Icon name="link" size={12} />
            {map.guideTitle || "Open guide"}
          </button>
        </div>
      ) : null}
      {showcase.caption ? <p className="showcase-caption">{showcase.caption}</p> : null}
    </section>
  );
}

/* ----------------------------------------------------------- image & chart */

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
