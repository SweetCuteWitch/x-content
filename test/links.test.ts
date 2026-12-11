import { describe, expect, it } from "vitest";
import { findStatusLinks, lastStatusId, senderComment } from "../src/links.js";
import type { TgMessage } from "../src/types.js";

const msg = (text: string, extra: Partial<TgMessage> = {}): TgMessage => ({
  message_id: 1,
  chat: { id: -100, type: "supergroup" },
  text,
  ...extra,
});

describe("lastStatusId", () => {
  it.each([
    ["https://x.com/jack/status/20", "20"],
    ["https://twitter.com/jack/status/20?s=46&t=abc", "20"],
    ["x.com/jack/status/20", "20"],
    ["https://mobile.twitter.com/jack/status/20", "20"],
    ["https://www.x.com/jack/status/20/photo/1", "20"],
    ["https://x.com/i/web/status/1234567890123456789", "1234567890123456789"],
    ["https://fxtwitter.com/jack/status/20", "20"],
    ["https://vxtwitter.com/jack/status/20", "20"],
    ["https://fixupx.com/jack/status/20", "20"],
  ])("finds the id in %s", (text, id) => {
    expect(lastStatusId(msg(text))).toBe(id);
  });

  it("ignores messages without X links", () => {
    expect(lastStatusId(msg("hello https://example.com/status/20"))).toBeNull();
    expect(lastStatusId(msg("https://x.com/jack"))).toBeNull();
    expect(lastStatusId(msg("https://notx.com/jack/status/20"))).toBeNull();
  });

  it("takes the last of several links", () => {
    expect(lastStatusId(msg("https://x.com/a/status/1 и https://x.com/b/status/2"))).toBe("2");
  });

  it("reads links hidden behind text and orders them by position", () => {
    const m = msg("вот пост и ещё https://x.com/a/status/1", {
      entities: [{ type: "text_link", offset: 0, length: 3, url: "https://x.com/b/status/2" }],
    });
    expect(findStatusLinks(m).map((l) => l.statusId)).toEqual(["2", "1"]);
    expect(lastStatusId(m)).toBe("1");
  });

  it("reads captions of media messages", () => {
    const m: TgMessage = { message_id: 1, chat: { id: 1, type: "group" }, caption: "https://x.com/a/status/7" };
    expect(lastStatusId(m)).toBe("7");
  });
});

describe("senderComment", () => {
  it("is empty for a bare link", () => {
    expect(senderComment(msg("https://x.com/jack/status/20?s=20"))).toBe("");
  });

  it("keeps the text around the link", () => {
    expect(senderComment(msg("смотрите https://x.com/jack/status/20 жесть"))).toBe("смотрите жесть");
  });
});
