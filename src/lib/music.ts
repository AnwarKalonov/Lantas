import { openExternal } from "./native";
import { httpFetch } from "./providers";

/**
 * Music providers for the `music` tool.
 *
 * YouTube Music is the default: one request to its public web search endpoint
 * finds the top song, and the watch link opens and plays at once, so no
 * browser clicks are needed. The other providers open their own search page.
 */

export type MusicProvider = "youtube_music" | "spotify" | "apple_music" | "soundcloud";

export const MUSIC_PROVIDERS: MusicProvider[] = [
  "youtube_music",
  "spotify",
  "apple_music",
  "soundcloud",
];

const STORAGE_KEY = "lantas.music.provider.v1";

const LABELS: Record<MusicProvider, string> = {
  youtube_music: "YouTube Music",
  spotify: "Spotify",
  apple_music: "Apple Music",
  soundcloud: "SoundCloud",
};

/** The web search endpoint YouTube Music itself uses. */
const YTM_SEARCH =
  "https://music.youtube.com/youtubei/v1/search?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false";

export function providerLabel(provider: MusicProvider): string {
  return LABELS[provider];
}

/** Turns loose names ("yt music", "ytm", "apple") into a provider id. */
export function parseMusicProvider(raw: unknown): MusicProvider | null {
  const text = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!text) return null;
  if (["youtube_music", "youtubemusic", "yt_music", "ytm", "youtube", "yt"].includes(text)) {
    return "youtube_music";
  }
  if (["spotify"].includes(text)) return "spotify";
  if (["apple_music", "applemusic", "apple", "music"].includes(text)) return "apple_music";
  if (["soundcloud", "sc"].includes(text)) return "soundcloud";
  return null;
}

/** The saved provider. YouTube Music unless the user picked another. */
export function getMusicProvider(): MusicProvider {
  try {
    const saved = parseMusicProvider(localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {
    /* storage is optional */
  }
  return "youtube_music";
}

export function setMusicProvider(provider: MusicProvider): void {
  try {
    localStorage.setItem(STORAGE_KEY, provider);
  } catch {
    /* the choice still applies for this session */
  }
}

export interface MusicHit {
  videoId: string;
  title: string;
  artist: string;
}

function firstText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.simpleText === "string") return record.simpleText;
  if (Array.isArray(record.runs)) {
    return record.runs
      .map((run) => (run && typeof run === "object" ? String((run as { text?: unknown }).text ?? "") : ""))
      .join("")
      .trim();
  }
  if (typeof record.text === "string") return record.text;
  return "";
}

/**
 * Finds the first real song row in a YouTube Music search answer. The response
 * is a deep tree of renderers; walking it in order reaches the top result
 * first. Only rows that point at a watchable video count, so channels and
 * shelves without a video id are skipped.
 */
function findFirstSong(root: unknown): MusicHit | null {
  const seen = new Set<unknown>();
  const walk = (node: unknown): MusicHit | null => {
    if (!node || typeof node !== "object" || seen.has(node)) return null;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = walk(item);
        if (hit) return hit;
      }
      return null;
    }
    const record = node as Record<string, unknown>;
    const list = record.musicResponsiveListItemRenderer as Record<string, unknown> | undefined;
    const video = record.videoRenderer as Record<string, unknown> | undefined;
    if (list) {
      const playlist = list.playlistItemData as { videoId?: unknown } | undefined;
      const nav = list.navigationEndpoint as
        | { watchEndpoint?: { videoId?: unknown } }
        | undefined;
      const id = playlist?.videoId ?? nav?.watchEndpoint?.videoId;
      if (typeof id === "string" && id.length > 4) {
        const columns = Array.isArray(list.flexColumns) ? list.flexColumns : [];
        const title = columns
          .map((column) =>
            firstText(
              (column as { musicResponsiveListItemFlexColumnRenderer?: { text?: unknown } })
                ?.musicResponsiveListItemFlexColumnRenderer?.text,
            ),
          )
          .find(Boolean);
        const byline = columns
          .slice(1)
          .map((column) =>
            firstText(
              (column as { musicResponsiveListItemFlexColumnRenderer?: { text?: unknown } })
                ?.musicResponsiveListItemFlexColumnRenderer?.text,
            ),
          )
          .find(Boolean);
        return {
          videoId: id,
          title: firstText(list.title) || title || "",
          artist: byline || "",
        };
      }
    }
    if (video) {
      const id = video.videoId;
      if (typeof id === "string" && id.length > 4) {
        return {
          videoId: id,
          title: firstText(video.title) || "",
          artist: firstText(video.ownerText ?? video.longBylineText) || "",
        };
      }
    }
    for (const value of Object.values(record)) {
      const hit = walk(value);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root);
}

/** Finds the top YouTube Music song for a name. Null when the search fails. */
export async function searchYouTubeMusic(query: string): Promise<MusicHit | null> {
  try {
    const response = await httpFetch(YTM_SEARCH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Lantas",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20260101.01.00",
            hl: "en",
            gl: "US",
          },
        },
        query,
      }),
    });
    if (!response.ok) return null;
    return findFirstSong(await response.json());
  } catch {
    return null;
  }
}

export interface MusicPlay {
  provider: MusicProvider;
  label: string;
  url: string;
  /** The song YouTube Music matched. Null for search-page providers. */
  hit: MusicHit | null;
  opened: boolean;
}

/** The page that plays (or finds) the song for a provider without a match. */
export function searchUrlFor(provider: MusicProvider, query: string): string {
  const q = encodeURIComponent(query);
  if (provider === "spotify") return `https://open.spotify.com/search/${q}`;
  if (provider === "apple_music") return `https://music.apple.com/search?term=${q}`;
  if (provider === "soundcloud") return `https://soundcloud.com/search?q=${q}`;
  return `https://music.youtube.com/search?q=${q}`;
}

/**
 * Searches the provider and opens the song so it plays at once. YouTube Music
 * turns the match into a watch link; the rest open their search page.
 */
export async function playSong(query: string, provider?: MusicProvider): Promise<MusicPlay> {
  const chosen = provider ?? getMusicProvider();
  const label = providerLabel(chosen);
  let hit: MusicHit | null = null;
  if (chosen === "youtube_music") {
    hit = await searchYouTubeMusic(query);
  }
  const url = hit
    ? `https://music.youtube.com/watch?v=${encodeURIComponent(hit.videoId)}&autoplay=1`
    : searchUrlFor(chosen, query);
  const opened = await openExternal(url, "default").catch(() => false);
  return { provider: chosen, label, url, hit, opened };
}
