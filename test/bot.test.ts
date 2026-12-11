import { describe, expect, it } from "vitest";
import { handleUpdate, type BotDeps } from "../src/bot.js";
import { PostUnavailableError } from "../src/fxtwitter.js";
import { TelegramError, type Telegram } from "../src/telegram.js";
import type { Post, TgMessage } from "../src/types.js";

interface Call {
  method: string;
  params: Record<string, any>;
  files?: string[];
}

/** Records calls; `fail` makes the listed methods fail when sent by URL (not by upload). */
function fakeTelegram(fail: { byUrl?: string[]; always?: string[] } = {}) {
  const calls: Call[] = [];
  let nextId = 100;
  const respond = (method: string): any => {
    if (fail.always?.includes(method)) throw new TelegramError(method, 400, "Bad Request: something");
    if (method === "sendMediaGroup") return [{ message_id: nextId++ }, { message_id: nextId++ }];
    if (method === "deleteMessage") return true;
    return { message_id: nextId++ };
  };
  const tg: Telegram = {
    async call(method, params) {
      calls.push({ method, params });
      if (fail.byUrl?.includes(method)) throw new TelegramError(method, 400, "Bad Request: failed to get HTTP URL content");
      return respond(method);
    },
    async upload(method, params, files) {
      calls.push({ method, params, files: Object.keys(files) });
      return respond(method);
    },
  };
  return { tg, calls };
}

const message = (text: string, over: Partial<TgMessage> = {}): TgMessage => ({
  message_id: 7,
  chat: { id: -1001, type: "supergroup" },
  from: { id: 1, is_bot: false, first_name: "Аня", last_name: "К" },
  text,
  ...over,
});

const basePost: Post = {
  id: "20",
  url: "https://x.com/jack/status/20",
  text: "just setting up my twttr",
  author: { name: "jack", screenName: "jack", url: "https://x.com/jack" },
  likes: 10,
  media: [],
};

function deps(tg: Telegram, post: Post | Error = basePost, over: Partial<BotDeps> = {}): BotDeps {
  return {
    tg,
    fetchPost: async () => {
      if (post instanceof Error) throw post;
      return post;
    },
    download: async () => new Blob(["x"]),
    log: () => {},
    ...over,
  };
}

const photo = (url: string) => ({ kind: "photo" as const, url });
const video = (url: string, size: number) => ({ kind: "video" as const, url, formats: [{ url, size, bitrate: 1 }], duration: 5 });

