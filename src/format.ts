import type { Post } from "./types.js";

export const CAPTION_LIMIT = 1024;
export const MESSAGE_LIMIT = 4096;

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Length of the text the reader sees, which is what Telegram's limits count (UTF-16 units). */
export function visibleLength(html: string): number {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&(lt|gt|quot|amp);/g, "_").length;
}

const compact = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });

export function formatCount(n: number): string {
  return compact.format(n);
}

function authorLink(post: Post): string {
  return `<a href="${escapeHtml(post.author.url)}">@${escapeHtml(post.author.screenName)}</a>`;
}

/** Cuts plain text to at most `max` characters, ending with "…". */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return "…".slice(0, max);
  let cut = text.slice(0, max - 1);
  // Don't leave half of a surrogate pair (emoji) at the end.
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.trimEnd() + "…";
}

export interface PostParts {
  /** Author line: "@nick". */
  header: string;
  /** The post's text. Plain text, not escaped yet, so it can be cut to fit a limit. */
  body: string;
  /** Quoted post as a blockquote, already HTML. */
  quote: string;
  /** Counters, link to the original and who sent it, already HTML. */
  footer: string;
}

export interface Extras {
  /** Name of the chat member who sent the link. */
  senderName?: string;
  /** What they wrote next to the link. */
  senderComment?: string;
  /** Notes about media that could not be attached, e.g. a video over the size limit. */
  notes?: string[];
}

export function postParts(post: Post, extras: Extras = {}): PostParts {
  const header = authorLink(post);

  let quote = "";
  if (post.quote === "unavailable") {
    quote = `<blockquote>Цитируемый пост недоступен</blockquote>`;
  } else if (post.quote) {
    const q = post.quote;
    const media = q.media.length ? `\n<a href="${escapeHtml(q.url)}">📎 медиа в цитате: ${q.media.length}</a>` : "";
    const qText = truncate(q.text, 600);
    quote =
      `<blockquote>${authorLink(q)}` +
      (qText ? `\n${escapeHtml(qText)}` : "") +
      `${media}</blockquote>`;
  }

  const counters: string[] = [];
  if (post.likes) counters.push(`❤️ ${formatCount(post.likes)}`);
  if (post.reposts) counters.push(`🔁 ${formatCount(post.reposts)}`);
  if (post.replies) counters.push(`💬 ${formatCount(post.replies)}`);
  if (post.views) counters.push(`👁 ${formatCount(post.views)}`);

  const lines: string[] = [];
  for (const note of extras.notes ?? []) lines.push(note);
  if (counters.length) lines.push(counters.join("  "));

  let source = `<a href="${escapeHtml(post.url)}">Открыть в X</a>`;
  if (extras.senderName) source += ` · от ${escapeHtml(extras.senderName)}`;
  lines.push(source);
  if (extras.senderComment) lines.push(`<i>${escapeHtml(truncate(extras.senderComment, 500))}</i>`);

  return { header, body: post.text.trim(), quote, footer: lines.join("\n") };
}

/** Joins the parts, cutting the post's text so that the whole thing fits `limit`. */
export function render(parts: PostParts, limit: number): string {
  const assemble = (body: string) =>
    [parts.header + (body ? `\n\n${escapeHtml(body)}` : ""), parts.quote, parts.footer].filter(Boolean).join("\n\n");

  const full = assemble(parts.body);
  const over = visibleLength(full) - limit;
  if (over <= 0) return full;
  // Escaping does not change visible length, so cutting `over` characters from the body is enough.
  return assemble(truncate(parts.body, Math.max(0, parts.body.length - over)));
}

/** Whether the post fits a media caption without cutting its text. */
export function fitsCaption(parts: PostParts): boolean {
  return visibleLength(render({ ...parts }, Infinity)) <= CAPTION_LIMIT;
}

/** Short caption used when the full text goes into a separate message. */
export function shortCaption(parts: PostParts): string {
  return render({ ...parts, body: "", quote: "" }, CAPTION_LIMIT);
}
