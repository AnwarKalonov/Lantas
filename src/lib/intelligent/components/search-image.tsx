"use client";

import { defineComponent } from "@openuidev/react-lang";
import { ImageIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod/v4";
import { cx, radius, radiusSchema, webUrl } from "./style";

// The published library's photo class: a Row sets a photo with it beside text (a media row).
const PHOTO_MARKER = "openui-intelligent-photo";

// Image search
const searches = new Map<string, Promise<string[]>>();

async function getJson(url: string): Promise<Record<string, unknown>> {
  try {
    const response = await fetch(url);
    return response.ok ? ((await response.json()) as Record<string, unknown>) : {};
  } catch {
    // Offline or blocked: treat it like "no photo found" and retry next time.
    return {};
  }
}

const urls = (...values: unknown[]) =>
  values.flatMap((value) => {
    const url = webUrl(value);
    return url ? [url] : [];
  });

type WikiPage = {
  thumbnail?: { source?: string };
  imageinfo?: Array<{ thumburl?: string; url?: string; mime?: string }>;
};

function pagesOf(data: Record<string, unknown>): WikiPage[] {
  const query = data.query as { pages?: Record<string, WikiPage> } | undefined;
  return Object.values(query?.pages ?? {});
}

// The lead photo of the Wikipedia article whose title matches the query.
function wikiPhotos(query: string): Promise<string[]> {
  const url =
    "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1" +
    "&prop=pageimages&piprop=thumbnail&pithumbsize=960&titles=" +
    encodeURIComponent(query);
  return getJson(url).then((data) => pagesOf(data).flatMap((page) => urls(page.thumbnail?.source)));
}

// Photos from a Wikipedia title search, then Wikimedia Commons. These public
// endpoints allow browser requests with origin=*, so no server is needed.
function searchPhotos(query: string): Promise<string[]> {
  const search = encodeURIComponent(query);
  return Promise.all([
    getJson(
      "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search" +
        `&gsrsearch=${search}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=960`,
    ),
    getJson(
      "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search" +
        `&gsrsearch=${search}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url%7Cmime&iiurlwidth=960`,
    ),
  ]).then(([found, commons]) => [
    ...pagesOf(found).flatMap((page) => urls(page.thumbnail?.source)),
    ...pagesOf(commons).flatMap((page) =>
      (page.imageinfo ?? []).flatMap((info) =>
        /^image\/(jpeg|png|webp|gif)$/i.test(info.mime ?? "")
          ? urls(info.thumburl, info.url)
          : [],
      ),
    ),
  ]);
}

/**
 * Photo URLs for a query: the Wikipedia article with that exact title first
 * (right for a named place, dish or product), then a Wikipedia and Commons
 * search. Failures are retried next time.
 */
function searchImages(query: string): Promise<string[]> {
  let request = searches.get(query);
  if (!request) {
    request = Promise.all([
      wikiPhotos(query).catch((): string[] => []),
      searchPhotos(query).catch((): string[] => []),
    ]).then(([lead, found]) => {
      const all = [...new Set([...lead, ...found])];
      if (!all.length) searches.delete(query);
      return all;
    });
    if (searches.size > 200) searches.delete(searches.keys().next().value!);
    searches.set(query, request);
  }
  return request;
}

/** Search results for `query`, or undefined while waiting. The query settles first: it may still be streaming. */
function useImageSearch(query: string | null): string[] | undefined {
  const [result, setResult] = useState<{ query: string; images: string[] } | null>(null);
  useEffect(() => {
    if (!query) return;
    let active = true;
    const timer = setTimeout(() => {
      searchImages(query).then((images) => {
        if (active) setResult({ query, images });
      });
    }, 500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);
  return query && result?.query === query ? result.images : undefined;
}

type PhotoProps = { query: string; aspectRatio?: number | null; radius?: unknown; fit?: string | null };

/** The best search result for query, moving on to the next when one fails to load. */
function Photo(props: PhotoProps) {
  const alt = typeof props.query === "string" ? props.query.trim() : "";
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const needSearch = alt.length > 2;
  const found = useImageSearch(needSearch ? alt : null);
  const current = found?.find((url) => !failed.includes(url));
  const settled = !current && (!needSearch || found !== undefined);
  const ratio = typeof props.aspectRatio === "number" && props.aspectRatio > 0.2 && props.aspectRatio < 5 ? props.aspectRatio : 1.5;
  return (
    <div
      className={cx("iui-image", PHOTO_MARKER, props.fit === "contain" && "is-contain", loaded === current && "is-loaded")}
      style={{ aspectRatio: ratio, borderRadius: radius(props.radius ?? "lg") }}
      role={current ? undefined : "img"}
      aria-label={current ? undefined : alt}
    >
      {current ? (
        <img
          key={current}
          src={current}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(current)}
          onError={() => setFailed((list) => [...list, current])}
        />
      ) : settled ? (
        <ImageIcon aria-hidden className="iui-image-empty" strokeWidth={1.5} />
      ) : null}
    </div>
  );
}

const fit = z.enum(["cover", "contain"]).optional();

export const SearchImage = defineComponent({
  name: "SearchImage",
  props: z.object({ query: z.string(), aspectRatio: z.number().optional(), radius: radiusSchema.optional(), fit }),
  description:
    'A real photo the app finds for query; it needs no URL and no tool. Name the exact thing in 2 to 4 words: "Belém Tower Lisbon", "iPhone 17", "pastel de nata". Use one for every place, dish, product or thing with a look.',
  component: ({ props }) => <Photo {...props} />,
});
