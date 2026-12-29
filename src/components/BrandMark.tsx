import { useState, type ReactNode } from "react";
import type { BrandGlyphId } from "../lib/brands";

/**
 * Product marks for tool steps, approval cards and site bubbles.
 *
 * The well-known products use their official logos from `public/logos` (the
 * real Gmail M, Chrome ring, Finder face, GitHub cat, Notion, Slack…), served
 * as plain SVG/PNG files so the app shows the true artwork in dark and light
 * themes. Drawn fallbacks below cover the rest and show if a file is missing.
 */

/** Brand id → file in `public/logos` (official marks, see public/logos/README.md). */
const LOGO_FILES: Partial<Record<BrandGlyphId, string>> = {
  gmail: "gmail",
  drive: "drive",
  slack: "slack",
  linear: "linear",
  notion: "notion",
  github: "github",
  figma: "figma",
  vercel: "vercel",
  browser: "chrome",
  chrome: "chrome",
  safari: "safari",
  firefox: "firefox",
  finder: "finder",
  google: "google",
  calendar: "calendar",
  docs: "docs",
  maps: "maps",
  whatsapp: "whatsapp",
  spotify: "spotify",
  youtube: "youtube",
  x: "x",
  linkedin: "linkedin",
  instagram: "instagram",
  telegram: "telegram",
  appstore: "appstore",
  terminal: "terminal",
};

type SvgProps = { size: number; className: string };

function Frame({
  size,
  className,
  viewBox = "0 0 16 16",
  children,
}: SvgProps & { viewBox?: string; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      aria-hidden="true"
      className={className}
      focusable="false"
    >
      {children}
    </svg>
  );
}

function ChromeMark(props: SvgProps) {
  return (
    <Frame {...props} viewBox="0 0 48 48">
      <circle cx="24" cy="24" r="22" fill="#fff" />
      <path d="M24 2a22 22 0 0 1 19.05 11H24a11 11 0 0 0-9.7 5.8L6.1 6.4A21.95 21.95 0 0 1 24 2z" fill="#EA4335" />
      <path d="M43.05 13A22 22 0 0 1 24 46a21.9 21.9 0 0 1-16.9-8.05l8.6-11.1A11 11 0 0 0 24 35a11 11 0 0 0 10.4-7.5L24 13z" fill="#34A853" />
      <path d="M7.1 37.95A22 22 0 0 1 24 2l8.9 15.5H24a11 11 0 0 0-10.4 7.5z" fill="#FBBC04" />
      <circle cx="24" cy="24" r="11" fill="#fff" />
      <circle cx="24" cy="24" r="8.6" fill="#4285F4" />
    </Frame>
  );
}

function FinderMark(props: SvgProps) {
  return (
    <Frame {...props} viewBox="0 0 48 48">
      <rect x="4" y="4" width="40" height="40" rx="9" fill="#F5F8FD" />
      <path d="M24 4h11a9 9 0 0 1 9 9v22a9 9 0 0 1-9 9H24z" fill="#1E90FF" />
      <path d="M15.5 17.5v5M32.5 17.5v5" stroke="#1D2836" strokeWidth="3" strokeLinecap="round" />
      <path d="M32.5 17.5v5" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <path d="M14 30.5c3.2 4.4 7 6.5 11.2 6.5 4.1 0 7.6-2.1 10.8-6.5" fill="none" stroke="#1D2836" strokeWidth="3" strokeLinecap="round" />
      <path d="M25 36.6c4.1 0 7.6-2 10.8-6.1" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </Frame>
  );
}

function SafariMark(props: SvgProps) {
  return (
    <Frame {...props} viewBox="0 0 48 48">
      <circle cx="24" cy="24" r="22" fill="#1B88F4" />
      <circle cx="24" cy="24" r="18.5" fill="none" stroke="#fff" strokeWidth="2.4" opacity=".9" />
      <path d="M24 24 35 13l-5.4 13.4z" fill="#FF3B30" />
      <path d="M24 24 13 35l5.4-13.4z" fill="#F4F6FA" />
      <circle cx="24" cy="24" r="1.4" fill="#fff" />
    </Frame>
  );
}

