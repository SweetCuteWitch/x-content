import type { Post, PostMedia, VideoFormat } from "./types.js";

const API = "https://api.fxtwitter.com";
const USER_AGENT = "x-content-parser-bot/1.0 (Telegram bot)";

export class PostUnavailableError extends Error {
  constructor(
    message: string,
    /** HTTP-like code from fxtwitter: 401 private, 404 not found / deleted, 5xx upstream trouble. */
    readonly code: number,
  ) {
    super(message);
  }
}

/** Loads a post by id. Throws PostUnavailableError when it cannot be shown. */
export async function fetchPost(statusId: string, fetchImpl: typeof fetch = fetch): Promise<Post> {
  let res: Response;
  try {
    res = await fetchImpl(`${API}/status/${statusId}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new PostUnavailableError(`fxtwitter request failed: ${String(err)}`, 503);
  }

  let body: any;
  try {
    body = await res.json();
  } catch {
    throw new PostUnavailableError(`fxtwitter returned non-JSON (HTTP ${res.status})`, res.status || 502);
  }

  if (body?.code !== 200 || !body.tweet) {
    throw new PostUnavailableError(body?.message ?? `HTTP ${res.status}`, body?.code ?? res.status);
  }
  return toPost(body.tweet);
}

/** Converts fxtwitter's `tweet` object into our Post. Exported for tests. */
export function toPost(t: any): Post {
  const quote = t.quote
    ? t.quote.type === "tombstone" || !t.quote.author
      ? ("unavailable" as const)
      : toPost(t.quote)
    : undefined;

  return {
    id: String(t.id),
    url: t.url ?? `https://x.com/i/status/${t.id}`,
    text: t.text ?? "",
    author: {
      name: t.author?.name ?? t.author?.screen_name ?? "",
      screenName: t.author?.screen_name ?? "",
      url: t.author?.url ?? `https://x.com/${t.author?.screen_name ?? ""}`,
    },
    likes: t.likes,
    // The v1 API calls them "retweets", the newer schema "reposts".
    reposts: t.reposts ?? t.retweets,
    replies: t.replies,
    views: t.views,
    media: toMedia(t.media),
    quote,
  };
}

function toMedia(media: any): PostMedia[] {
  if (!media) return [];
  // `all` keeps the original order of photos and videos; fall back to the separate lists.
  const items: any[] = media.all ?? [...(media.photos ?? []), ...(media.videos ?? [])];
  const out: PostMedia[] = [];

  for (const m of items) {
    if (m.type === "photo") {
      out.push({ kind: "photo", url: photoUrl(m.url), width: m.width, height: m.height });
    } else if (m.type === "video" || m.type === "gif") {
      const formats: VideoFormat[] = (m.formats ?? [])
        .filter((f: any) => f?.url && isMp4(f) && (!f.codec || f.codec === "h264"))
        .map((f: any) => ({ url: f.url, bitrate: f.bitrate, size: f.size, width: f.width, height: f.height }));
      if (!formats.length && m.url) {
        formats.push({ url: m.url, size: m.filesize, width: m.width, height: m.height });
      }
      out.push({
        kind: m.type,
        url: m.url,
        formats,
        thumbnailUrl: m.thumbnail_url ?? undefined,
        width: m.width,
        height: m.height,
        duration: m.duration,
      });
    }
    // mosaic_photo is a collage of photos that are already in the list, skip it.
  }
  return out;
}

/**
 * fxtwitter links the original file (?name=orig), which can be a PNG over Telegram's 5 MB limit
 * for photos sent by URL. "large" is at most 2048 px on the long side, which is plenty in a chat.
 */
export function photoUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname !== "pbs.twimg.com") return url;
    u.searchParams.set("name", "large");
    return u.toString();
  } catch {
    return url;
  }
}

function isMp4(f: any): boolean {
  if (f.container) return f.container === "mp4";
  return /\.mp4(\?|$)/i.test(f.url);
}
