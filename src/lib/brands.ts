/**
 * Product marks for the transcript timeline, approval cards and site bubbles.
 *
 * A step says what it did and where it did it: “Searched issues · Linear”.
 * These helpers only pick the mark; the drawing lives in BrandMark.tsx, so
 * this module stays free of React and can be used while a part is built.
 */

/** Marks already used by tool steps and approval cards. */
export type BrandId =
  | "gmail"
  | "drive"
  | "slack"
  | "linear"
  | "notion"
  | "github"
  | "figma"
  | "vercel"
  | "browser";

/**
 * The full set of marks BrandMark can draw: every BrandId plus the apps and
 * services Lantas can mention, open or find on the web. Kept wider than
 * BrandId so existing Record<BrandId, …> tables stay complete.
 */
export type BrandGlyphId =
  | BrandId
  | "chrome"
  | "safari"
  | "firefox"
  | "finder"
  | "google"
  | "calendar"
  | "docs"
  | "maps"
  | "whatsapp"
  | "spotify"
  | "youtube"
  | "x"
  | "linkedin"
  | "instagram"
  | "telegram"
  | "amazon"
  | "appstore"
  | "terminal"
  | "lantas"
  | "globe"
  | "file";

const ALIASES: Record<string, BrandId> = {
  gmail: "gmail",
  googlemail: "gmail",
  "google-mail": "gmail",
  email: "gmail",
  mail: "gmail",
  googledrive: "drive",
  "google-drive": "drive",
  gdrive: "drive",
  drive: "drive",
  slack: "slack",
  linear: "linear",
  notion: "notion",
  github: "github",
  figma: "figma",
  vercel: "vercel",
  chrome: "browser",
  browser: "browser",
  web: "browser",
};

/** Reads a brand out of any text a tool produced, such as a slug or label. */
export function brandFromText(...values: Array<string | undefined>): BrandId | undefined {
  for (const value of values) {
    if (!value) continue;
    const squashed = value.toLowerCase().replace(/[^a-z0-9-]+/g, " ").trim();
    const words = squashed.split(/[\s_-]+/).filter(Boolean);
    for (const word of words) {
      const hit = ALIASES[word];
      if (hit) return hit;
    }
    // Slugs arrive glued: GMAIL_FETCH_EMAILS, googledrive_search.
    const glued = squashed.replace(/[\s-]+/g, "");
    for (const [key, brand] of Object.entries(ALIASES)) {
      if (glued.includes(key.replace(/-/g, ""))) return brand;
    }
  }
  return undefined;
}

/** Picks the mark for a tool call before the outcome exists. */
export function brandForTool(
  name: string,
  args: Record<string, unknown> = {},
): BrandId | undefined {
  if (name === "browser") return "browser";
  if (name !== "integrations" && name !== "git") return undefined;
  return brandFromText(
    typeof args.slug === "string" ? args.slug : undefined,
    typeof args.toolkit === "string" ? args.toolkit : undefined,
    typeof args.query === "string" ? args.query : undefined,
    typeof args.action === "string" ? args.action : undefined,
  );
}

/* ------------------------------------------------------- richer marks for UI */