function GmailMark(props: SvgProps) {
  return (
    <Frame {...props} viewBox="0 0 48 48">
      <rect x="4" y="9" width="40" height="30" rx="4" fill="#fff" />
      <path d="M4 38V17.5L14.2 10V30l-6.4 8z" fill="#4285F4" />
      <path d="M44 38V17.5L33.8 10V30l6.4 8z" fill="#34A853" />
      <path d="M33.8 10 44 17.5V13c0-2.6-3-4-5-2.4z" fill="#FBBC04" />
      <path d="M10.2 10 4 14.7v-2.2c0-2.2 2.6-3.4 4.4-2.1z" fill="#C5221F" opacity=".0" />
      <path d="M14.2 10 24 17.4 33.8 10V24L24 31.4 14.2 24z" fill="#EA4335" />
    </Frame>
  );
}

export function BrandMark({ id, size = 14 }: { id: BrandGlyphId; size?: number }) {
  const [missing, setMissing] = useState(false);
  const file = LOGO_FILES[id];
  if (file && !missing) {
    return (
      <img
        className={`brand-mark is-${id} brand-logo`}
        src={`/logos/${file}.svg`}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
        draggable={false}
        loading="lazy"
        onError={() => setMissing(true)}
      />
    );
  }
  return <FallbackMark id={id} size={size} />;
}

