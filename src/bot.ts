import { PostUnavailableError } from "./fxtwitter.js";
import { fitsCaption, MESSAGE_LIMIT, CAPTION_LIMIT, postParts, render, shortCaption } from "./format.js";
import { lastStatusId, senderComment } from "./links.js";
import { planMedia as defaultPlanMedia, UPLOAD_LIMIT, type SendItem } from "./media.js";
import { TelegramError, type Telegram } from "./telegram.js";
import { defaultSources, firstAvailable } from "./sources.js";
import type { Post, TgMessage, TgUpdate } from "./types.js";

export interface BotDeps {
  tg: Telegram;
  /** Chats the bot works in; empty means all. */
  allowedChatIds?: number[];
  fetchPost?: (statusId: string) => Promise<Post>;
  planMedia?: typeof defaultPlanMedia;
  download?: (url: string) => Promise<Blob>;
  log?: (...args: unknown[]) => void;
}

export async function handleUpdate(update: TgUpdate, deps: BotDeps): Promise<void> {
  // Groups send `message`, channels send `channel_post`; both are handled the same way.
  const msg = update.message ?? update.channel_post;
  if (!msg || msg.from?.is_bot) return;
  if (deps.allowedChatIds?.length && !deps.allowedChatIds.includes(msg.chat.id)) return;

  const statusId = lastStatusId(msg);
  if (!statusId) return;

  const log = deps.log ?? console.log;
  const { tg } = deps;
  const common = commonParams(msg);

  let post: Post;
  try {
    post = await (deps.fetchPost ?? firstAvailable(defaultSources, log))(statusId);
  } catch (err) {
    log("fetchPost failed", statusId, err);
    // Keep the original message, the link still works for people.
    await tg.call("sendMessage", {
      ...common,
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
      text: `Не удалось разобрать пост: ${reasonText(err)}`,
      disable_notification: true,
    });
    return;
  }

  const plan = await (deps.planMedia ?? defaultPlanMedia)(post);
  const parts = postParts(post, {
    senderName: senderName(msg),
    senderComment: senderComment(msg) || undefined,
    notes: plan.notes,
  });

  if (!plan.items.length) {
    await sendText(tg, common, render(parts, MESSAGE_LIMIT));
  } else {
    const longText = !fitsCaption(parts);
    const caption = longText ? shortCaption(parts) : render(parts, CAPTION_LIMIT);
    try {
      const firstId = await sendMedia(deps, common, plan.items, caption);
      if (longText) {
        // Full text as a reply to the media, without repeating the counters and links.
        await sendText(
          tg,
          { ...common, reply_parameters: { message_id: firstId, allow_sending_without_reply: true } },
          render({ ...parts, footer: "" }, MESSAGE_LIMIT),
        );
      }
    } catch (err) {
      log("sending media failed, falling back to text", statusId, err);
      const withNote = postParts(post, {
        senderName: senderName(msg),
        senderComment: senderComment(msg) || undefined,
        notes: [...plan.notes, "⚠️ Медиа не удалось прикрепить — смотреть в X по ссылке ниже"],
      });
      await sendText(tg, common, render(withNote, MESSAGE_LIMIT));
    }
  }

  // The post is in the chat now; remove the bare link. Needs the "delete messages" admin right.
  try {
    await tg.call("deleteMessage", { chat_id: msg.chat.id, message_id: msg.message_id });
  } catch (err) {
    log("deleteMessage failed (is the bot an admin with the delete right?)", err);
  }
}

/** Chat, topic and the message the original was replying to, so the post lands in the same place. */
function commonParams(msg: TgMessage): Record<string, unknown> {
  const p: Record<string, unknown> = { chat_id: msg.chat.id };
  if (msg.is_topic_message && msg.message_thread_id) p.message_thread_id = msg.message_thread_id;
  if (msg.reply_to_message && !(msg.is_topic_message && msg.reply_to_message.message_id === msg.message_thread_id)) {
    p.reply_parameters = { message_id: msg.reply_to_message.message_id, allow_sending_without_reply: true };
  }
  return p;
}

