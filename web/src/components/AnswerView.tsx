import { useMemo } from 'react';
import { parseAnswer, type Segment } from '../lib/answer';

interface Props {
  answer: string;
  streaming: boolean;
  /** Refs that exist in the source list; others render as plain text. */
  validRefs: Set<number>;
  activeRef: number | null;
  onCite(ref: number): void;
}

export function AnswerView({ answer, streaming, validRefs, activeRef, onCite }: Props) {
  const blocks = useMemo(() => parseAnswer(answer), [answer]);

  const renderSegments = (segments: Segment[]) =>
    segments.map((s, i) =>
      s.kind === 'text' ? (
        <span key={i}>{s.text}</span>
      ) : validRefs.has(s.ref) ? (
        <button
          key={i}
          type="button"
          onClick={() => onCite(s.ref)}
          className={`mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded px-1 align-middle font-mono text-[10.5px] font-semibold transition-colors ${
            activeRef === s.ref ? 'bg-ochre text-white' : 'bg-ochre-soft text-ochre hover:bg-ochre hover:text-white'
          }`}
          aria-label={`Show source ${s.ref}`}
        >
          {s.ref}
        </button>
      ) : (
        <span key={i}>[{s.ref}]</span>
      ),
    );

  return (
    <div className={`space-y-3 text-[15px] leading-relaxed text-ink ${streaming ? 'caret' : ''}`} data-testid="answer">
      {blocks.map((b, i) =>
        b.kind === 'p' ? (
          <p key={i}>{renderSegments(b.segments)}</p>
        ) : (
          <ul key={i} className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
            {b.items.map((segs, j) => (
              <li key={j}>{renderSegments(segs)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
