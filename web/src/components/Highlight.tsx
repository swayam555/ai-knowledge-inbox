import { Fragment } from 'react';

/** Wraps occurrences of `terms` in <mark>, case-insensitively. */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Match whole words that start with a term ("payment" marks "payments", "out" does not mark "timeout").
  const parts = text.split(new RegExp(`(\\b(?:${escaped.join('|')})[\\p{L}\\p{N}]*)`, 'giu'));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-sm bg-ochre-soft px-0.5 text-ink">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
