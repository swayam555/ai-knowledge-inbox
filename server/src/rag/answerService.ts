import { randomUUID } from 'node:crypto';
import { buildAnswerPrompt, citedRefs } from '../ai/prompt.js';
import type { LlmClient } from '../ai/llm.js';
import type { QueriesRepo } from '../db/queriesRepo.js';
import type { Logger } from '../logger.js';
import type { AnswerMode, Citation, QueryResult, RetrievedChunk } from '../types.js';
import { buildFtsQuery, type Retriever } from './retriever.js';

export interface AskOptions {
  question: string;
  topK: number;
  itemIds?: string[];
  signal?: AbortSignal;
  /** Streaming hooks: sources arrive first, then answer text deltas. */
  onSources?: (sources: Citation[]) => void;
  onToken?: (delta: string) => void;
}

export const NO_CONTEXT_ANSWER =
  "I couldn't find anything in your saved content that answers this. Try rephrasing, or add a note or URL that covers it.";

const SNIPPET_CHARS = 320;

/**
 * Orchestrates one question: retrieve → relevance gate → generate (LLM, or an
 * extractive fallback when no LLM is configured or it fails) → attach citations
 * → save to history.
 */
export class AnswerService {
  constructor(
    private readonly retriever: Retriever,
    private readonly llm: LlmClient | null,
    private readonly history: QueriesRepo,
    private readonly minSimilarity: number,
    private readonly log: Logger,
  ) {}

  get mode(): 'llm' | 'extractive' {
    return this.llm ? 'llm' : 'extractive';
  }

  async ask(opts: AskOptions): Promise<QueryResult & { notice: string | null }> {
    const started = Date.now();
    const retrieval = await this.retriever.retrieve(opts.question, { topK: opts.topK, itemIds: opts.itemIds });

    // Relevance gate: don't send unrelated text to the LLM and let it improvise.
    const relevant = retrieval.chunks.filter((c) => (c.similarity ?? -1) >= this.minSimilarity);
    let sources = relevant.map((c, i) => toCitation(c, i + 1, opts.question));
    opts.onSources?.(sources);

    let answer: string;
    let mode: AnswerMode;
    let notice: string | null = null;
    let model: string | null = null;

    if (relevant.length === 0) {
      answer = NO_CONTEXT_ANSWER;
      mode = 'no_context';
      opts.onToken?.(answer);
    } else if (this.llm) {
      try {
        answer = await this.llm.complete({
          messages: buildAnswerPrompt(opts.question, relevant),
          onToken: opts.onToken,
          signal: opts.signal,
        });
        mode = 'llm';
        model = this.llm.model;
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        this.log.warn({ err }, 'LLM call failed, falling back to extractive answer');
        notice = 'The language model was unavailable, so this answer quotes your sources directly.';
        answer = extractiveAnswer(opts.question, relevant);
        mode = 'extractive';
        opts.onToken?.(`\n\n${answer}`);
      }
    } else {
      answer = extractiveAnswer(opts.question, relevant);
      mode = 'extractive';
      opts.onToken?.(answer);
    }

    const used = citedRefs(answer);
    sources = sources.map((s) => ({ ...s, cited: used.has(s.ref) }));

    const result: QueryResult = {
      id: randomUUID(),
      question: opts.question,
      answer: answer.trim(),
      mode,
      model,
      sources,
      latencyMs: Date.now() - started,
      createdAt: new Date().toISOString(),
    };
    this.history.insert(result);
    this.log.info(
      {
        queryId: result.id,
        mode,
        candidates: retrieval.chunks.length,
        relevant: relevant.length,
        bestSimilarity: retrieval.bestSimilarity,
        cited: [...used],
        ...retrieval.timings,
        totalMs: result.latencyMs,
      },
      'query answered',
    );
    return { ...result, notice };
  }
}

function toCitation(c: RetrievedChunk, ref: number, question: string): Citation {
  return {
    ref,
    itemId: c.itemId,
    itemTitle: c.itemTitle,
    itemUrl: c.itemUrl,
    sourceType: c.sourceType,
    chunkId: c.id,
    snippet: snippetAround(c.text, question),
    similarity: c.similarity === null ? null : round(c.similarity),
    score: round(c.score),
    cited: false,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** A window of the chunk centred on the first question term it contains. */
export function snippetAround(text: string, question: string): string {
  if (text.length <= SNIPPET_CHARS) return text;
  const terms = termsOf(question);
  const lower = text.toLowerCase();
  const hit = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  let start = Math.max(0, hit - SNIPPET_CHARS / 3);
  start = start > 0 ? text.indexOf(' ', start) + 1 || start : 0;
  const end = Math.min(text.length, start + SNIPPET_CHARS);
  return `${start > 0 ? '… ' : ''}${text.slice(start, end).trim()}${end < text.length ? ' …' : ''}`;
}

function termsOf(question: string): string[] {
  return (buildFtsQuery(question) ?? '').split(' OR ').map((t) => t.replaceAll('"', '')).filter(Boolean);
}

/**
 * No-LLM answer: the sentences from the retrieved chunks that share the most
 * terms with the question, each cited. Honest, fast, and works offline.
 */
export function extractiveAnswer(question: string, chunks: RetrievedChunk[]): string {
  const terms = termsOf(question);
  const scored: { sentence: string; ref: number; score: number }[] = [];
  chunks.forEach((c, i) => {
    for (const sentence of splitSentences(c.text)) {
      const s = sentence.trim();
      if (s.length < 25) continue;
      const lower = s.toLowerCase();
      const overlap = terms.filter((t) => lower.includes(t)).length;
      // Prefer sentences from higher-ranked chunks when overlap ties.
      scored.push({ sentence: s, ref: i + 1, score: overlap + (chunks.length - i) * 0.01 });
    }
  });
  scored.sort((a, b) => b.score - a.score);
  // Only quote sentences that mention a question term, unless none do.
  const onTopic = scored.filter((s) => s.score >= 1);
  const picked = (onTopic.length ? onTopic : scored).slice(0, 3);
  if (picked.length === 0) return `${chunks[0]!.text.slice(0, 280).trim()} [1]`;
  return `From your saved content:\n${picked.map((p) => `- ${p.sentence} [${p.ref}]`).join('\n')}`;
}

/** Sentence split that does not break on decimals or versions ("2.3", "e.g.5"): a terminator must be followed by whitespace. */
export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?]["')\]]?)\s+|\n+/).filter((s) => s.trim());
}
