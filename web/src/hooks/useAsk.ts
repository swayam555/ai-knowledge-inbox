import { useCallback, useRef, useState } from 'react';
import { ApiError, streamQuery } from '../api/client';
import type { Citation, QueryResult } from '../api/types';

export type AskStatus = 'idle' | 'retrieving' | 'answering' | 'done' | 'error';

export interface AskState {
  status: AskStatus;
  question: string;
  answer: string;
  sources: Citation[];
  result: QueryResult | null;
  error: string | null;
}

const INITIAL: AskState = { status: 'idle', question: '', answer: '', sources: [], result: null, error: null };

/** Runs one streaming question at a time; asking again or calling stop() aborts the previous one. */
export function useAsk(onAnswered?: (r: QueryResult) => void) {
  const [state, setState] = useState<AskState>(INITIAL);
  const controller = useRef<AbortController | null>(null);

  const ask = useCallback(
    async (question: string, itemIds?: string[]) => {
      controller.current?.abort();
      const ac = new AbortController();
      controller.current = ac;
      setState({ ...INITIAL, status: 'retrieving', question });
      try {
        const result = await streamQuery(
          { question, itemIds: itemIds?.length ? itemIds : undefined },
          {
            onSources: (sources) => setState((s) => ({ ...s, sources, status: 'answering' })),
            onToken: (delta) => setState((s) => ({ ...s, answer: s.answer + delta, status: 'answering' })),
          },
          ac.signal,
        );
        if (ac.signal.aborted) return;
        setState((s) => ({ ...s, status: 'done', answer: result.answer, sources: result.sources, result }));
        onAnswered?.(result);
      } catch (err) {
        if (ac.signal.aborted) return;
        const message = err instanceof ApiError ? err.friendly : 'Something went wrong while answering';
        setState((s) => ({ ...s, status: 'error', error: message }));
      }
    },
    [onAnswered],
  );

  const stop = useCallback(() => {
    controller.current?.abort();
    setState((s) => (s.status === 'retrieving' || s.status === 'answering' ? { ...s, status: 'done' } : s));
  }, []);

  /** Show a past answer from history without asking again. */
  const show = useCallback((r: QueryResult) => {
    controller.current?.abort();
    setState({ status: 'done', question: r.question, answer: r.answer, sources: r.sources, result: r, error: null });
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    setState(INITIAL);
  }, []);

  return { ...state, ask, stop, show, reset };
}
