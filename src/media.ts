import type { Post, PostMedia, VideoFormat } from "./types.js";

const MB = 1024 * 1024;
/** Telegram fetches files by URL itself only up to this size (videos and animations). */
export const URL_LIMIT = 20 * MB;
/** Files a bot uploads itself may be up to this size. */
export const UPLOAD_LIMIT = 50 * MB;

export interface SendItem {
  type: "photo" | "video" | "animation";
  url: string;
  /** true when the file is too big for Telegram to fetch by URL, so the bot must upload it. */
  upload: boolean;
  width?: number;
  height?: number;
  duration?: number;
}

export interface MediaPlan {
  items: SendItem[];
  /** Lines for the caption about media that could not be attached. */
  notes: string[];
}

/** Returns the file size in bytes from a HEAD request, or undefined if unknown. */
export type SizeProbe = (url: string) => Promise<number | undefined>;

export const headSize: SizeProbe = async (url) => {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(5_000) });
    const len = Number(res.headers.get("content-length"));
    return res.ok && len > 0 ? len : undefined;
  } catch {
    return undefined;
  }
};

type Choice = { format: VideoFormat; upload: boolean } | null;

/**
 * Best quality that Telegram can take: first by URL (≤ 20 MB), otherwise by upload (≤ 50 MB).
 * Sizes come from fxtwitter, a HEAD request, or an estimate from bitrate × duration.
 */
export async function chooseVideoFormat(
  video: Extract<PostMedia, { kind: "video" | "gif" }>,
  probe: SizeProbe,
): Promise<Choice> {
  const formats = [...video.formats].sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
  const sizes = await Promise.all(
    formats.map(async (f) => {
      if (f.size) return f.size;
      const probed = await probe(f.url);
      if (probed) return probed;
      if (f.bitrate && video.duration) return Math.ceil((f.bitrate * video.duration) / 8);
      return undefined;
    }),
  );

  // Unknown size: let Telegram try by URL; if it fails, the bot falls back to uploading.
  const byUrl = formats.findIndex((_, i) => sizes[i] === undefined || sizes[i]! <= URL_LIMIT);
  if (byUrl !== -1) return { format: formats[byUrl], upload: false };

  const byUpload = formats.findIndex((_, i) => sizes[i]! <= UPLOAD_LIMIT);
  if (byUpload !== -1) return { format: formats[byUpload], upload: true };

  return null;
}

export async function planMedia(post: Post, probe: SizeProbe = headSize): Promise<MediaPlan> {
  const notes: string[] = [];
  const items = await Promise.all(
    post.media.map(async (m): Promise<SendItem | null> => {
      if (m.kind === "photo") {
        return { type: "photo", url: m.url, upload: false, width: m.width, height: m.height };
      }
      const choice = await chooseVideoFormat(m, probe);
      if (!choice) {
        notes.push(`🎬 Видео больше 50 МБ — смотреть в X по ссылке ниже`);
        // Show the video's preview frame instead, so the post isn't empty.
        return m.thumbnailUrl ? { type: "photo", url: m.thumbnailUrl, upload: false } : null;
      }
      return {
        type: m.kind === "gif" ? "animation" : "video",
        url: choice.format.url,
        upload: choice.upload,
        width: choice.format.width ?? m.width,
        height: choice.format.height ?? m.height,
        duration: m.duration ? Math.round(m.duration) : undefined,
      };
    }),
  );
  return { items: items.filter((i): i is SendItem => i !== null), notes: [...new Set(notes)] };
}