function senderName(msg: TgMessage): string | undefined {
  // A channel post (or an anonymous group admin) is sent "by the chat itself": naming the chat
  // under its own post says nothing, so show the admin's signature if the channel has them on.
  if (msg.sender_chat?.id === msg.chat.id) return msg.author_signature || undefined;
  if (msg.sender_chat?.title) return msg.sender_chat.title;
  if (!msg.from) return undefined;
  return [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ");
}

function reasonText(err: unknown): string {
  if (err instanceof PostUnavailableError) {
    if (err.code === 401) return "аккаунт закрыт.";
    if (err.code === 404) return "пост не найден или удалён.";
  }
  return "сервис временно недоступен, попробуйте позже.";
}

async function sendText(tg: Telegram, common: Record<string, unknown>, html: string): Promise<number> {
  const m = await tg.call("sendMessage", {
    ...common,
    text: html,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });
  return m.message_id;
}

/**
 * Sends the media with the caption and returns the id of the first message.
 * First Telegram fetches files by URL; if it refuses (twimg sometimes blocks it, or a photo is
 * over 5 MB), the bot downloads the files and uploads them itself.
 */
async function sendMedia(
  deps: BotDeps,
  common: Record<string, unknown>,
  items: SendItem[],
  caption: string,
): Promise<number> {
  try {
    return await sendMediaOnce(deps, common, items, caption, false);
  } catch (err) {
    if (err instanceof TelegramError && /can't parse entities/i.test(err.description)) throw err;
    (deps.log ?? console.log)("send by URL failed, uploading files", err);
    return await sendMediaOnce(deps, common, items, caption, true);
  }
}

async function sendMediaOnce(
  deps: BotDeps,
  common: Record<string, unknown>,
  items: SendItem[],
  caption: string,
  uploadAll: boolean,
): Promise<number> {
  const { tg } = deps;
  const files: Record<string, { data: Blob; filename: string }> = {};
  const download = deps.download ?? downloadFile;

  await Promise.all(
    items.map(async (item, i) => {
      if (!uploadAll && !item.upload) return;
      const ext = item.type === "photo" ? "jpg" : "mp4";
      files[`file${i}`] = { data: await download(item.url), filename: `file${i}.${ext}` };
    }),
  );
  const ref = (item: SendItem, i: number) => (files[`file${i}`] ? `attach://file${i}` : item.url);
  const send = (method: string, params: Record<string, unknown>) =>
    Object.keys(files).length ? tg.upload(method, params, files) : tg.call(method, params);

  if (items.length === 1) {
    const item = items[0];
    const method = { photo: "sendPhoto", video: "sendVideo", animation: "sendAnimation" }[item.type];
    const m = await send(method, {
      ...common,
      [item.type]: ref(item, 0),
      caption,
      parse_mode: "HTML",
      ...videoMeta(item),
    });
    return m.message_id;
  }

  // An album takes up to 10 items; GIFs go in as videos. Caption on the first item is shown for the album.
  const media = items.slice(0, 10).map((item, i) => ({
    type: item.type === "photo" ? "photo" : "video",
    media: ref(item, i),
    ...(i === 0 ? { caption, parse_mode: "HTML" } : {}),
    ...videoMeta(item),
  }));
  const msgs = await send("sendMediaGroup", { ...common, media });
  return msgs[0].message_id;
}

function videoMeta(item: SendItem): Record<string, unknown> {
  if (item.type === "photo") return {};
  return {
    width: item.width,
    height: item.height,
    duration: item.duration,
    ...(item.type === "video" ? { supports_streaming: true } : {}),
  };
}

async function downloadFile(url: string): Promise<Blob> {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`download ${url}: HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length"));
  if (len > UPLOAD_LIMIT) throw new Error(`download ${url}: ${len} bytes is over the upload limit`);
  return await res.blob();
}