/** Hand-drawn mark used only for brands with no logo file (and as fallback). */
function FallbackMark({ id, size = 14 }: { id: BrandGlyphId; size?: number }) {
  const className = `brand-mark is-${id}`;
  const props: SvgProps = { size, className };

  switch (id) {
    case "gmail":
      return <GmailMark {...props} />;
    case "github":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path
            d="M12 .3C5.37.3 0 5.67 0 12.3c0 5.3 3.44 9.8 8.2 11.39.6.11.82-.26.82-.58 0-.29-.01-1.04-.02-2.04-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.74.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.65 1.66.24 2.88.12 3.18.77.84 1.23 1.91 1.23 3.22 0 4.61-2.81 5.63-5.48 5.92.43.37.81 1.1.81 2.22 0 1.6-.02 2.9-.02 3.29 0 .32.22.7.83.58A12 12 0 0 0 24 12.3C24 5.67 18.63.3 12 .3z"
            fill="#24292f"
          />
        </Frame>
      );
    case "drive":
      return (
        <Frame {...props} viewBox="0 0 16 16">
          <path d="M5.9 2.4h4.2L15 11h-4.2z" fill="#34A853" />
          <path d="M5.9 2.4 1 11l2.1 3.7 4.9-8.5z" fill="#FBBC04" />
          <path d="M3.1 14.7h9.8L15 11H5.2z" fill="#4285F4" />
        </Frame>
      );
    case "slack":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path d="M5.04 15.16a2.52 2.52 0 1 1-2.52-2.52h2.52zM6.3 15.16a2.52 2.52 0 0 1 5.04 0v6.3a2.52 2.52 0 1 1-5.04 0z" fill="#E01E5A" />
          <path d="M8.84 5.04a2.52 2.52 0 1 1 2.52-2.52v2.52zM8.84 6.3a2.52 2.52 0 0 1 0 5.04H2.52a2.52 2.52 0 1 1 0-5.04z" fill="#36C5F0" />
          <path d="M18.96 8.84a2.52 2.52 0 1 1 2.52 2.52h-2.52zM17.7 8.84a2.52 2.52 0 0 1-5.04 0V2.52a2.52 2.52 0 1 1 5.04 0z" fill="#2EB67D" />
          <path d="M15.16 18.96a2.52 2.52 0 1 1-2.52 2.52v-2.52zM15.16 17.7a2.52 2.52 0 0 1 0-5.04h6.32a2.52 2.52 0 1 1 0 5.04z" fill="#ECB22E" />
        </Frame>
      );
    case "linear":
      return (
        <Frame {...props} viewBox="0 0 16 16">
          <rect x="1" y="1" width="14" height="14" rx="4" fill="#5E6AD2" />
          <path
            d="M3.8 10.1 10.1 3.8M3.8 6.4l2.6-2.6M8.1 12.2l4.1-4.1"
            stroke="#fff"
            strokeWidth="1.35"
            strokeLinecap="round"
            opacity=".92"
          />
        </Frame>
      );
    case "notion":
      return (
        <Frame {...props} viewBox="0 0 16 16">
          <rect x="1.4" y="1.4" width="13.2" height="13.2" rx="2.6" fill="#fff" />
          <rect x="1.4" y="1.4" width="13.2" height="13.2" rx="2.6" fill="none" stroke="rgba(0,0,0,.22)" />
          <path d="M4.9 11.6V4.4l1.8.2 3 4.7V4.5h1.3v7l-1.7-.2-3-4.8v5.1z" fill="#191918" />
        </Frame>
      );
    case "figma":
      return (
        <Frame {...props} viewBox="0 0 16 16">
          <circle cx="5.6" cy="3.4" r="2.5" fill="#F24E1E" />
          <circle cx="10.4" cy="3.4" r="2.5" fill="#FF7262" />
          <circle cx="5.6" cy="8" r="2.5" fill="#A259FF" />
          <circle cx="10.4" cy="8" r="2.5" fill="#1ABCFE" />
          <circle cx="5.6" cy="12.6" r="2.5" fill="#0ACF83" />
        </Frame>
      );
    case "vercel":
      return (
        <Frame {...props} viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="6.6" fill="#111" />
          <path d="M8 4.4 12 11H4z" fill="#fff" />
        </Frame>
      );
    case "browser":
    case "chrome":
      return <ChromeMark {...props} />;
    case "safari":
      return <SafariMark {...props} />;
    case "finder":
      return <FinderMark {...props} />;
    case "firefox":
      return (
        <Frame {...props} viewBox="0 0 48 48">
          <circle cx="24" cy="24" r="21" fill="#FF9500" />
          <path d="M24 3c8 0 12 5 14 11-4-4-9-5-13-5-8 0-14 5-16 12 3-10 8-18 15-18z" fill="#FF3B30" />
          <circle cx="24" cy="24" r="13" fill="#FFD60A" opacity=".85" />
          <circle cx="24" cy="25" r="6" fill="#1B3B8F" />
        </Frame>
      );
    case "google":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path fill="#4285F4" d="M21.6 12.23c0-.7-.06-1.37-.18-2.02H12v3.83h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.98-4.33 2.98-7.33z" />
          <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.62-2.44l-3.24-2.5c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.6-4.12H3.06v2.58A10 10 0 0 0 12 22z" />
          <path fill="#FBBC04" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.52H3.06a10 10 0 0 0 0 8.96z" />
          <path fill="#EA4335" d="M12 5.98c1.47 0 2.78.5 3.82 1.5l2.87-2.87C16.96 2.99 14.7 2 12 2a10 10 0 0 0-8.94 5.52L6.4 10.1C7.2 7.74 9.4 5.98 12 5.98z" />
        </Frame>
      );
    case "calendar":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="3" y="4" width="18" height="17" rx="3" fill="#fff" stroke="#DADCE0" />
          <path d="M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v2H3z" fill="#4285F4" />
          <rect x="7" y="11" width="4" height="3" rx=".6" fill="#FBBC04" />
          <rect x="13" y="11" width="4" height="3" rx=".6" fill="#34A853" />
          <rect x="7" y="15.5" width="4" height="3" rx=".6" fill="#EA4335" />
          <rect x="13" y="15.5" width="4" height="3" rx=".6" fill="#4285F4" />
        </Frame>
      );
    case "docs":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path d="M6 2.5h8.5L19 7v14.5H6z" fill="#fff" stroke="#DADCE0" />
          <path d="M14.5 2.5 19 7h-4.5z" fill="#C2D7FA" />
          <path d="M9 10h6.5v1.6H9zM9 13.2h6.5v1.6H9zM9 16.4h4.5v1.6H9z" fill="#4285F4" />
        </Frame>
      );
    case "maps":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path d="M12 2.2c-3.9 0-6.9 3-6.9 6.9 0 5.1 6.9 12.7 6.9 12.7s6.9-7.6 6.9-12.7c0-3.9-3-6.9-6.9-6.9z" fill="#EA4335" />
          <circle cx="12" cy="9.1" r="2.6" fill="#fff" />
          <path d="M16.5 17.6 21 20.8v1.1l-4.5-2.6zM7.5 17.6 3 20.8v1.1l4.5-2.6z" fill="#4285F4" opacity=".65" />
        </Frame>
      );
    case "whatsapp":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10.5" fill="#25D366" />
          <path d="M12 5.4a6.6 6.6 0 0 0-5.7 10l-.9 3.3 3.4-.9A6.6 6.6 0 1 0 12 5.4z" fill="none" stroke="#fff" strokeWidth="1.6" />
          <path d="M9.6 8.9c.2-.4.7-.4.9 0l.5 1.1c.1.3 0 .6-.3.8l-.3.2c.3.7.9 1.3 1.6 1.6l.2-.3c.2-.3.5-.4.8-.3l1.1.5c.4.2.4.7 0 .9-.7.4-1.6.4-2.5-.1-1.2-.6-2.2-1.6-2.7-2.8-.3-.7-.3-1.3.1-1.9z" fill="#fff" />
        </Frame>
      );
    case "spotify":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10.5" fill="#1DB954" />
          <path d="M6.8 9.4c3.4-1 7.2-.7 10.2 1.1M7.4 12.5c2.8-.8 5.8-.5 8.2.9M8 15.4c2.1-.6 4.3-.4 6.2.7" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        </Frame>
      );
    case "youtube":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="5" width="20" height="14" rx="4.2" fill="#FF0000" />
          <path d="m10 8.6 5.6 3.4-5.6 3.4z" fill="#fff" />
        </Frame>
      );
    case "x":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#0f1419" />
          <path d="M6 6h3.4l3 4.2L16 6h1.6l-4.4 5.3L18.2 18h-3.4l-3.2-4.5L7.6 18H6l4.7-5.7z" fill="#fff" />
        </Frame>
      );
    case "linkedin":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="4" fill="#0A66C2" />
          <circle cx="7.6" cy="8" r="1.7" fill="#fff" />
          <path d="M6.1 10.6h3v8h-3zM11 10.6h2.9v1.1c.5-.8 1.4-1.3 2.6-1.3 2 0 2.9 1.3 2.9 3.6v4.6h-3v-4.1c0-1-.4-1.7-1.3-1.7s-1.4.7-1.4 1.7v4.1H11z" fill="#fff" />
        </Frame>
      );
    case "instagram":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#E1306C" />
          <rect x="5.6" y="5.6" width="12.8" height="12.8" rx="4" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="16.6" cy="7.4" r="1.1" fill="#fff" />
        </Frame>
      );
    case "telegram":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10.5" fill="#229ED9" />
          <path d="M5.5 11.8 17 7.2c.6-.2 1.1.2.9 1l-2 9.2c-.1.6-.8.8-1.3.4l-3.4-2.5-1.7 1.6c-.3.3-.8.1-.8-.3l-.2-3.4 6.2-5.3c.3-.2 0-.5-.4-.3l-7.6 4.6c-.6.3-1-.1-1.2-.6z" fill="#fff" />
        </Frame>
      );
    case "amazon":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#232F3E" />
          <path d="M5.5 15.6c3.6 2.2 8.6 2.4 12.6.4M16.6 14.6c.9-.5 1.7.2 1.1 1.1" fill="none" stroke="#FF9900" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M8.2 8.2V7.4c0-1.2.7-1.9 1.9-1.9 1.1 0 1.7.6 1.7 1.8v2.4h3.3" fill="none" stroke="#fff" strokeWidth="1.2" />
        </Frame>
      );
    case "appstore":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#1B8DFF" />
          <path d="M12 6.6c-1.8 2-2.6 4.2-2.6 6.6h5.2c0-2.4-.8-4.6-2.6-6.6zM7.6 13.2l3.3 4.2M16.4 13.2l-3.3 4.2" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </Frame>
      );
    case "terminal":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="3.5" width="20" height="17" rx="4" fill="#1c1c1e" />
          <path d="m7 9 3.2 3L7 15M12.5 15H17" fill="none" stroke="#f5f5f7" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </Frame>
      );
    case "lantas":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#1f2937" />
          <path d="M7.5 16V8h2.2v6h4.3v2z" fill="#fff" />
          <circle cx="16.6" cy="10" r="1.3" fill="#7dd3fc" />
        </Frame>
      );
    case "file":
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <path d="M6 2.8h8.2L19 7.6V21H6z" fill="#8e9aaf" />
          <path d="M14.2 2.8 19 7.6h-4.8z" fill="#c7d0dd" />
        </Frame>
      );
    case "globe":
    default:
      return (
        <Frame {...props} viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M2.8 12h18.4M12 2.8c2.6 2.6 3.9 5.7 3.9 9.2s-1.3 6.6-3.9 9.2c-2.6-2.6-3.9-5.7-3.9-9.2S9.4 5.4 12 2.8z" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </Frame>
      );
  }
}