const HOST_MARKS: Array<{ test: RegExp; mark: BrandGlyphId }> = [
  { test: /(^|\.)mail\.google\.com$|(^|\.)gmail\.com$/, mark: "gmail" },
  { test: /(^|\.)drive\.google\.com$/, mark: "drive" },
  { test: /(^|\.)docs\.google\.com$/, mark: "docs" },
  { test: /(^|\.)calendar\.google\.com$/, mark: "calendar" },
  { test: /(^|\.)maps\.google\.com$|(^|\.)maps\.apple\.com$/, mark: "maps" },
  { test: /(^|\.)google\.[a-z.]+$/, mark: "google" },
  { test: /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/, mark: "github" },
  { test: /(^|\.)notion\.(so|site)$/, mark: "notion" },
  { test: /(^|\.)slack\.com$/, mark: "slack" },
  { test: /(^|\.)linear\.app$/, mark: "linear" },
  { test: /(^|\.)figma\.com$/, mark: "figma" },
  { test: /(^|\.)vercel\.(com|app)$/, mark: "vercel" },
  { test: /(^|\.)chrome\.(com|google\.com)$|google\.com\/chrome/, mark: "chrome" },
  { test: /(^|\.)apple\.com$/, mark: "safari" },
  { test: /(^|\.)whatsapp\.com$|(^|\.)wa\.me$/, mark: "whatsapp" },
  { test: /(^|\.)spotify\.com$|(^|\.)open\.spotify\.com$/, mark: "spotify" },
  { test: /(^|\.)youtube\.com$|(^|\.)youtu\.be$/, mark: "youtube" },
  { test: /(^|\.)x\.com$|(^|\.)twitter\.com$/, mark: "x" },
  { test: /(^|\.)linkedin\.com$/, mark: "linkedin" },
  { test: /(^|\.)instagram\.com$/, mark: "instagram" },
  { test: /(^|\.)telegram\.(org|me)$|(^|\.)t\.me$/, mark: "telegram" },
  { test: /(^|\.)amazon\.[a-z.]+$/, mark: "amazon" },
  { test: /(^|\.)apps\.apple\.com$/, mark: "appstore" },
  { test: /(^|\.)firefox\.com$|mozilla\.org/, mark: "firefox" },
  { test: /(^|\.)lantas\.(app|ai)$/, mark: "lantas" },
];

/** Host name of a URL, without a leading www. */
export function hostOf(url: string): string {
  const raw = (url || "").trim();
  if (!raw) return "";
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return raw
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
      .split(/[/?#]/)[0]
      .replace(/^www\./i, "")
      .toLowerCase();
  }
}

/** The known mark for a website address, when the site is recognised. */
export function brandIconForUrl(url: string | undefined): BrandGlyphId | undefined {
  const host = hostOf(url || "");
  if (!host) return undefined;
  for (const entry of HOST_MARKS) {
    if (entry.test.test(host)) return entry.mark;
  }
  return undefined;
}

/** A known mark from any text, falling back to a generic globe. */
export function brandIconFromText(...values: Array<string | undefined>): BrandGlyphId {
  for (const value of values) {
    if (!value) continue;
    const lowered = value.toLowerCase();
    const host = hostOf(lowered);
    const byHost = brandIconForUrl(lowered);
    if (byHost) return byHost;
    const words = lowered.replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(Boolean);
    for (const word of words) {
      if (["chrome", "safari", "firefox", "finder", "google", "calendar", "docs", "maps", "whatsapp", "spotify", "youtube", "linkedin", "instagram", "telegram", "amazon", "appstore", "terminal", "lantas", "globe", "file"].includes(word)) {
        return word as BrandGlyphId;
      }
      if (word === "twitter") return "x";
      if (word === "apple" || word === "mac" || word === "macos") return "finder";
    }
    const known = brandFromText(value);
    if (known) {
      // Existing step marks keep their ids; Chrome-like hits already map to browser.
      return known;
    }
    if (host) return "globe";
  }
  return "globe";
}

/** Short human label for a mark, used as accessible text. */
export const BRAND_LABELS: Record<BrandGlyphId, string> = {
  gmail: "Gmail",
  drive: "Google Drive",
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  github: "GitHub",
  figma: "Figma",
  vercel: "Vercel",
  browser: "Chrome",
  chrome: "Chrome",
  safari: "Safari",
  firefox: "Firefox",
  finder: "Finder",
  google: "Google",
  calendar: "Google Calendar",
  docs: "Google Docs",
  maps: "Google Maps",
  whatsapp: "WhatsApp",
  spotify: "Spotify",
  youtube: "YouTube",
  x: "X",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  telegram: "Telegram",
  amazon: "Amazon",
  appstore: "App Store",
  terminal: "Terminal",
  lantas: "Lantas",
  globe: "Website",
  file: "File",
};
