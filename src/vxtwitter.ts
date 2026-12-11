import { photoUrl, PostUnavailableError } from "./fxtwitter.js";
import type { Post, PostMedia } from "./types.js";

// Another public mirror of X, like fxtwitter. It returns posts marked as sensitive (18+),
// which fxtwitter and X's embed endpoint don't give out without a login.
const API = "https://api.vxtwitter.com/Twitter/status";
// Its Cloudflare blocks clients pretending to be a browser; an honest bot name gets through.
const USER_AGENT = "x-content-parser-bot/1.0 (Telegram bot)";

export async function fetchPostVx(statusId: string, fetchImpl: typeof fetch = fetch): Promise<Post> {
  let res: Response;
  try {
    res = await fetchImpl(`${API}/${statusId}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new PostUnavailableError(`vxtwitter request failed: ${String(err)}`, 503);
  }
  // Missing posts come back as an HTML error or block page, not JSON.
  const body: any = await res.json().catch(() => null);
  if (!res.ok || !body?.tweetID || !body.user_screen_name) {
    throw new PostUnavailableError(`vxtwitter: HTTP ${res.status}`, res.status === 404 || res.status === 403 ? 404 : res.status || 502);
  }
  return toPostVx(body);
}

/** Converts a vxtwitter response into our Post. Exported for tests. */
export function toPostVx(t: any): Post {
  const screenName: string = t.user_screen_name ?? "";
  const quote = t.qrt?.tweetID ? toPostVx(t.qrt) : t.qrtURL ? ("unavailable" as const) : undefined;

  return {
    id: String(t.tweetID),
    url: `https://x.com/${screenName || "i"}/status/${t.tweetID}`,
    text: stripMediaLinks(t.text ?? ""),
    author: { name: t.user_name ?? screenName, screenName, url: `https://x.com/${screenName}` },
    likes: t.likes,
    reposts: t.retweets,
    replies: t.replies,
    media: toMedia(t.media_extended),
    quote,
  };
}

/** vxtwitter sometimes leaves the t.co link to the post's own media at the end of the text. */
function stripMediaLinks(text: string): string {
  return text.replace(/\s*https:\/\/t\.co\/\w+\s*$/, "").trim();
}

function toMedia(items: any[] | undefined): PostMedia[] {
  const out: PostMedia[] = [];
  for (const m of items ?? []) {
    if (!m?.url) continue;
    const width = m.size?.width;
    const height = m.size?.height;
    if (m.type === "image") {
      out.push({ kind: "photo", url: photoUrl(m.url), width, height });
    } else if (m.type === "video" || m.type === "gif") {
      out.push({
        kind: m.type,
        url: m.url,
        // vxtwitter gives one mp4; its size is checked with a HEAD request before sending.
        formats: [{ url: m.url }],
        thumbnailUrl: m.thumbnail_url ?? undefined,
        width,
        height,
        duration: m.duration_millis ? m.duration_millis / 1000 : undefined,
      });
    }
  }
  return out;
}
