import { Linking } from "react-native";
import { httpFetch } from "./providers";
import type { MusicProvider } from "./types";

/**
 * Music providers for the `music` tool. Same logic as the desktop app
 * (src/lib/music.ts): YouTube Music is the default and one request to its
 * public web search endpoint finds the top song, so no browser clicks are
 * needed. The watch link opens the YouTube Music app or browser and plays.
 */

export const MUSIC_PROVIDERS: MusicProvider[] = [
  "youtube_music",
  "spotify",
  "apple_music",
  "soundcloud",
];

const LABELS: Record<MusicProvider, string> = {
  youtube_music: "YouTube Music",
  spotify: "Spotify",
  apple_music: "Apple Music",
  soundcloud: "SoundCloud",
};

const YTM_SEARCH =
  "https://music.youtube.com/youtubei/v1/search?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false";

export function providerLabel(provider: MusicProvider): string {
  return LABELS[provider];
}

export function parseMusicProvider(raw: unknown): MusicProvider | null {
  const text = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!text) return null;
  if (["youtube_music", "youtubemusic", "yt_music", "ytm", "youtube", "yt"].includes(text)) {
    return "youtube_music";
  }
  if (text === "spotify") return "spotify";
  if (["apple_music", "applemusic", "apple", "music"].includes(text)) return "apple_music";
  if (["soundcloud", "sc"].includes(text)) return "soundcloud";
  return null;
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
      const nav = list.navigationEndpoint as { watchEndpoint?: { videoId?: unknown } } | undefined;
      const id = playlist?.videoId ?? nav?.watchEndpoint?.videoId;
      if (typeof id === "string" && id.length > 4) {
        const columns = Array.isArray(list.flexColumns) ? list.flexColumns : [];
        const texts = columns.map((column) =>
          firstText(
            (column as { musicResponsiveListItemFlexColumnRenderer?: { text?: unknown } })
              ?.musicResponsiveListItemFlexColumnRenderer?.text,
          ),
        );
        const title = texts.find(Boolean) ?? firstText(list.title);
        const byline = texts.slice(1).find(Boolean) ?? "";
        return { videoId: id, title: title || "", artist: byline };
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

export async function searchYouTubeMusic(query: string): Promise<MusicHit | null> {
  try {
    const response = await httpFetch(YTM_SEARCH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (Linux; Android 14) Lantas Mobile",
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

export function searchUrlFor(provider: MusicProvider, query: string): string {
  const q = encodeURIComponent(query);
  if (provider === "spotify") return `https://open.spotify.com/search/${q}`;
  if (provider === "apple_music") return `https://music.apple.com/search?term=${q}`;
  if (provider === "soundcloud") return `https://soundcloud.com/search?q=${q}`;
  return `https://music.youtube.com/search?q=${q}`;
}

export interface MusicPlay {
  provider: MusicProvider;
  label: string;
  url: string;
  hit: MusicHit | null;
  opened: boolean;
}

/** Finds the song and opens it in its app or the browser, where it plays at once. */
export async function playSong(query: string, provider: MusicProvider): Promise<MusicPlay> {
  const label = providerLabel(provider);
  let hit: MusicHit | null = null;
  if (provider === "youtube_music") hit = await searchYouTubeMusic(query);
  const url = hit
    ? `https://music.youtube.com/watch?v=${encodeURIComponent(hit.videoId)}&autoplay=1`
    : searchUrlFor(provider, query);
  let opened = false;
  try {
    await Linking.openURL(url);
    opened = true;
  } catch {
    opened = false;
  }
  return { provider, label, url, hit, opened };
}
