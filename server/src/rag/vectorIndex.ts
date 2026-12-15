/**
 * Exact (brute-force) nearest-neighbour search over unit vectors held in memory.
 *
 * SQLite stays the source of truth; this is a cache rebuilt from it at boot.
 * For a personal inbox (thousands to low hundreds of thousands of chunks) an
 * exact scan is a few milliseconds and needs no extra infrastructure. Past
 * that, swap this class for an ANN index (sqlite-vec, pgvector HNSW, Qdrant).
 */
export interface VectorHit {
  chunkId: number;
  itemId: string;
  similarity: number;
}

interface Entry {
  chunkId: number;
  itemId: string;
  vector: Float32Array;
}

export class VectorIndex {
  private entries = new Map<number, Entry>();
  private byItem = new Map<string, Set<number>>();

  get size(): number {
    return this.entries.size;
  }

  add(chunkId: number, itemId: string, vector: Float32Array): void {
    this.entries.set(chunkId, { chunkId, itemId, vector });
    let set = this.byItem.get(itemId);
    if (!set) this.byItem.set(itemId, (set = new Set()));
    set.add(chunkId);
  }

  removeItem(itemId: string): void {
    for (const id of this.byItem.get(itemId) ?? []) this.entries.delete(id);
    this.byItem.delete(itemId);
  }

  search(query: Float32Array, k: number, itemIds?: Set<string>): VectorHit[] {
    // Keep only the best k while scanning (sorted descending) instead of sorting every chunk.
    const top: VectorHit[] = [];
    for (const e of this.entries.values()) {
      if (itemIds && !itemIds.has(e.itemId)) continue;
      if (e.vector.length !== query.length) continue;
      const similarity = dot(query, e.vector);
      if (top.length === k && similarity <= top[k - 1]!.similarity) continue;
      let i = top.length < k ? top.length : k - 1;
      while (i > 0 && top[i - 1]!.similarity < similarity) {
        if (i < k) top[i] = top[i - 1]!;
        i--;
      }
      top[i] = { chunkId: e.chunkId, itemId: e.itemId, similarity };
    }
    return top;
  }
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}
