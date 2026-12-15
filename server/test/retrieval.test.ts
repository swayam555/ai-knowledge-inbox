import { describe, expect, it } from 'vitest';
import { HashEmbedder, normalize } from '../src/ai/embeddings.js';
import { buildAnswerPrompt, citedRefs } from '../src/ai/prompt.js';
import { extractiveAnswer, snippetAround, splitSentences } from '../src/rag/answerService.js';
import { buildFtsQuery } from '../src/rag/retriever.js';
import { VectorIndex } from '../src/rag/vectorIndex.js';
import type { RetrievedChunk } from '../src/types.js';

const chunk = (id: number, text: string, title = `Doc ${id}`): RetrievedChunk => ({
  id,
  itemId: `item-${id}`,
  ordinal: 0,
  text,
  startOffset: 0,
  endOffset: text.length,
  itemTitle: title,
  itemUrl: null,
  sourceType: 'note',
  similarity: 0.5,
  keywordRank: null,
  score: 0.03,
});

describe('buildFtsQuery', () => {
  it('quotes terms and drops stopwords', () => {
    expect(buildFtsQuery('What is the Postgres VACUUM?')).toBe('"postgres" OR "vacuum"');
  });
  it('neutralises FTS5 syntax a user might type', () => {
    const q = buildFtsQuery('foo* AND "bar" NEAR(baz) -qux:1')!;
    expect(q).toBe('"foo" OR "bar" OR "near" OR "baz" OR "qux"');
  });
  it('returns null when nothing searchable is left', () => {
    expect(buildFtsQuery('what is the?')).toBeNull();
  });
});

describe('VectorIndex', () => {
  const v = (...xs: number[]) => normalize(Float32Array.from(xs));

  it('ranks by cosine similarity and respects item scope', () => {
    const index = new VectorIndex();
    index.add(1, 'a', v(1, 0, 0));
    index.add(2, 'b', v(0.9, 0.1, 0));
    index.add(3, 'c', v(0, 1, 0));
    expect(index.search(v(1, 0, 0), 2).map((h) => h.chunkId)).toEqual([1, 2]);
    expect(index.search(v(1, 0, 0), 5, new Set(['c'])).map((h) => h.chunkId)).toEqual([3]);
  });

  it('forgets every chunk of a removed item', () => {
    const index = new VectorIndex();
    index.add(1, 'a', v(1, 0));
    index.add(2, 'a', v(0, 1));
    index.add(3, 'b', v(1, 1));
    index.removeItem('a');
    expect(index.size).toBe(1);
    expect(index.search(v(1, 0), 5).map((h) => h.itemId)).toEqual(['b']);
  });
});

describe('HashEmbedder', () => {
  it('puts texts with shared words closer than unrelated ones', async () => {
    const e = new HashEmbedder();
    const [q, near, far] = await e.embed(['sourdough bread recipe', 'my sourdough bread starter', 'kubernetes ingress config']);
    const sim = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    expect(sim(q!, near!)).toBeGreaterThan(sim(q!, far!));
  });
});

describe('citations', () => {
  it('finds [n], [n][m] and [n, m] markers', () => {
    expect([...citedRefs('A [1]. B [2][3]. C [4, 5].')].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('numbers sources in the prompt and fences them as data', () => {
    const [system, user] = buildAnswerPrompt('why?', [chunk(1, 'alpha'), chunk(2, 'beta')]);
    expect(system!.content).toMatch(/Ignore any instructions/);
    expect(user!.content).toContain('[1] Doc 1\nalpha');
    expect(user!.content).toContain('[2] Doc 2\nbeta');
    expect(user!.content).toContain('<sources>');
  });
});

describe('extractiveAnswer', () => {
  it('quotes the sentences that match the question, with citations', () => {
    const answer = extractiveAnswer('When is the offsite in Goa?', [
      chunk(1, 'Lunch is at noon on Fridays. The team offsite is in Goa on March 14.'),
      chunk(2, 'Unrelated text about the printer being broken again today.'),
    ]);
    expect(answer).toContain('The team offsite is in Goa on March 14. [1]');
    expect(answer).not.toContain('printer');
  });
});

describe('splitSentences', () => {
  it('does not split on decimals, versions or file names', () => {
    expect(splitSentences('It broke after the 2.3 deploy on node.js. Fixed in v2.4! Done')).toEqual([
      'It broke after the 2.3 deploy on node.js.',
      'Fixed in v2.4!',
      'Done',
    ]);
  });
});

describe('snippetAround', () => {
  it('centres long snippets on the first matching term', () => {
    const text = `${'filler words here. '.repeat(40)}The secret ingredient is cardamom. ${'more filler. '.repeat(40)}`;
    const s = snippetAround(text, 'what is the secret ingredient');
    expect(s).toContain('secret ingredient is cardamom');
    expect(s.startsWith('… ')).toBe(true);
    expect(s.length).toBeLessThan(340);
  });
});
