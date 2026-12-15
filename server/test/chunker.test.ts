import { describe, expect, it } from 'vitest';
import { chunkText } from '../src/ingest/chunker.js';

const opts = { size: 200, overlap: 50 };

describe('chunkText', () => {
  it('keeps short text as a single chunk', () => {
    const chunks = chunkText('A short note about tea.', opts);
    expect(chunks).toEqual([{ text: 'A short note about tea.', start: 0, end: 23 }]);
  });

  it('returns nothing for blank input', () => {
    expect(chunkText('   \n\n  ', opts)).toEqual([]);
  });

  it('never exceeds the size limit and offsets point back into the source', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} talks about topic ${i % 4}.`).join(' ');
    const chunks = chunkText(text, opts);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(200);
      expect(text.slice(c.start, c.end).trim()).toBe(c.text);
    }
  });

  it('does not cut sentences in half', () => {
    const text = Array.from({ length: 20 }, (_, i) => `This is complete sentence ${i}.`).join(' ');
    for (const c of chunkText(text, opts)) {
      expect(c.text).toMatch(/^This is complete sentence \d+\./);
      expect(c.text).toMatch(/\.$/);
    }
  });

  it('does not treat a decimal point as a sentence end', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Release 2.${i} shipped fix number ${i}.`).join(' ');
    for (const c of chunkText(text, { size: 100, overlap: 0 })) expect(c.text).toMatch(/^Release 2\.\d+ shipped/);
  });

  it('prefers paragraph boundaries', () => {
    const p1 = 'First paragraph. '.repeat(5).trim();
    const p2 = 'Second paragraph. '.repeat(5).trim();
    const chunks = chunkText(`${p1}\n\n${p2}`, { size: 120, overlap: 0 });
    expect(chunks.map((c) => c.text)).toEqual([p1, p2]);
  });

  it('carries overlap from the previous chunk', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Fact ${i} is here.`).join(' ');
    const chunks = chunkText(text, { size: 80, overlap: 30 });
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i]!.start).toBeLessThan(chunks[i - 1]!.end);
    }
  });

  it('hard-splits a single token longer than a chunk', () => {
    const chunks = chunkText('x'.repeat(450), opts);
    expect(chunks.map((c) => c.text.length)).toEqual([200, 200, 50]);
  });

  it('rejects overlap >= size', () => {
    expect(() => chunkText('abc', { size: 100, overlap: 100 })).toThrow();
  });
});
