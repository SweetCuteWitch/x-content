import { describe, expect, it } from "vitest";
import { PostUnavailableError } from "../src/fxtwitter.js";
import { fetchPostSyndication, syndicationToken, toPostSyndication, withFallback } from "../src/syndication.js";
import type { Post } from "../src/types.js";

// Real response for status 1964084223871971826 (trimmed).
const photoTweet = {
  __typename: "Tweet",
  favorite_count: 2724,
  possibly_sensitive: false,
  display_text_range: [0, 0],
  entities: { media: [{ url: "https://t.co/qRY485mz9N" }] },
  id_str: "1964084223871971826",
  text: "https://t.co/qRY485mz9N",
  user: { name: "Volt 🇵🇸", screen_name: "vo1twasdowned" },
  mediaDetails: [
    {
      media_url_https: "https://pbs.twimg.com/media/G0HULMeWMAA-IGM.png",
      original_info: { height: 515, width: 736 },
      type: "photo",
    },
  ],
  conversation_count: 5,
};

// Shaped after X's syndication format for videos and links.
const videoTweet = {
  __typename: "Tweet",
  favorite_count: 10,
  possibly_sensitive: true,
  display_text_range: [11, 52],
  entities: {
    urls: [{ url: "https://t.co/abc", expanded_url: "https://example.com/page" }],
    media: [{ url: "https://t.co/media" }],
  },
  id_str: "555",
  text: "@somebody1 Tom &amp; Jerry 😀 see https://t.co/abc ok https://t.co/media",
  user: { name: "Some One", screen_name: "someone" },
  mediaDetails: [
    {
      type: "video",
      media_url_https: "https://pbs.twimg.com/thumb.jpg",
      original_info: { width: 1280, height: 720 },
      video_info: {
        duration_millis: 12500,
        variants: [
          { content_type: "application/x-mpegURL", url: "https://video.twimg.com/pl.m3u8" },
          { bitrate: 832000, content_type: "video/mp4", url: "https://video.twimg.com/mid.mp4" },
          { bitrate: 2176000, content_type: "video/mp4", url: "https://video.twimg.com/best.mp4" },
        ],
      },
    },
    { type: "animated_gif", media_url_https: "https://pbs.twimg.com/g.jpg", video_info: { variants: [{ bitrate: 0, content_type: "video/mp4", url: "https://video.twimg.com/g.mp4" }] } },
  ],
  quoted_tweet: { __typename: "Tweet", id_str: "1", text: "quoted", display_text_range: [0, 6], user: { name: "Q", screen_name: "q" } },
};

describe("syndicationToken", () => {
  it("matches X's embed script", () => {
    // Value computed with the same formula as react-tweet / platform.twitter.com.
    expect(syndicationToken("20")).toBe(((20 / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, ""));
    expect(syndicationToken("1964084223871971826")).toMatch(/^[0-9a-z]+$/);
  });
});

describe("toPostSyndication", () => {
  it("reads a photo post and drops the t.co link to the media", () => {
    const post = toPostSyndication(photoTweet);
    expect(post).toMatchObject({
      id: "1964084223871971826",
      url: "https://x.com/vo1twasdowned/status/1964084223871971826",
      text: "",
      author: { name: "Volt 🇵🇸", screenName: "vo1twasdowned", url: "https://x.com/vo1twasdowned" },
      likes: 2724,
      replies: 5,
    });
    expect(post.media).toEqual([
      { kind: "photo", url: "https://pbs.twimg.com/media/G0HULMeWMAA-IGM.png?name=large", width: 736, height: 515 },
    ]);
  });

  it("reads videos, GIFs, expanded links, entities and the quote", () => {
    const post = toPostSyndication(videoTweet);
    expect(post.text).toBe("Tom & Jerry 😀 see https://example.com/page ok");
    expect(post.media.map((m) => m.kind)).toEqual(["video", "gif"]);
    const v = post.media[0];
    expect(v.kind === "video" && v.formats.map((f) => f.url)).toEqual(["https://video.twimg.com/mid.mp4", "https://video.twimg.com/best.mp4"]);
    expect(v.kind === "video" && [v.url, v.duration, v.thumbnailUrl]).toEqual(["https://video.twimg.com/best.mp4", 12.5, "https://pbs.twimg.com/thumb.jpg"]);
    expect(post.quote).toMatchObject({ id: "1", text: "quoted", author: { screenName: "q" } });
  });
});

describe("fetchPostSyndication", () => {
  const respond = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("returns the post", async () => {
    expect((await fetchPostSyndication("1964084223871971826", respond(photoTweet))).author.screenName).toBe("vo1twasdowned");
  });

  it("treats a tombstone and an empty 404 as not found", async () => {
    for (const f of [respond({ __typename: "TweetTombstone" }), respond({}, 404)]) {
      const err = await fetchPostSyndication("1", f).catch((e) => e);
      expect(err).toBeInstanceOf(PostUnavailableError);
      expect(err.code).toBe(404);
    }
  });
});

describe("withFallback", () => {
  const post = { id: "1" } as Post;

  it("uses the second source when the first fails", async () => {
    const get = withFallback(async () => { throw new PostUnavailableError("NOT_FOUND", 404); }, async () => post, () => {});
    expect(await get("1")).toBe(post);
  });

  it("does not call the second source when the first works", async () => {
    let called = false;
    const get = withFallback(async () => post, async () => { called = true; return post; }, () => {});
    await get("1");
    expect(called).toBe(false);
  });

  it("reports the first error when both fail", async () => {
    const first = new PostUnavailableError("PRIVATE_TWEET", 401);
    const get = withFallback(async () => { throw first; }, async () => { throw new Error("second"); }, () => {});
    expect(await get("1").catch((e) => e)).toBe(first);
  });
});
