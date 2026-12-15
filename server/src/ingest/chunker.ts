/**
 * Structure-aware chunking.
 *
 * 1. Split the text into paragraphs (blank lines), then paragraphs that are too
 *    long into sentences, then sentences that are still too long on whitespace.
 * 2. Greedily pack those units into chunks of at most `size` characters, never
 *    cutting a sentence in half unless it is longer than a whole chunk.
 * 3. Start each new chunk with the trailing units of the previous one (up to
 *    `overlap` characters) so an answer that straddles a boundary is still
 *    retrievable from one chunk.
 *
 * Offsets point into the original text so the UI can show where a snippet came from.
 */
export interface TextChunk {
  text: string;
  start: number;
  end: number;
}

interface Unit {
  start: number;
  end: number;
}

export interface ChunkOptions {
  size: number;
  overlap: number;
}

const PARAGRAPH = /\S[\s\S]*?(?=\n[ \t]*\n|$)/g;
// A sentence ends at . ! ? followed by whitespace (so "2.3" or "node.js" do not split), or at a newline.
const SENTENCE = /[^\n]+?(?:[.!?]+["')\]]*(?=\s|$)|\n|$)/g;

export function chunkText(text: string, { size, overlap }: ChunkOptions): TextChunk[] {
  if (overlap >= size) throw new Error('overlap must be smaller than size');
  const units = splitUnits(text, size);
  const chunks: TextChunk[] = [];
  let current: Unit[] = [];

  const flush = () => {
    if (current.length === 0) return;
    const start = current[0]!.start;
    const end = current[current.length - 1]!.end;
    chunks.push({ text: text.slice(start, end).trim(), start, end });
  };

  for (const unit of units) {
    const start = current[0]?.start ?? unit.start;
    if (current.length > 0 && unit.end - start > size) {
      flush();
      current = tail(current, overlap);
      // If the carried overlap plus the new unit still does not fit, drop the overlap.
      if (current.length > 0 && unit.end - current[0]!.start > size) current = [];
    }
    current.push(unit);
  }
  flush();
  return chunks.filter((c) => c.text.length > 0);
}

/** The last units of a chunk whose combined span is at most `overlap` characters. */
function tail(units: Unit[], overlap: number): Unit[] {
  if (overlap === 0) return [];
  const end = units[units.length - 1]!.end;
  const out: Unit[] = [];
  for (let i = units.length - 1; i > 0; i--) {
    if (end - units[i]!.start > overlap) break;
    out.unshift(units[i]!);
  }
  return out;
}

function splitUnits(text: string, size: number): Unit[] {
  const units: Unit[] = [];
  for (const para of matchAll(text, PARAGRAPH, 0)) {
    if (para.end - para.start <= size) {
      units.push(para);
      continue;
    }
    for (const sentence of matchAll(text.slice(para.start, para.end), SENTENCE, para.start)) {
      if (sentence.end - sentence.start <= size) units.push(sentence);
      else units.push(...splitOnWhitespace(text, sentence, size));
    }
  }
  return units;
}

function matchAll(text: string, pattern: RegExp, base: number): Unit[] {
  const out: Unit[] = [];
  for (const m of text.matchAll(pattern)) {
    if (!m[0].trim()) continue;
    const lead = m[0].length - m[0].trimStart().length;
    const start = base + (m.index ?? 0) + lead;
    out.push({ start, end: start + m[0].trim().length });
  }
  return out;
}

function splitOnWhitespace(text: string, unit: Unit, size: number): Unit[] {
  const out: Unit[] = [];
  let start = unit.start;
  while (unit.end - start > size) {
    let cut = text.lastIndexOf(' ', start + size);
    if (cut <= start) cut = start + size; // one giant token: hard cut
    out.push({ start, end: cut });
    start = cut;
    while (start < unit.end && /\s/.test(text[start]!)) start++;
  }
  if (start < unit.end) out.push({ start, end: unit.end });
  return out;
}
