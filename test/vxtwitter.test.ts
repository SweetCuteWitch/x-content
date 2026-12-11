import { describe, expect, it } from "vitest";
import { PostUnavailableError } from "../src/fxtwitter.js";
import { firstAvailable, type Source } from "../src/sources.js";
import type { Post } from "../src/types.js";
import { fetchPostVx, toPostVx } from "../src/vxtwitter.js";

// Real response for status 2131316620698251293, a post marked as sensitive (trimmed).
const sensitiveVideo = {
  hasMedia: true,
  likes: 187,
  media_extended: [
    {
      duration_millis: 6500,
      size: { height: 1080, width: 1080 },
      thumbnail_url: "https://pbs.twimg.com/amplify_video_thumb/2131312494689849344/img/ljeyZvieS1dzXyNX.jpg",
      type: "video",
      url: "https://video.twimg.com/amplify_video/2131312494689849344/vid/avc1/720x720/DgIEr2sAn55OotNc.mp4",
    },
  ],
  qrt: null,
  qrtURL: null,
  replies: 0,
  retweets: 13,
  text: "Madison loves the feeling~\n\n#animation #blender3d",
  tweetID: "2131316620698251293",
  tweetURL: "https://twitter.com/That1Gurl28/status/2131316620698251293",
  user_name: "That1Gurl28",
  user_screen_name: "That1Gurl28",
};

describe("toPostVx", () => {
  it("reads a video post", () => {
    const post = toPostVx(sensitiveVideo);
    expect(post).toMatchObject({
      id: "2131316620698251293",
      url: "https://x.com/That1Gurl28/status/2131316620698251293",
      text: "Madison loves the feeling~\n\n#animation #blender3d",
      author: { name: "That1Gurl28", screenName: "That1Gurl28", url: "https://x.com/That1Gurl28" },
      likes: 187,
      reposts: 13,
      replies: 0,
    });
    expect(post.quote).toBeUndefined();
    expect(post.media).toEqual([
      {
        kind: "video",
        url: sensitiveVideo.media_extended[0].url,
        formats: [{ url: sensitiveVideo.media_extended[0].url }],
        thumbnailUrl: sensitiveVideo.media_extended[0].thumbnail_url,
        width: 1080,
        height: 1080,
        duration: 6.5,
      },
    ]);
  });

  it("reads photos, a trailing media link, and quotes", () => {
    const post = toPostVx({
      ...sensitiveVideo,
      text: "look https://t.co/AbC123",
      media_extended: [{ type: "image", url: "https://pbs.twimg.com/media/X.jpg", size: { width: 10, height: 20 } }],
      qrt: { ...sensitiveVideo, tweetID: "9", user_screen_name: "q", media_extended: [] },
    });
    expect(post.text).toBe("look");
    expect(post.media).toEqual([{ kind: "photo", url: "https://pbs.twimg.com/media/X.jpg?name=large", width: 10, height: 20 }]);
    expect(post.quote).toMatchObject({ id: "9", author: { screenName: "q" } });
  });

  it("marks a quote that vxtwitter could not load", () => {
    expect(toPostVx({ ...sensitiveVideo, qrtURL: "https://twitter.com/a/status/1" }).quote).toBe("unavailable");
  });
});

describe("fetchPostVx", () => {
  const respond = (body: string, status = 200) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;

  it("returns the post", async () => {
    const post = await fetchPostVx("2131316620698251293", respond(JSON.stringify(sensitiveVideo)));
    expect(post.author.screenName).toBe("That1Gurl28");
  });

  it("treats the HTML block page as not found", async () => {
    const err = await fetchPostVx("1", respond("<!DOCTYPE html><title>Attention Required!</title>", 403)).catch((e) => e);
    expect(err).toBeInstanceOf(PostUnavailableError);
    expect(err.code).toBe(404);
  });
});

describe("firstAvailable", () => {
  const post = (id: string) => ({ id }) as Post;
  const ok = (name: string): Source => ({ name, fetch: async () => post(name) });
  const fail = (name: string, err: Error = new PostUnavailableError("NOT_FOUND", 404)): Source => ({
    name,
    fetch: async () => {
      throw err;
    },
  });

  it("returns the first source that has the post", async () => {
    expect((await firstAvailable([fail("fx"), ok("vx"), ok("syn")], () => {})("1")).id).toBe("vx");
  });

  it("does not ask later sources once one has the post", async () => {
    let asked = false;
    const spy: Source = { name: "syn", fetch: async () => ((asked = true), post("syn")) };
    await firstAvailable([ok("fx"), spy], () => {})("1");
    expect(asked).toBe(false);
  });

  it("throws the first error when every source fails", async () => {
    const first = new PostUnavailableError("PRIVATE_TWEET", 401);
    const err = await firstAvailable([fail("fx", first), fail("vx"), fail("syn")], () => {})("1").catch((e) => e);
    expect(err).toBe(first);
  });
});
