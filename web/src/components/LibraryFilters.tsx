import type { SourceType } from '../api/types';
import { SearchIcon } from './Icons';

export interface Filters {
  q: string;
  type: SourceType | '';
  tag: string;
}

interface Props {
  value: Filters;
  tags: { tag: string; count: number }[];
  onChange(next: Filters): void;
}

export function LibraryFilters({ value, tags, onChange }: Props) {
  const types: { id: Filters['type']; label: string }[] = [
    { id: '', label: 'All' },
    { id: 'note', label: 'Notes' },
    { id: 'url', label: 'Links' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-1 basis-40">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
        <input
          className="input py-1.5 pl-8"
          type="search"
          placeholder="Filter library"
          aria-label="Filter library"
          value={value.q}
          onChange={(e) => onChange({ ...value, q: e.target.value })}
        />
      </label>
      <div className="inline-flex rounded-lg bg-paper p-0.5" role="group" aria-label="Source type">
        {types.map((t) => (
          <button
            key={t.id || 'all'}
            type="button"
            aria-pressed={value.type === t.id}
            onClick={() => onChange({ ...value, type: t.id })}
            className={`rounded-md px-2.5 py-1 text-[13px] ${value.type === t.id ? 'bg-card font-medium shadow-sm' : 'text-ink-3 hover:text-ink'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tags.length > 0 && (
        <select
          className="input w-auto py-1.5"
          aria-label="Tag"
          value={value.tag}
          onChange={(e) => onChange({ ...value, tag: e.target.value })}
        >
          <option value="">All tags</option>
          {tags.map((t) => (
            <option key={t.tag} value={t.tag}>
              #{t.tag} ({t.count})
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
