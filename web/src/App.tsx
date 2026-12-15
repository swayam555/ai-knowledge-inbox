import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api/client';
import type { ItemSummary } from './api/types';
import { AskPanel } from './components/AskPanel';
import { CaptureForm } from './components/CaptureForm';
import { Header } from './components/Header';
import { HistoryList } from './components/HistoryList';
import { ItemDrawer } from './components/ItemDrawer';
import { ItemRow } from './components/ItemRow';
import { LibraryFilters, type Filters } from './components/LibraryFilters';
import { useAsk } from './hooks/useAsk';
import { useDebounced } from './hooks/useDebounced';
import { useHealth } from './hooks/useHealth';
import { useHistory } from './hooks/useHistory';
import { useItems } from './hooks/useItems';

export default function App() {
  const [filters, setFilters] = useState<Filters>({ q: '', type: '', tag: '' });
  const debouncedQ = useDebounced(filters.q);
  const library = useItems({ q: debouncedQ, type: filters.type || undefined, tag: filters.tag || undefined, limit: 100 });
  const { health, offline } = useHealth();
  const history = useHistory();
  const ask = useAsk(history.prepend);

  const [scope, setScope] = useState<Map<string, ItemSummary>>(new Map());
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);

  // Tag list follows the library (cheap query; refreshed when the item count changes).
  useEffect(() => {
    api.tags().then(setTags).catch(() => undefined);
  }, [library.stats.total]);

  const toggleScope = useCallback((item: ItemSummary) => {
    setScope((prev) => {
      const next = new Map(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.set(item.id, item);
      return next;
    });
  }, []);

  const removeFromScope = useCallback((id: string) => {
    setScope((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const reveal = useCallback((id: string) => {
    setFilters({ q: '', type: '', tag: '' });
    setHighlightId(id);
    setTimeout(() => document.getElementById(`item-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
    setTimeout(() => setHighlightId(null), 2500);
  }, []);

  const remove = useCallback(
    async (id: string) => {
      removeFromScope(id);
      await library.remove(id);
    },
    [library, removeFromScope],
  );

  const scopeItems = useMemo(() => [...scope.values()], [scope]);
  const filtered = filters.q || filters.type || filters.tag;

  return (
    <div className="min-h-screen">
      <Header health={health} offline={offline} />

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-5 lg:grid-cols-[minmax(360px,440px)_minmax(0,1fr)]">
        <section aria-label="Library" className="min-w-0 space-y-4">
          <CaptureForm onSubmit={library.add} onDuplicate={reveal} />

          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className="label">
                Library · {library.total}
                {filtered ? ' matching' : ''}
              </h2>
              {library.busy && (
                <span className="font-mono text-[11px] text-ochre">
                  indexing {library.stats.pending + library.stats.processing}…
                </span>
              )}
            </div>
            <LibraryFilters value={filters} tags={tags} onChange={setFilters} />
            {library.error && (
              <p role="alert" className="rounded-lg bg-rust-soft px-3 py-2 text-sm text-rust">
                {library.error}
              </p>
            )}
            {!library.loading && library.items.length === 0 && !library.error && (
              <div className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-3">
                {filtered ? 'Nothing matches these filters.' : 'Your inbox is empty. Save a note or a link above to get started.'}
              </div>
            )}
            <ul className="space-y-1" aria-label="Saved items">
              {library.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  inScope={scope.has(item.id)}
                  highlighted={highlightId === item.id}
                  onOpen={() => setOpenItemId(item.id)}
                  onToggleScope={() => toggleScope(item)}
                  onRetry={() => void library.reindex(item.id)}
                  onDelete={() => void remove(item.id)}
                />
              ))}
            </ul>
          </div>
        </section>

        {/* On small screens the question box comes first; on desktop it sits on the right and stays in view. */}
        <section aria-label="Ask" className="order-first min-w-0 space-y-6 lg:sticky lg:top-6 lg:order-none lg:self-start">
          <AskPanel
            ask={ask}
            readyCount={library.stats.ready}
            scope={scopeItems}
            onClearScope={() => setScope(new Map())}
            onRemoveFromScope={removeFromScope}
            onOpenItem={setOpenItemId}
          />
          <HistoryList queries={history.queries} activeId={ask.result?.id ?? null} onSelect={ask.show} onClear={() => void history.clear()} />
        </section>
      </main>

      {openItemId && <ItemDrawer itemId={openItemId} onClose={() => setOpenItemId(null)} />}
    </div>
  );
}
