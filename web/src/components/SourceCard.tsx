import { forwardRef } from 'react';
import type { Citation } from '../api/types';
import { hostname } from '../lib/format';
import { ExternalIcon, LinkIcon, NoteIcon } from './Icons';
import { Highlight } from './Highlight';

interface Props {
  source: Citation;
  terms: string[];
  active: boolean;
  onOpenItem(id: string): void;
}

export const SourceCard = forwardRef<HTMLLIElement, Props>(function SourceCard({ source, terms, active, onOpenItem }, ref) {
  const Icon = source.sourceType === 'url' ? LinkIcon : NoteIcon;
  return (
    <li
      ref={ref}
      data-testid="source"
      data-cited={source.cited}
      className={`rounded-lg border p-3 transition-colors ${active ? 'border-ochre bg-ochre-soft/40' : 'border-line bg-card'} ${
        source.cited ? '' : 'opacity-70'
      }`}
    >
      <div className="flex items-start gap-2">
        <span
          className={`mt-px inline-flex h-5 min-w-5 items-center justify-center rounded font-mono text-[11px] font-semibold ${
            source.cited ? 'bg-ochre text-white' : 'bg-line text-ink-2'
          }`}
        >
          {source.ref}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Icon className="shrink-0 text-ink-3" width={14} height={14} />
            <button type="button" onClick={() => onOpenItem(source.itemId)} className="truncate text-left text-[13.5px] font-medium hover:text-pine hover:underline">
              {source.itemTitle}
            </button>
            {source.itemUrl && (
              <a href={source.itemUrl} target="_blank" rel="noreferrer" className="shrink-0 text-ink-3 hover:text-pine" aria-label="Open original page">
                <ExternalIcon width={13} height={13} />
              </a>
            )}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            <Highlight text={source.snippet} terms={terms} />
          </p>
          <div className="mt-1.5 font-mono text-[10.5px] text-ink-3">
            {source.itemUrl && <>{hostname(source.itemUrl)} · </>}
            {source.similarity !== null && <>similarity {source.similarity.toFixed(2)} · </>}
            {source.cited ? 'cited in answer' : 'retrieved, not cited'}
          </div>
        </div>
      </div>
    </li>
  );
});
