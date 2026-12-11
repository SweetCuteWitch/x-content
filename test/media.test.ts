import { describe, expect, it } from "vitest";
import { chooseVideoFormat, planMedia } from "../src/media.js";
import type { Post, PostMedia } from "../src/types.js";

const MB = 1024 * 1024;
type Video = Extract<PostMedia, { kind: "video" | "gif" }>;

const video = (formats: Video["formats"], over: Partial<Video> = {}): Video => ({
  kind: "video",
  url: formats[0]?.url ?? "https://video.twimg.com/x.mp4",
  formats,
  thumbnailUrl: "https://pbs.twimg.com/thumb.jpg",
  duration: 30,
  ...over,
});

const noProbe = async () => undefined;

describe("chooseVideoFormat", () => {
  it("takes the best quality that Telegram can fetch by URL", async () => {
    const v = video([
      { url: "low", bitrate: 300_000, size: 2 * MB },
      { url: "high", bitrate: 2_000_000, size: 30 * MB },
      { url: "mid", bitrate: 900_000, size: 10 * MB },
    ]);
    expect(await chooseVideoFormat(v, noProbe)).toEqual({ format: expect.objectContaining({ url: "mid" }), upload: false });
  });

  it("uploads when every variant is over 20 MB but one fits 50 MB", async () => {
    const v = video([
      { url: "high", bitrate: 2_000_000, size: 80 * MB },
      { url: "mid", bitrate: 900_000, size: 40 * MB },
    ]);
    expect(await chooseVideoFormat(v, noProbe)).toEqual({ format: expect.objectContaining({ url: "mid" }), upload: true });
  });

  it("gives up when everything is over 50 MB", async () => {
    expect(await chooseVideoFormat(video([{ url: "big", bitrate: 1, size: 60 * MB }]), noProbe)).toBeNull();
  });

  it("asks for the size with HEAD when fxtwitter has none", async () => {
    const sizes: Record<string, number> = { high: 25 * MB, low: 5 * MB };
    const v = video([
      { url: "high", bitrate: 2_000_000 },
      { url: "low", bitrate: 500_000 },
    ]);
    const choice = await chooseVideoFormat(v, async (u) => sizes[u]);
    expect(choice?.format.url).toBe("low");
  });

  it("estimates the size from bitrate and duration when HEAD gives nothing", async () => {
    // 10 Mbit/s × 30 s ≈ 37.5 MB, 1 Mbit/s × 30 s ≈ 3.75 MB
    const v = video([
      { url: "high", bitrate: 10_000_000 },
      { url: "low", bitrate: 1_000_000 },
    ]);
    expect((await chooseVideoFormat(v, noProbe))?.format.url).toBe("low");
  });
});

describe("planMedia", () => {
  const post = (media: PostMedia[]): Post => ({
    id: "1",
    url: "u",
    text: "",
    author: { name: "a", screenName: "a", url: "u" },
    media,
  });

  it("keeps order and sends GIFs as animations", async () => {
    const plan = await planMedia(
      post([
        { kind: "photo", url: "p1" },
        video([{ url: "g", size: MB }], { kind: "gif" }),
      ]),
      noProbe,
    );
    expect(plan.items.map((i) => [i.type, i.url])).toEqual([
      ["photo", "p1"],
      ["animation", "g"],
    ]);
    expect(plan.notes).toEqual([]);
  });

  it("replaces a too big video with its preview and a note", async () => {
    const plan = await planMedia(post([video([{ url: "big", size: 99 * MB }])]), noProbe);
    expect(plan.items).toEqual([{ type: "photo", url: "https://pbs.twimg.com/thumb.jpg", upload: false }]);
    expect(plan.notes[0]).toContain("больше 50 МБ");
  });
});
