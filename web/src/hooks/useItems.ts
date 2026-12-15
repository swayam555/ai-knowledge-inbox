import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type ListParams } from '../api/client';
import type { IngestInput, ItemStats, ItemSummary } from '../api/types';

const POLL_MS = 1200;
const EMPTY_STATS: ItemStats = { pending: 0, processing: 0, ready: 0, failed: 0, total: 0 };

/**
 * The library: items for the current filters, plus actions. While anything is
 * still being ingested it polls, so statuses flip to "ready" without a reload.
 */
export function useItems(filters: ListParams) {
  const [items, setItems] = useState<ItemSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<ItemStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const filtersKey = JSON.stringify(filters);
  const requestSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      const page = await api.listItems(JSON.parse(filtersKey) as ListParams);
      if (seq !== requestSeq.current) return; // a newer request superseded this one
      setItems(page.items);
      setTotal(page.total);
      setStats(page.stats);
      setError(null);
    } catch (err) {
      if (seq === requestSeq.current) setError(err instanceof ApiError ? err.friendly : 'Failed to load items');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [filtersKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const busy = stats.pending + stats.processing > 0;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [busy, refresh]);

  const add = useCallback(
    async (input: IngestInput) => {
      const item = await api.ingest(input);
      await refresh();
      return item;
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      setItems((prev) => prev.filter((i) => i.id !== id)); // optimistic
      try {
        await api.deleteItem(id);
      } finally {
        await refresh();
      }
    },
    [refresh],
  );

  const reindex = useCallback(
    async (id: string) => {
      await api.reindexItem(id);
      await refresh();
    },
    [refresh],
  );

  const update = useCallback(
    async (id: string, patch: { title?: string; tags?: string[] }) => {
      await api.updateItem(id, patch);
      await refresh();
    },
    [refresh],
  );

  return { items, total, stats, loading, error, busy, refresh, add, remove, reindex, update };
}
