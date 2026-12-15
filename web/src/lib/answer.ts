/**
 * Splits an answer into blocks (paragraphs / bullet lists) and inline segments,
 * turning [n] markers into citation segments the UI can render as buttons.
 */
export type Segment = { kind: 'text'; text: string } | { kind: 'cite'; ref: number };
export type Block = { kind: 'p'; segments: Segment[] } | { kind: 'list'; items: Segment[][] };

const CITE = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g;

export function segmentLine(line: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of line.matchAll(CITE)) {
    if (m.index! > last) out.push({ kind: 'text', text: line.slice(last, m.index) });
    for (const n of m[1]!.split(',')) out.push({ kind: 'cite', ref: Number(n.trim()) });
    last = m.index! + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
}

export function parseAnswer(answer: string): Block[] {
  const blocks: Block[] = [];
  for (const line of answer.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const bullet = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      const prev = blocks[blocks.length - 1];
      const segs = segmentLine(stripBold(bullet[1]!));
      if (prev?.kind === 'list') prev.items.push(segs);
      else blocks.push({ kind: 'list', items: [segs] });
    } else {
      blocks.push({ kind: 'p', segments: segmentLine(stripBold(trimmed)) });
    }
  }
  return blocks;
}

const stripBold = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1');
