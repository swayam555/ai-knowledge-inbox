import type { QueryResult } from '../api/types';
import { relativeTime } from '../lib/format';

interface Props {
  queries: QueryResult[];
  activeId: string | null;
  onSelect(q: QueryResult): void;
  onClear(): void;
}

export function HistoryList({ queries, activeId, onSelect, onClear }: Props) {
  if (queries.length === 0) return null;
  return (
    <section aria-label="Recent questions">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="label">Recent questions</h3>
        <button type="button" onClick={onClear} className="text-[12px] text-ink-3 hover:text-rust">
          Clear
        </button>
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line bg-card">
        {queries.slice(0, 8).map((q) => (
          <li key={q.id}>
            <button
              type="button"
              onClick={() => onSelect(q)}
              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13.5px] hover:bg-paper ${q.id === activeId ? 'bg-paper' : ''}`}
            >
              <span className="truncate">{q.question}</span>
              <span className="shrink-0 font-mono text-[10.5px] text-ink-3">{relativeTime(q.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
