import { describe, expect, it } from "vitest";
import { CAPTION_LIMIT, fitsCaption, postParts, render, shortCaption, truncate, visibleLength } from "../src/format.js";
import type { Post } from "../src/types.js";

const post = (over: Partial<Post> = {}): Post => ({
  id: "20",
  url: "https://x.com/jack/status/20",
  text: "just setting up my <twttr> & more",
  author: { name: "jack", screenName: "jack", url: "https://x.com/jack" },
  likes: 325092,
  reposts: 126115,
  replies: 0,
  media: [],
  ...over,
});

describe("render", () => {
  it("puts the nick with a link first, then the escaped text, then the footer", () => {
    const html = render(postParts(post(), { senderName: "Аня" }), 4096);
    expect(html.startsWith('<a href="https://x.com/jack">@jack</a>\n\njust setting up my &lt;twttr&gt; &amp; more')).toBe(
      true,
    );
    expect(html).toContain('<a href="https://x.com/jack/status/20">Открыть в X</a> · от Аня');
    expect(html).toContain("❤️");
    expect(html).not.toContain("💬"); // zero replies are not shown
  });

  it("shows the quoted post in a blockquote", () => {
    const quoted = post({ id: "1", url: "https://x.com/b/status/1", text: "original", author: { name: "B", screenName: "b", url: "https://x.com/b" } });
    const html = render(postParts(post({ quote: quoted })), 4096);
    expect(html).toContain('<blockquote><a href="https://x.com/b">@b</a>\noriginal</blockquote>');
  });

  it("says when the quoted post is unavailable", () => {
    expect(render(postParts(post({ quote: "unavailable" })), 4096)).toContain("Цитируемый пост недоступен");
  });

  it("cuts the post's text to fit the limit", () => {
    const html = render(postParts(post({ text: "а".repeat(5000) })), 4096);
    expect(visibleLength(html)).toBeLessThanOrEqual(4096);
    expect(html).toContain("…");
  });

  it("cuts by visible length, not by HTML length", () => {
    const html = render(postParts(post({ text: "<".repeat(2000) })), CAPTION_LIMIT);
    expect(visibleLength(html)).toBeLessThanOrEqual(CAPTION_LIMIT);
    expect(visibleLength(html)).toBeGreaterThan(CAPTION_LIMIT - 5);
  });
});

describe("caption decisions", () => {
  it("fits a short post into a caption", () => {
    expect(fitsCaption(postParts(post()))).toBe(true);
  });

  it("does not fit a long post, and the short caption has no text", () => {
    const parts = postParts(post({ text: "б".repeat(2000) }));
    expect(fitsCaption(parts)).toBe(false);
    expect(shortCaption(parts)).not.toContain("б");
    expect(shortCaption(parts)).toContain("@jack");
  });
});

describe("truncate", () => {
  it("does not split an emoji", () => {
    const out = truncate("ab😀cd", 4);
    expect(out).toBe("ab…");
  });
});
