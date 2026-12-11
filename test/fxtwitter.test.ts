import { describe, expect, it } from "vitest";
import { fetchPost, photoUrl, PostUnavailableError, toPost } from "../src/fxtwitter.js";

// Real response of https://api.fxtwitter.com/status/20 (trimmed).
const textTweet = {
  url: "https://x.com/jack/status/20",
  id: "20",
  text: "just setting up my twttr",
  author: { screen_name: "jack", url: "https://x.com/jack", name: "jack" },
  replies: 19258,
  retweets: 126115,
  likes: 325092,
  views: null,
};

// Shaped after FxEmbed's APIVideoSchema / APIPhotoSchema.
const mediaTweet = {
  url: "https://x.com/someone/status/5",
  id: "5",
  text: "look",
  author: { screen_name: "someone", url: "https://x.com/someone", name: "Some One" },
  likes: 1,
  reposts: 2,
  replies: 3,
  media: {
    all: [
      { type: "photo", url: "https://pbs.twimg.com/media/A.png?name=orig", width: 736, height: 515 },
      {
        type: "video",
        url: "https://video.twimg.com/v/best.mp4",
        thumbnail_url: "https://pbs.twimg.com/thumb.jpg",
        width: 1280,
        height: 720,
        duration: 12.5,
        formats: [
          { container: "m3u8", url: "https://video.twimg.com/v/pl.m3u8" },
          { container: "mp4", codec: "h264", bitrate: 832000, url: "https://video.twimg.com/v/mid.mp4", width: 640, height: 360 },
          { container: "mp4", codec: "hevc", bitrate: 2000000, url: "https://video.twimg.com/v/hevc.mp4" },
          { container: "mp4", codec: "h264", bitrate: 2176000, url: "https://video.twimg.com/v/best.mp4", width: 1280, height: 720 },
        ],
      },
      { type: "gif", url: "https://video.twimg.com/g.mp4", width: 400, height: 300, duration: 0, formats: [] },
    ],
  },
  quote: { type: "tombstone", provider: "twitter", reason: "deleted", message: "This post was deleted" },
};

describe("toPost", () => {
  it("reads a text-only post, including v1 'retweets'", () => {
    const post = toPost(textTweet);
    expect(post).toMatchObject({
      id: "20",
      url: "https://x.com/jack/status/20",
      text: "just setting up my twttr",
      author: { name: "jack", screenName: "jack", url: "https://x.com/jack" },
      reposts: 126115,
      media: [],
    });
    expect(post.quote).toBeUndefined();
  });

  it("keeps media order, only mp4/h264 video variants, and marks a deleted quote", () => {
    const post = toPost(mediaTweet);
    expect(post.media.map((m) => m.kind)).toEqual(["photo", "video", "gif"]);
    expect(post.media[0].url).toBe("https://pbs.twimg.com/media/A.png?name=large");
    const video = post.media[1];
    expect(video.kind === "video" && video.formats.map((f) => f.url)).toEqual([
      "https://video.twimg.com/v/mid.mp4",
      "https://video.twimg.com/v/best.mp4",
    ]);
    const gif = post.media[2];
    expect(gif.kind === "gif" && gif.formats).toEqual([
      { url: "https://video.twimg.com/g.mp4", size: undefined, width: 400, height: 300 },
    ]);
    expect(post.quote).toBe("unavailable");
  });

  it("reads a quoted post", () => {
    const post = toPost({ ...textTweet, quote: { ...mediaTweet, quote: undefined } });
    expect(post.quote).toMatchObject({ id: "5", author: { screenName: "someone" } });
  });
});

describe("photoUrl", () => {
  it("asks twimg for the large size", () => {
    expect(photoUrl("https://pbs.twimg.com/media/A.jpg")).toBe("https://pbs.twimg.com/media/A.jpg?name=large");
  });
  it("leaves other hosts alone", () => {
    expect(photoUrl("https://example.com/a.jpg?name=orig")).toBe("https://example.com/a.jpg?name=orig");
  });
});

describe("fetchPost", () => {
  const respond = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("returns the post", async () => {
    const post = await fetchPost("20", respond({ code: 200, message: "OK", tweet: textTweet }));
    expect(post.id).toBe("20");
  });

  it("throws with fxtwitter's code when the post is unavailable", async () => {
    const err = await fetchPost("1", respond({ code: 404, message: "NOT_FOUND" }, 404)).catch((e) => e);
    expect(err).toBeInstanceOf(PostUnavailableError);
    expect(err.code).toBe(404);
  });

  it("throws when the network fails", async () => {
    const failing = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const err = await fetchPost("1", failing).catch((e) => e);
    expect(err).toBeInstanceOf(PostUnavailableError);
  });
});
