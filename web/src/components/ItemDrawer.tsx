import { useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { Chunk, ItemDetail } from '../api/types';
import { relativeTime } from '../lib/format';
import { CloseIcon, ExternalIcon } from './Icons';
import { StatusPill } from './StatusPill';

interface Props {
  itemId: string;
  onClose(): void;
}

/** Shows exactly what was stored and how it was chunked — useful for debugging retrieval. */
export function ItemDrawer({ itemId, onClose }: Props) {
  const [data, setData] = useState<{ item: ItemDetail; chunks: Chunk[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'content' | 'chunks'>('content');

  useEffect(() => {
    let cancelled = false;
    setData(null);
    api
      .getItem(itemId)
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(e instanceof ApiError ? e.friendly : 'Failed to load'));
    return () => {
      cancelled = true;
    };
  }, [itemId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink/25 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Item details"
        className="flex h-full w-full max-w-xl flex-col border-l border-line bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg leading-tight font-semibold">{data?.item.title ?? 'Loading…'}</h2>
            {data && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-ink-3">
                <StatusPill status={data.item.status} />
                <span>{data.item.sourceType}</span>
                <span>· added {relativeTime(data.item.createdAt)}</span>
                <span>· {data.item.rawContent.length.toLocaleString()} chars</span>
                {data.item.url && (
                  <a href={data.item.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-pine-2 hover:underline">
                    open <ExternalIcon width={12} height={12} />
                  </a>
                )}
              </div>
            )}
          </div>
          <button type="button" className="btn-ghost p-1.5" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>

        <div className="flex gap-1 border-b border-line px-5 pt-2">
          {(['content', 'chunks'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`-mb-px border-b-2 px-2 pb-2 text-sm ${view === v ? 'border-pine font-medium text-ink' : 'border-transparent text-ink-3'}`}
            >
              {v === 'content' ? 'Stored text' : `Chunks (${data?.chunks.length ?? 0})`}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="text-rust">{error}</p>}
          {data && view === 'content' && (
            <p className="text-[14px] leading-relaxed whitespace-pre-wrap text-ink-2">
              {data.item.rawContent || <em className="text-ink-3">Not fetched yet.</em>}
            </p>
          )}
          {data && view === 'chunks' && (
            <ol className="space-y-3">
              {data.chunks.map((c) => (
                <li key={c.id} className="rounded-lg border border-line bg-paper/60 p-3">
                  <div className="label mb-1.5">
                    #{c.ordinal + 1} · chars {c.startOffset}–{c.endOffset}
                  </div>
                  <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-2">{c.text}</p>
                </li>
              ))}
              {data.chunks.length === 0 && <p className="text-ink-3">No chunks yet.</p>}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
