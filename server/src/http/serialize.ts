import type { Item } from '../types.js';

const PREVIEW_CHARS = 280;

/** Public shape of an item in lists: a preview instead of the full raw content. */
export function itemSummary(item: Item) {
  const { rawContent, contentHash: _hash, ...rest } = item;
  return {
    ...rest,
    preview: rawContent.length > PREVIEW_CHARS ? `${rawContent.slice(0, PREVIEW_CHARS).trimEnd()}…` : rawContent,
    contentLength: rawContent.length,
  };
}

/** Full item, including the raw content we stored and indexed. */
export function itemDetail(item: Item) {
  const { contentHash: _hash, ...rest } = item;
  return rest;
}