describe("handleUpdate", () => {
  it("ignores messages without an X link and messages from bots", async () => {
    const { tg, calls } = fakeTelegram();
    await handleUpdate({ update_id: 1, message: message("привет") }, deps(tg));
    await handleUpdate(
      { update_id: 2, message: message("https://x.com/a/status/1", { from: { id: 2, is_bot: true, first_name: "b" } }) },
      deps(tg),
    );
    expect(calls).toEqual([]);
  });

  it("ignores chats that are not allowed", async () => {
    const { tg, calls } = fakeTelegram();
    await handleUpdate({ update_id: 1, message: message("https://x.com/a/status/1") }, deps(tg, basePost, { allowedChatIds: [5] }));
    expect(calls).toEqual([]);
  });

  it("posts a text-only tweet and deletes the original message", async () => {
    const { tg, calls } = fakeTelegram();
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg));
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "deleteMessage"]);
    expect(calls[0].params.text).toContain('<a href="https://x.com/jack">@jack</a>');
    expect(calls[0].params.text).toContain("от Аня К");
    expect(calls[0].params.parse_mode).toBe("HTML");
    expect(calls[1].params).toEqual({ chat_id: -1001, message_id: 7 });
  });

  it("sends one photo with the post as its caption", async () => {
    const { tg, calls } = fakeTelegram();
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, { ...basePost, media: [photo("p")] }));
    expect(calls[0].method).toBe("sendPhoto");
    expect(calls[0].params.photo).toBe("p");
    expect(calls[0].params.caption).toContain("just setting up my twttr");
  });

  it("sends several items as an album with the caption on the first", async () => {
    const { tg, calls } = fakeTelegram();
    const post = { ...basePost, media: [photo("p1"), video("v", 1000)] };
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, post));
    expect(calls[0].method).toBe("sendMediaGroup");
    expect(calls[0].params.media.map((m: any) => [m.type, m.media])).toEqual([
      ["photo", "p1"],
      ["video", "v"],
    ]);
    expect(calls[0].params.media[0].caption).toContain("@jack");
    expect(calls[0].params.media[1].caption).toBeUndefined();
  });

  it("uploads a video between 20 and 50 MB instead of passing the URL", async () => {
    const { tg, calls } = fakeTelegram();
    const post = { ...basePost, media: [video("v", 30 * 1024 * 1024)] };
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, post));
    expect(calls[0].method).toBe("sendVideo");
    expect(calls[0].params.video).toBe("attach://file0");
    expect(calls[0].files).toEqual(["file0"]);
  });

  it("uploads the files itself when Telegram cannot fetch the URL", async () => {
    const { tg, calls } = fakeTelegram({ byUrl: ["sendPhoto"] });
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, { ...basePost, media: [photo("p")] }));
    expect(calls.map((c) => c.method)).toEqual(["sendPhoto", "sendPhoto", "deleteMessage"]);
    expect(calls[1].params.photo).toBe("attach://file0");
  });

  it("falls back to text with a note when media cannot be sent at all", async () => {
    const { tg, calls } = fakeTelegram({ always: ["sendPhoto"] });
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, { ...basePost, media: [photo("p")] }));
    expect(calls.map((c) => c.method)).toEqual(["sendPhoto", "sendPhoto", "sendMessage", "deleteMessage"]);
    expect(calls[2].params.text).toContain("Медиа не удалось прикрепить");
  });

  it("puts a long text into a separate reply under the media", async () => {
    const { tg, calls } = fakeTelegram();
    const post = { ...basePost, text: "длинно ".repeat(300), media: [photo("p")] };
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg, post));
    expect(calls.map((c) => c.method)).toEqual(["sendPhoto", "sendMessage", "deleteMessage"]);
    expect(calls[0].params.caption).not.toContain("длинно");
    expect(calls[1].params.text).toContain("длинно");
    expect(calls[1].params.reply_parameters.message_id).toBe(100);
  });

  it("keeps the topic and the replied-to message of the original", async () => {
    const { tg, calls } = fakeTelegram();
    const msg = message("https://x.com/jack/status/20", {
      is_topic_message: true,
      message_thread_id: 55,
      reply_to_message: { message_id: 40 },
    });
    await handleUpdate({ update_id: 1, message: msg }, deps(tg));
    expect(calls[0].params.message_thread_id).toBe(55);
    expect(calls[0].params.reply_parameters).toEqual({ message_id: 40, allow_sending_without_reply: true });
  });

  it("does not treat the topic's root message as a reply", async () => {
    const { tg, calls } = fakeTelegram();
    const msg = message("https://x.com/jack/status/20", {
      is_topic_message: true,
      message_thread_id: 55,
      reply_to_message: { message_id: 55 },
    });
    await handleUpdate({ update_id: 1, message: msg }, deps(tg));
    expect(calls[0].params.reply_parameters).toBeUndefined();
  });

  it("keeps the original and explains when the post is unavailable", async () => {
    const { tg, calls } = fakeTelegram();
    await handleUpdate(
      { update_id: 1, message: message("https://x.com/jack/status/20") },
      deps(tg, new PostUnavailableError("PRIVATE_TWEET", 401)),
    );
    expect(calls.map((c) => c.method)).toEqual(["sendMessage"]);
    expect(calls[0].params.text).toContain("аккаунт закрыт");
  });

  it("handles channel posts and does not name the channel under its own post", async () => {
    const { tg, calls } = fakeTelegram();
    const post: TgMessage = {
      message_id: 9,
      chat: { id: -1002, type: "channel" },
      sender_chat: { id: -1002, title: "Мой канал" },
      text: "https://x.com/jack/status/20",
    };
    await handleUpdate({ update_id: 1, channel_post: post }, deps(tg));
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "deleteMessage"]);
    expect(calls[0].params.chat_id).toBe(-1002);
    expect(calls[0].params.text).not.toContain("Мой канал");
    expect(calls[0].params.text).not.toContain(" · от ");
    expect(calls[1].params).toEqual({ chat_id: -1002, message_id: 9 });
  });

  it("shows the admin's signature on channel posts when the channel has them", async () => {
    const { tg, calls } = fakeTelegram();
    const post: TgMessage = {
      message_id: 9,
      chat: { id: -1002, type: "channel" },
      sender_chat: { id: -1002, title: "Мой канал" },
      author_signature: "Аня",
      text: "https://x.com/jack/status/20",
    };
    await handleUpdate({ update_id: 1, channel_post: post }, deps(tg));
    expect(calls[0].params.text).toContain(" · от Аня");
  });

  it("still succeeds when the bot may not delete messages", async () => {
    const { tg, calls } = fakeTelegram({ always: ["deleteMessage"] });
    await handleUpdate({ update_id: 1, message: message("https://x.com/jack/status/20") }, deps(tg));
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "deleteMessage"]);
  });
});
