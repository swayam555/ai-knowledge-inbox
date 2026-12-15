import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

export interface ExtractedDoc {
  title: string;
  text: string;
}

/**
 * Turns a fetched page into clean text. HTML goes through Mozilla Readability
 * (the Firefox reader-view algorithm) to drop nav bars, footers and ads; if it
 * cannot find an article we fall back to the visible body text.
 */
export function extractText(body: string, contentType: string, fallbackTitle: string): ExtractedDoc {
  if (contentType === 'text/plain' || contentType === 'text/markdown') {
    const firstLine = body.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').trim();
    return { title: truncate(firstLine || fallbackTitle, 200), text: normalizeWhitespace(body) };
  }

  const { document } = parseHTML(body);
  removeBoilerplate(document);
  const pageTitle = document.querySelector('title')?.textContent?.trim() ?? '';

  let text = '';
  let title = pageTitle;
  try {
    // Readability mutates the DOM, so give it its own copy.
    const readerDoc = parseHTML(body).document;
    removeBoilerplate(readerDoc);
    const article = new Readability(readerDoc as unknown as ConstructorParameters<typeof Readability>[0], { charThreshold: 200 }).parse();
    if (article?.content && (article.textContent ?? '').trim().length > 200) {
      // Use the cleaned article HTML (not textContent) so paragraph breaks survive.
      const { document: articleDoc } = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`);
      text = blockText(articleDoc.body) || (article.textContent ?? '');
      title = article.title?.trim() || pageTitle;
    }
  } catch {
    // fall through to the plain-body fallback
  }
  if (!text) {
    for (const el of document.querySelectorAll('script, style, noscript, nav, footer, header, svg, form')) el.remove();
    text = blockText(document.body ?? document.documentElement);
  }
  return { title: truncate(title || fallbackTitle, 200), text: normalizeWhitespace(stripFootnotes(text)) };
}

/**
 * Reference lists, footnotes and navigation boxes are text, but not content: indexed,
 * they crowd real paragraphs out of the top-K (a Wikipedia page has dozens of citations).
 */
const BOILERPLATE = [
  // Not 'script': Readability reads the page title from JSON-LD <script> metadata and strips scripts itself.
  'style', 'noscript', 'template', 'svg',
  '.references', '.reflist', '.mw-references-wrap', '.refbegin', 'sup.reference', '.mw-cite-backlink',
  '.navbox', '.vertical-navbox', '.catlinks', '.mw-editsection', '.hatnote', '.metadata', '.ambox', '#toc', '.toc',
  '[role="navigation"]', '[role="doc-endnotes"]', '[role="doc-bibliography"]', '.footnotes', '.bibliography', '.citation',
].join(', ');

function removeBoilerplate(doc: { querySelectorAll(sel: string): Iterable<unknown> }): void {
  for (const el of doc.querySelectorAll(BOILERPLATE) as Iterable<{ remove(): void }>) el.remove();
}

/** A citation-list entry that slipped through ("↑ Smith, J. (2020)…", "^ ..."). */
const isReferenceLine = (line: string) => /^[↑^]/.test(line);

/**
 * Wiki-style footnote markers ("[4]", "[citation needed]") would collide with our
 * own [n] citation syntax and confuse both the LLM and citation parsing.
 */
export const stripFootnotes = (text: string) => text.replace(/\[(?:\d{1,3}|[a-z]|citation needed|note \d+)\]/gi, '');

const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, pre, blockquote, td, dt, dd, figcaption';

interface DomNode {
  tagName: string;
  textContent: string | null;
  parentElement: { closest(sel: string): unknown } | null;
}

/** Trailing sections that list links or citations rather than say anything. */
const SKIP_SECTION = /^(see also|references|notes|external links|further reading|bibliography|sources|citations|footnotes)$/i;

/** Body text with blank lines between block elements, so paragraphs survive for the chunker. */
function blockText(root: { querySelectorAll(sel: string): Iterable<unknown>; textContent: string | null } | null): string {
  if (!root) return '';
  const blocks: string[] = [];
  let skipping = false;
  for (const el of root.querySelectorAll(BLOCKS) as Iterable<DomNode>) {
    // Skip blocks nested in another block (an <li> wrapping a <p>) so text is not duplicated.
    if (el.parentElement?.closest(BLOCKS)) continue;
    const text = el.textContent?.trim() ?? '';
    if (/^H[1-6]$/i.test(el.tagName)) skipping = SKIP_SECTION.test(text);
    if (skipping || !text || isReferenceLine(text)) continue;
    blocks.push(text);
  }
  return blocks.length ? blocks.join('\n\n') : (root.textContent ?? '');
}

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
