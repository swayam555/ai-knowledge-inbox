import { useEffect, useState } from 'react';
import type { ItemSummary } from '../api/types';
import { hostname, relativeTime } from '../lib/format';
import { AskIcon, LinkIcon, NoteIcon, RetryIcon, TrashIcon } from './Icons';
import { StatusPill } from './StatusPill';

interface Props {
  item: ItemSummary;
  inScope: boolean;
  highlighted: boolean;
  onOpen(): void;
  onToggleScope(): void;
  onRetry(): void;
  onDelete(): void;
}

export function ItemRow({ item, inScope, highlighted, onOpen, onToggleScope, onRetry, onDelete }: Props) {
  const Icon = item.sourceType === 'url' ? LinkIcon : NoteIcon;
  // Two-step delete instead of a blocking confirm() dialog.
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);
  return (
    <li
      id={`item-${item.id}`}
      data-testid="item-row"
      data-status={item.status}
      className={`group relative rounded-lg border px-3.5 py-3 transition-colors ${
        highlighted ? 'border-ochre bg-ochre-soft/50' : inScope ? 'border-pine-2/50 bg-pine-soft/40' : 'border-transparent hover:border-line hover:bg-card'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block w-full text-left">
            <span className="line-clamp-1 text-[14px] font-medium text-ink group-hover:text-pine">{item.title}</span>
            {item.sourceType === 'url' && <span className="block truncate font-mono text-[11px] text-ink-3">{hostname(item.url)}</span>}
            {item.preview && item.sourceType === 'note' && <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-ink-2">{item.preview}</span>}
          </button>
          {item.status === 'failed' && item.error && <p className="mt-1 text-[12px] text-rust">{item.error}</p>}
          {item.status === 'pending' && item.error && <p className="mt-1 text-[12px] text-ochre">{item.error}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusPill status={item.status} />
            {item.tags.map((t) => (
              <span key={t} className="rounded-full bg-paper px-2 py-0.5 font-mono text-[10.5px] text-ink-2">
                #{t}
              </span>
            ))}
            <span className="font-mono text-[10.5px] text-ink-3">
              {relativeTime(item.createdAt)}
              {item.status === 'ready' && ` · ${item.chunkCount} chunk${item.chunkCount === 1 ? '' : 's'}`}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 gap-0.5 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {item.status === 'ready' && (
            <button
              type="button"
              onClick={onToggleScope}
              className={`rounded-md p-1.5 ${inScope ? 'bg-pine text-white' : 'text-ink-3 hover:bg-line/60 hover:text-ink'}`}
              title={inScope ? 'Remove from question scope' : 'Ask about this item only'}
              aria-label={inScope ? `Remove ${item.title} from scope` : `Ask about ${item.title}`}
              aria-pressed={inScope}
            >
              <AskIcon />
            </button>
          )}
          {(item.status === 'failed' || (item.status === 'ready' && item.sourceType === 'url')) && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-md p-1.5 text-ink-3 hover:bg-line/60 hover:text-ink"
              title={item.status === 'failed' ? 'Retry' : 'Re-fetch page'}
              aria-label={`Retry ${item.title}`}
            >
              <RetryIcon />
            </button>
          )}
          <button
            type="button"
            onClick={() => (confirming ? onDelete() : setConfirming(true))}
            className={`rounded-md p-1.5 ${confirming ? 'bg-rust px-2 text-[12px] font-medium text-white' : 'text-ink-3 hover:bg-rust-soft hover:text-rust'}`}
            title={confirming ? 'Click again to delete' : 'Delete'}
            aria-label={confirming ? `Confirm delete ${item.title}` : `Delete ${item.title}`}
          >
            {confirming ? 'Delete?' : <TrashIcon />}
          </button>
        </div>
      </div>
    </li>
  );
}
