import { useEffect, useState } from "react";
import type { Showcase, ShowcaseChart, ShowcasePlace, ShowcaseSite } from "../lib/types";
import { elLastError, openLocalPath, openExternal } from "../lib/native";
import { brandIconForUrl, hostOf } from "../lib/brands";
import { cx } from "../lib/util";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icons";
import "../styles-cards.css";

interface ShowcaseCardProps {
  showcase: Showcase;
  /** Open a URL inside the Lantas Browser tab. */
  onOpenInBrowser?: (url: string) => void;
  /** Open a URL in the user's default browser. */
  onOpenExternal?: (url: string) => void;
}

/**
 * A card the assistant shows in the thread, the way Gemini shows what it is
 * working with: a recommended website as a clickable link card with a live
 * preview picture, a small map with places, an image in a frame, a compact
 * file strip or a chart. Nothing here opens the side panel.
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

/** Cleans a card path: quotes, stray spaces and `file://` URLs become a plain path. */
function cleanLocalPath(raw: string): string {
  let value = String(raw ?? "").trim().replace(/^["']+|["']+$/g, "");
  if (/^file:\/\//i.test(value)) {
    try {
      value = decodeURIComponent(new URL(value).pathname);
    } catch {
      value = value.replace(/^file:\/\/(localhost)?/i, "");
      try {
        value = decodeURIComponent(value);
      } catch {
        /* keep the raw value */
      }
    }
  }
  return value;
}

/** Opens a file with its default app, or a folder in Finder. */
async function openLocal(path: string): Promise<string> {
  const target = cleanLocalPath(path);
  if (!target) return "No file or folder was given.";
  const ok = await openLocalPath(target).catch(() => false);
  return ok ? "" : elLastError() || "macOS could not open that item.";
}

/** Shows the item selected in Finder, or opens it when it cannot be revealed. */
async function reveal(path: string): Promise<string> {
  const target = cleanLocalPath(path);
  if (!target) return "No file or folder was given.";
  const shown = await openLocalPath(target, { reveal: true }).catch(() => false);
  if (shown) return "";
  const opened = await openLocalPath(target).catch(() => false);
  return opened ? "" : elLastError() || "Finder could not show that item.";
}

function dirLabel(path: string | undefined): string {
  if (!path) return "";
  const parts = path.split("/").filter(Boolean);
  if (parts.length <= 1) return "/";
  const dir = `/${parts.slice(0, -1).join("/")}`;
  return dir.replace(/^\/Users\/[^/]+/, "~");
}

/* ------------------------------------------------------------- files card */

function fileExt(name: string, kind?: string): string {
  if (kind === "folder") return "DIR";
  if (kind === "app") return "APP";
  const ext = (name.split(".").pop() || "").toLowerCase();
  return ext ? ext.toUpperCase().slice(0, 4) : "FILE";
}

function FilesShowcase({ showcase }: { showcase: Showcase }) {
  const [failed, setFailed] = useState("");
  const files = (showcase.files ?? []).slice(0, 12);
  if (!files.length) return null;
  const total = Math.max(showcase.total ?? 0, showcase.files?.length ?? 0, files.length);
  const items = `${total} ${total === 1 ? "item" : "items"}`;
  return (
    <section className="lc-card is-files" aria-label={showcase.title || items}>
      <header className="lc-files-head">
        <span className="lc-files-icon" aria-hidden="true">
          <BrandMark id="finder" size={20} />
        </span>
        <div className="lc-map-head-copy">
          <h3 className="lc-card-title">{items}</h3>
          <span className="lc-card-sub">
            {showcase.source
              ? `Found in ${showcase.source}`
              : showcase.title && showcase.title !== items
                ? showcase.title
                : "Files on this Mac"}
          </span>
        </div>
        <button
          type="button"
          className="lc-card-sub"
          onClick={() => {
            setFailed("");
            void reveal(files[0].path).then(setFailed);
          }}
          title={`Show ${files[0].path} in Finder`}
          style={{ border: 0, padding: 0, background: "transparent", cursor: "pointer" }}
        >
          Show in Finder
        </button>
      </header>
      <ul className="lc-files-grid" aria-label={showcase.title || items}>
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className="lc-file"
              onClick={() => {
                setFailed("");
                void openLocal(file.path).then(setFailed);
              }}
              title={
                file.kind === "folder"
                  ? `Open the folder ${file.path} in Finder`
                  : `Open ${file.path} in its default app`
              }
            >
              <span className="lc-file-icon" aria-hidden="true">
                {file.kind === "folder" ? (
                  <Icon name="folder" size={17} />
                ) : (
                  <BrandMark id="file" size={20} />
                )}
              </span>
              <span className="lc-file-copy">
                <span className="lc-file-name">{file.name}</span>
                <span className="lc-file-dir">
                  {fileExt(file.name, file.kind)} · {file.dir || dirLabel(file.path)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p className="lc-files-foot">{failed}</p>
      ) : total > files.length ? (
        <p className="lc-files-foot">
          Showing {files.length} of {total}. Ask to narrow the search for the rest.
        </p>
      ) : showcase.caption ? (
        <p className="lc-files-foot">{showcase.caption}</p>
      ) : null}
    </section>
  );
}

/* -------------------------------------------------------------- site bubble */

function faviconUrl(host: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
}

function screenshotUrl(url: string): string {
  return `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=640&h=400`;
}

function SiteFavicon({ site, host }: { site: ShowcaseSite | undefined; host: string }) {
  const known = brandIconForUrl(site?.url || host);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [host, site?.icon]);
  if (known) return <BrandMark id={known} size={16} />;
  const custom = (site?.icon || "").trim();
  const src = custom || faviconUrl(host);
  if (failed || !src) return <BrandMark id="globe" size={15} />;
  return <img src={src} alt="" onError={() => setFailed(true)} loading="lazy" />;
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
  const [shotFailed, setShotFailed] = useState(false);
  const [shotLoaded, setShotLoaded] = useState(false);
  const url = site?.url ?? "";
  useEffect(() => {
    setShotFailed(false);
    setShotLoaded(false);
  }, [url]);
  if (!site?.url) return null;
  const host = (site.host || hostOf(site.url) || site.url).replace(/^www\./i, "");
  const title = (site.title || showcase.title || host || "Website").trim();
  const summary = (site.summary || showcase.caption || "").trim();
  const shot = (site.image || "").trim() || screenshotUrl(site.url);

  return (
    <section className="lc-card is-site" aria-label={`Website: ${title}`}>
      <button
        type="button"
        className="lc-site-main"
        onClick={() => onOpenInBrowser(site.url)}
        title={`Open ${host} in Lantas Browser`}
      >
        <span className="lc-site-preview" aria-hidden="true">
          <span className="lc-site-preview-fallback is-behind">
            <BrandMark id={brandIconForUrl(site.url) || "globe"} size={34} />
          </span>
          {!shotFailed ? (
            <img
              src={shot}
              alt=""
              loading="lazy"
              decoding="async"
              style={{ opacity: shotLoaded ? 1 : 0, transition: "opacity 220ms ease" }}
              onLoad={() => setShotLoaded(true)}
              onError={() => setShotFailed(true)}
            />
          ) : null}
        </span>
        <span className="lc-site-body">
          <span className="lc-site-hostrow">
            <span className="lc-site-fav" aria-hidden="true">
              <SiteFavicon site={site} host={host} />
            </span>
            <span className="lc-site-host">{host}</span>
            <span className="lc-site-open-mark" aria-hidden="true">
              <Icon name="chevronRight" size={13} />
            </span>
          </span>
          <span className="lc-site-title">{title}</span>
          {summary ? <span className="lc-site-summary">{summary}</span> : null}
        </span>
      </button>
      <div className="lc-site-actions">
        <button
          type="button"
          className="lc-btn is-primary"
          onClick={() => onOpenInBrowser(site.url)}
          title={`Open ${host} in Lantas Browser`}
        >
          <Icon name="compass" size={13} />
          Open in Lantas Browser
        </button>
        <span className="lc-btn-spacer" />
        <button
          type="button"
          className="lc-btn is-icon"
          onClick={() => onOpenExternal(site.url)}
          title={`Open ${host} in your default browser`}
          aria-label="Open in default browser"
        >
          <Icon name="external" size={13} />
        </button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- map card */

function placeQuery(place: ShowcasePlace): string {
  return [place.name, place.address].filter(Boolean).join(", ");
}

function mapsQuery(showcase: Showcase): string {
  const map = showcase.map;
  const places = map?.places ?? [];
  if (map?.query) return map.query;
  if (places.length) return placeQuery(places[0]);
  return showcase.title || "";
}

function mapsLink(showcase: Showcase): string {
  const map = showcase.map;
  if (map?.link) return map.link;
  const query = mapsQuery(showcase);
  if (!query) return "https://maps.apple.com/";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function placeLink(place: ShowcasePlace): string {
  return (
    place.url ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(place))}`
  );
}

function MapShowcase({
  showcase,
  onOpenExternal,
}: {
  showcase: Showcase;
  onOpenExternal: (url: string) => void;
}) {
  const map = showcase.map;
  const [mapFailed, setMapFailed] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const query = showcase.title || mapsQuery(showcase) || "";
  useEffect(() => {
    setMapFailed(false);
    setMapLoaded(false);
  }, [query]);
  if (!map) return null;
  const places = (map.places ?? []).filter((place) => place && place.name).slice(0, 10);
  const link = mapsLink(showcase);
  const guideUrl = (map.guideUrl || "").trim();
  const title = showcase.title || map.query || "Places";
  const center = mapsQuery(showcase);
  const mapImage =
    (map.image || "").trim() ||
    (center
      ? `https://staticmap.openstreetmap.de/staticmap.php?center=${encodeURIComponent(center)}&zoom=13&size=640x320&maptype=mapnik`
      : "");

  return (
    <section className="lc-card is-map" aria-label={`Map: ${title}`}>
      <button
        type="button"
        className="lc-map-hero"
        onClick={() => onOpenExternal(link)}
        title="Open these places in Maps"
      >
        <span className="lc-map-tile" aria-hidden="true">
          <span className="lc-map-pin-badge">
            <Icon name="pin" size={14} />
            {map.query || (places[0] ? places[0].name : title)}
          </span>
        </span>
        {mapImage && !mapFailed ? (
          <img
            src={mapImage}
            alt=""
            loading="lazy"
            decoding="async"
            style={{ opacity: mapLoaded ? 1 : 0, transition: "opacity 240ms ease" }}
            onLoad={() => setMapLoaded(true)}
            onError={() => setMapFailed(true)}
          />
        ) : null}
        {map.query ? <span className="lc-map-query">{map.query}</span> : null}
      </button>

      <header className="lc-map-head">
        <span className="lc-files-icon" aria-hidden="true">
          <BrandMark id="maps" size={20} />
        </span>
        <div className="lc-map-head-copy">
          <h3 className="lc-card-title">{title}</h3>
          <span className="lc-card-sub">
            {[
              map.mode ? `${map.mode}` : "",
              places.length ? `${places.length} ${places.length === 1 ? "place" : "places"}` : "",
            ]
              .filter(Boolean)
              .join(" · ") || "Open in Maps"}
          </span>
        </div>
      </header>

      {places.length > 0 ? (
        <ol className="lc-places">
          {places.map((place, index) => {
            const href = placeLink(place);
            return (
              <li key={`${place.name}-${index}`} className="lc-place">
                <span className="lc-place-pin" aria-hidden="true" />
                <span className="lc-place-copy">
                  <span className="lc-place-name">{place.name}</span>
                  {place.address ? <span className="lc-place-addr">{place.address}</span> : null}
                  {place.note ? <span className="lc-place-note">{place.note}</span> : null}
                </span>
                <button
                  type="button"
                  className="lc-place-go"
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

      {showcase.caption ? <p className="lc-card-caption">{showcase.caption}</p> : null}

      <div className="lc-card-foot">
        <button
          type="button"
          className="lc-btn is-primary"
          onClick={() => onOpenExternal(link)}
          title="Open these places in Maps"
        >
          <Icon name="pin" size={13} />
          Open in Maps
        </button>
        {guideUrl ? (
          <button
            type="button"
            className="lc-btn"
            onClick={() => onOpenExternal(guideUrl)}
            title="Open the guide"
          >
            <Icon name="link" size={12} />
            {map.guideTitle || "Open guide"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/* ----------------------------------------------------------- image & chart */

function ImageShowcase({ showcase }: { showcase: Showcase }) {
  const src = String(showcase.src ?? "").trim();
  const path = showcase.files?.[0]?.path;
  const canShow = /^(data:|https?:|blob:)/i.test(src);
  const open = () => {
    if (path) void openLocal(path);
  };
  return (
    <section className="lc-card is-image" aria-label={showcase.title}>
      <header className="lc-image-head">
        <span className="lc-image-icon" aria-hidden="true">
          <Icon name="camera" size={14} />
        </span>
        <div className="lc-image-head-copy">
          <h3 className="lc-card-title">{showcase.title}</h3>
          {showcase.source ? <span className="lc-card-sub">From {showcase.source}</span> : null}
        </div>
      </header>
      {canShow ? (
        <button
          type="button"
          className={cx("lc-image-frame", !path && "is-static")}
          onClick={open}
          disabled={!path}
          title={path ? `Open ${path}` : showcase.title}
        >
          <img src={src} alt={showcase.caption || showcase.title} loading="lazy" />
        </button>
      ) : (
        <button
          type="button"
          className="lc-image-frame lc-image-file"
          onClick={open}
          disabled={!path}
          title={path ? `Open ${path}` : showcase.title}
        >
          <Icon name="file" size={22} />
          <span>{path ? path.split("/").pop() : "Image"}</span>
          {path ? <small>Click to open</small> : null}
        </button>
      )}
      {showcase.caption ? <p className="lc-card-caption">{showcase.caption}</p> : null}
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
      <div
        className="showcase-chart"
        role="img"
        aria-label={`${chart.title || showcase.title}: ${data
          .map((item) => `${item.label} ${item.value}${unit ? ` ${unit}` : ""}`)
          .join(", ")}`}
      >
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
