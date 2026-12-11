import type { TgMessage } from "./types.js";

// x.com, twitter.com and popular "fix" mirrors; any path ending in /status/<id>
// (covers /user/status/1, /i/web/status/1, /i/status/1, /statuses/1).
const STATUS_RE =
  /(?:https?:\/\/)?(?<![\w.-])(?:www\.|mobile\.)?(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx|twittpr)\.com\/(?:[\w.-]+\/)*status(?:es)?\/(\d{1,25})[^\s]*/gi;

export interface FoundLink {
  statusId: string;
  /** Position of the link in the message text (UTF-16 offset), used to pick the last one. */
  offset: number;
}

/** All X status links in a message: plain URLs in the text plus links hidden behind text (text_link). */
export function findStatusLinks(message: TgMessage): FoundLink[] {
  const text = message.text ?? message.caption ?? "";
  const entities = message.entities ?? message.caption_entities ?? [];
  const found: FoundLink[] = [];

  for (const m of text.matchAll(STATUS_RE)) {
    found.push({ statusId: m[1], offset: m.index ?? 0 });
  }
  for (const e of entities) {
    if (e.type !== "text_link" || !e.url) continue;
    for (const m of e.url.matchAll(STATUS_RE)) {
      found.push({ statusId: m[1], offset: e.offset });
    }
  }
  return found.sort((a, b) => a.offset - b.offset);
}

/** The status id of the last X link in the message, or null if there is none. */
export function lastStatusId(message: TgMessage): string | null {
  const links = findStatusLinks(message);
  return links.length ? links[links.length - 1].statusId : null;
}

/**
 * What the sender wrote besides the links, so it is not lost when the original message is deleted.
 * Plain X URLs are cut out; text behind a hidden link stays as it is.
 */
export function senderComment(message: TgMessage): string {
  const text = message.text ?? message.caption ?? "";
  return text
    .replace(STATUS_RE, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
