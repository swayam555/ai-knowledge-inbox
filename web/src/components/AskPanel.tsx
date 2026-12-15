import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ItemSummary } from '../api/types';
import type { useAsk } from '../hooks/useAsk';
import { questionTerms } from '../lib/format';
import { AnswerView } from './AnswerView';
import { ArrowIcon, CloseIcon } from './Icons';
import { SourceCard } from './SourceCard';

interface Props {
  ask: ReturnType<typeof useAsk>;
  readyCount: number;
  scope: ItemSummary[];
  onClearScope(): void;
  onRemoveFromScope(id: string): void;
  onOpenItem(id: string): void;
}

const EXAMPLES = ['What did I save about this topic?', 'Summarise my notes on…', 'Which link explains…?'];

const MODE_LABEL = { llm: 'Generated answer', extractive: 'Quoted from your sources', no_context: 'No matching content' } as const;

export function AskPanel({ ask, readyCount, scope, onClearScope, onRemoveFromScope, onOpenItem }: Props) {
  const [question, setQuestion] = useState('');
  const [activeRef, setActiveRef] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sourceRefs = useRef(new Map<number, HTMLLIElement>());

  const busy = ask.status === 'retrieving' || ask.status === 'answering';
  const terms = useMemo(() => questionTerms(ask.question), [ask.question]);
  const validRefs = useMemo(() => new Set(ask.sources.map((s) => s.ref)), [ask.sources]);

  // "/" focuses the question box from anywhere (unless already typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (e.key === '/' && !typing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setActiveRef(null), [ask.question]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const q = question.trim();
    if (q.length < 3 || busy) return;
    void ask.ask(
      q,
      scope.map((s) => s.id),
    );
  }

  function cite(ref: number) {
    setActiveRef(ref);
    sourceRefs.current.get(ref)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="card p-4" aria-label="Ask a question">
        <label htmlFor="question" className="label">
          Ask your inbox
        </label>
        <textarea
          id="question"
          ref={inputRef}
          rows={2}
          className="input mt-2 resize-none text-[15px]"
          placeholder={readyCount ? `Ask anything about your ${readyCount} saved item${readyCount === 1 ? '' : 's'}…` : 'Save a note or link first, then ask about it'}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-h-7 flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
            {scope.length === 0 ? (
              <span>
                Searching all ready items · <kbd className="font-mono">Enter</kbd> to ask · <kbd className="font-mono">/</kbd> to focus
              </span>
            ) : (
              <>
                <span>Only:</span>
                {scope.map((s) => (
                  <span key={s.id} className="inline-flex max-w-48 items-center gap-1 rounded-full bg-pine-soft py-0.5 pr-1 pl-2.5 text-pine">
                    <span className="truncate">{s.title}</span>
                    <button type="button" onClick={() => onRemoveFromScope(s.id)} aria-label={`Remove ${s.title} from scope`} className="rounded-full p-0.5 hover:bg-pine/10">
                      <CloseIcon width={12} height={12} />
                    </button>
                  </span>
                ))}
                <button type="button" onClick={onClearScope} className="underline hover:text-ink">
                  search everything
                </button>
              </>
            )}
          </div>
          {/* Distinct keys matter: if React reused one <button> for both, clicking Stop would flip it
              to type="submit" before the click's default action runs, and re-submit the question. */}
          {busy ? (
            <button
              key="stop"
              type="button"
              className="btn-ghost border border-line"
              onClick={(e) => {
                e.preventDefault();
                ask.stop();
              }}
            >
              Stop
            </button>
          ) : (
            <button key="ask" type="submit" className="btn-primary" disabled={question.trim().length < 3}>
              Ask <ArrowIcon />
            </button>
          )}
        </div>
      </form>

      {ask.status === 'idle' && readyCount > 0 && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setQuestion(ex.replace('…', ' '));
                inputRef.current?.focus();
              }}
              className="rounded-full border border-line px-3 py-1 text-[12.5px] text-ink-2 hover:border-line-strong hover:bg-card"
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      {ask.status !== 'idle' && (
        <section className="card p-5" aria-live="polite" aria-busy={busy}>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[17px] leading-snug font-semibold">{ask.question}</h2>
            {ask.result && (
              <span className="font-mono text-[10.5px] text-ink-3" data-testid="answer-meta">
                {MODE_LABEL[ask.result.mode]}
                {ask.result.model && ` · ${ask.result.model}`} · {ask.result.latencyMs} ms
              </span>
            )}
          </div>

          {ask.status === 'retrieving' && <p className="text-sm text-ink-3">Searching your inbox…</p>}
          {ask.status === 'error' && (
            <p role="alert" className="rounded-lg bg-rust-soft px-3 py-2 text-sm text-rust">
              {ask.error}
            </p>
          )}
          {ask.result?.notice && <p className="mb-3 rounded-lg bg-ochre-soft px-3 py-2 text-[13px] text-ochre">{ask.result.notice}</p>}
          {ask.answer && (
            <AnswerView answer={ask.answer} streaming={ask.status === 'answering'} validRefs={validRefs} activeRef={activeRef} onCite={cite} />
          )}

          {ask.sources.length > 0 && (
            <div className="mt-5">
              <h3 className="label mb-2">Sources ({ask.sources.length})</h3>
              <ol className="space-y-2">
                {ask.sources.map((s) => (
                  <SourceCard
                    key={s.chunkId}
                    ref={(el) => {
                      if (el) sourceRefs.current.set(s.ref, el);
                      else sourceRefs.current.delete(s.ref);
                    }}
                    source={s}
                    terms={terms}
                    active={activeRef === s.ref}
                    onOpenItem={onOpenItem}
                  />
                ))}
              </ol>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
