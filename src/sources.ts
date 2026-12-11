import { fetchPost as fetchPostFx } from "./fxtwitter.js";
import { fetchPostSyndication } from "./syndication.js";
import type { Post } from "./types.js";
import { fetchPostVx } from "./vxtwitter.js";

export interface Source {
  name: string;
  fetch: (statusId: string) => Promise<Post>;
}

/**
 * Where posts come from, in order. fxtwitter has the fullest data (reposts, views, video
 * variants); vxtwitter returns posts marked as sensitive (18+); X's embed endpoint is the last
 * resort when both mirrors are down.
 */
export const defaultSources: Source[] = [
  { name: "fxtwitter", fetch: (id) => fetchPostFx(id) },
  { name: "vxtwitter", fetch: (id) => fetchPostVx(id) },
  { name: "syndication", fetch: (id) => fetchPostSyndication(id) },
];

/**
 * Tries the sources in order and returns the first post found. If all fail, throws the first
 * source's error: fxtwitter's codes (401 private, 404 not found) are the clearest.
 */
export function firstAvailable(
  sources: Source[],
  log: (...args: unknown[]) => void = console.log,
): (statusId: string) => Promise<Post> {
  return async (statusId) => {
    let firstError: unknown;
    for (const source of sources) {
      try {
        return await source.fetch(statusId);
      } catch (err) {
        log(`${source.name} failed`, statusId, String(err));
        firstError ??= err;
      }
    }
    throw firstError ?? new Error("no post sources configured");
  };
}
