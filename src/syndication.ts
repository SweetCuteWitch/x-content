import { photoUrl, PostUnavailableError } from "./fxtwitter.js";
import type { Post, PostMedia } from "./types.js";

// X's own endpoint behind embedded posts (publish.twitter.com / react-tweet). No login needed,
// and it sometimes returns posts that fxtwitter can't, e.g. ones marked as sensitive (18+).
const API = "https://cdn.syndication.twimg.com/tweet-result";

/** The endpoint wants a token derived from the id; this is how X's embed script computes it. */
export function syndicationToken(statusId: string): string {
  return ((Number(statusId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

export async function fetchPostSyndication(statusId: string, fetchImpl: typeof fetch = fetch): Promise<Post> {
  const url = `${API}?id=${statusId}&lang=en&token=${syndicationToken(statusId)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; x-content-parser-bot/1.0)", Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new PostUnavailableError(`syndication request failed: ${String(err)}`, 503);
  }
  const body: any = await res.json().catch(() => null);
  if (!res.ok || !body || body.__typename !== "Tweet" || !body.user) {
    const code = res.status === 404 || body?.__typename === "TweetTombstone" ? 404 : res.status || 502;
    throw new PostUnavailableError(`syndication: HTTP ${res.status} ${body?.__typename ?? ""}`.trim(), code);
  }
  return toPostSyndication(body);
}

/** Converts a syndication `Tweet` into our Post. Exported for tests. */
export function toPostSyndication(t: any): Post {
  const screenName: string = t.user?.screen_name ?? "";
  const quote = t.quoted_tweet
    ? t.quoted_tweet.__typename === "Tweet" || t.quoted_tweet.user
      ? toPostSyndication(t.quoted_tweet)
      : ("unavailable" as const)
    : undefined;

  return {
    id: String(t.id_str),
    url: `https://x.com/${screenName || "i"}/status/${t.id_str}`,
    text: postText(t),
    author: { name: t.user?.name ?? screenName, screenName, url: `https://x.com/${screenName}` },
    likes: t.favorite_count,
    replies: t.conversation_count,
    media: toMedia(t.mediaDetails),
    quote,
  };
}

function postText(t: any): string {
  // Long posts ("notes") carry the full text separately.
  const note = t.note_tweet?.note_tweet_results?.result;
  let text: string = note?.text ?? t.text ?? "";
  let urls: any[] = note?.entity_set?.urls ?? t.entities?.urls ?? [];

  if (!note && Array.isArray(t.display_text_range)) {
    // The range start (in code points) skips the @mentions a reply begins with. The end is not
    // used: the trailing media link is cut below by its exact URL, which is safer than counting.
    const [start] = t.display_text_range;
    text = Array.from(text).slice(start).join("");
  }
  for (const u of urls) {
    if (u?.url && u?.expanded_url) text = text.split(u.url).join(u.expanded_url);
  }
  // Media links that are still in the text (e.g. when there is no range).
  for (const m of t.entities?.media ?? []) {
    if (m?.url) text = text.split(m.url).join("");
  }
  return unescapeHtml(text).trim();
}

function unescapeHtml(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

function toMedia(details: any[] | undefined): PostMedia[] {
  const out: PostMedia[] = [];
  for (const m of details ?? []) {
    const size = m.original_info ?? {};
    if (m.type === "photo") {
      out.push({ kind: "photo", url: photoUrl(m.media_url_https), width: size.width, height: size.height });
    } else if (m.type === "video" || m.type === "animated_gif") {
      const formats = (m.video_info?.variants ?? [])
        .filter((v: any) => v?.url && v.content_type === "video/mp4")
        .map((v: any) => ({ url: v.url, bitrate: v.bitrate }));
      if (!formats.length) continue;
      const best = [...formats].sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
      out.push({
        kind: m.type === "animated_gif" ? "gif" : "video",
        url: best.url,
        formats,
        thumbnailUrl: m.media_url_https,
        width: size.width,
        height: size.height,
        duration: m.video_info?.duration_millis ? m.video_info.duration_millis / 1000 : undefined,
      });
    }
  }
  return out;
}

/**
 * fxtwitter first (fuller data: reposts, views), then X's embed endpoint when fxtwitter
 * can't get the post. If both fail, the fxtwitter error is reported (its codes are clearer).
 */
export function withFallback(
  primary: (id: string) => Promise<Post>,
  fallback: (id: string) => Promise<Post>,
  log: (...args: unknown[]) => void = console.log,
): (id: string) => Promise<Post> {
  return async (id) => {
    try {
      return await primary(id);
    } catch (first) {
      log("fxtwitter failed, trying syndication", id, String(first));
      try {
        return await fallback(id);
      } catch (second) {
        log("syndication failed too", id, String(second));
        throw first;
      }
    }
  };
}
