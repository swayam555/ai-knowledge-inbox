import { describe, expect, it } from 'vitest';
import { parseAnswer, segmentLine } from '../lib/answer';
import { parseBlock, parseSseStream } from '../api/sse';
import { parseTags, questionTerms, relativeTime } from '../lib/format';

describe('parseAnswer', () => {
  it('turns [n] markers into citation segments', () => {
    expect(segmentLine('Goa [1][2], March [3, 4].')).toEqual([
      { kind: 'text', text: 'Goa ' },
      { kind: 'cite', ref: 1 },
      { kind: 'cite', ref: 2 },
      { kind: 'text', text: ', March ' },
      { kind: 'cite', ref: 3 },
      { kind: 'cite', ref: 4 },
      { kind: 'text', text: '.' },
    ]);
  });

  it('groups bullet lines into one list and keeps paragraphs', () => {
    const blocks = parseAnswer('Intro **bold**.\n- one [1]\n- two\n\nOutro');
    expect(blocks.map((b) => b.kind)).toEqual(['p', 'list', 'p']);
    expect(blocks[0]).toEqual({ kind: 'p', segments: [{ kind: 'text', text: 'Intro bold.' }] });
    expect(blocks[1]!.kind === 'list' && blocks[1]!.items.length).toBe(2);
  });
});

describe('SSE parsing', () => {
  it('parses event + JSON data blocks', () => {
    expect(parseBlock('event: token\ndata: {"delta":"hi"}')).toEqual({ event: 'token', data: { delta: 'hi' } });
    expect(parseBlock(': keep-alive')).toBeNull();
  });

  it('handles events split across network chunks', async () => {
    const enc = new TextEncoder();
    const parts = ['event: sources\nda', 'ta: {"sources":[]}\n\nevent: tok', 'en\ndata: {"delta":"a"}\n\n'];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of parts) c.enqueue(enc.encode(p));
        c.close();
      },
    });
    const events = [];
    for await (const e of parseSseStream(stream)) events.push(e.event);
    expect(events).toEqual(['sources', 'token']);
  });
});

describe('format helpers', () => {
  it('parses tags', () => expect(parseTags(' Work, travel,,work ')).toEqual(['work', 'travel']));
  it('extracts highlight terms', () => expect(questionTerms('What is the Postgres VACUUM for?')).toEqual(['postgres', 'vacuum']));
  it('formats relative time', () => {
    const now = Date.parse('2026-01-10T12:00:00Z');
    expect(relativeTime('2026-01-10T11:59:50Z', now)).toBe('just now');
    expect(relativeTime('2026-01-10T09:00:00Z', now)).toBe('3 hours ago');
  });
});
