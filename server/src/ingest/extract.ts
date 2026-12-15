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
  const pageTitle = document.querySelector('title')?.textContent?.trim() ?? '';

  let text = '';
  let title = pageTitle;
  try {
    // Readability mutates the DOM, so give it its own copy.
    const article = new Readability(parseHTML(body).document as unknown as ConstructorParameters<typeof Readability>[0], { charThreshold: 200 }).parse();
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
 * Wiki-style footnote markers ("[4]", "[citation needed]") would collide with our
 * own [n] citation syntax and confuse both the LLM and citation parsing.
 */
export const stripFootnotes = (text: string) => text.replace(/\[(?:\d{1,3}|[a-z]|citation needed|note \d+)\]/gi, '');

const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, pre, blockquote, td, dt, dd, figcaption';

interface DomNode {
  textContent: string | null;
  parentElement: { closest(sel: string): unknown } | null;
}

/** Body text with blank lines between block elements, so paragraphs survive for the chunker. */
function blockText(root: { querySelectorAll(sel: string): Iterable<unknown>; textContent: string | null } | null): string {
  if (!root) return '';
  const blocks = [...(root.querySelectorAll(BLOCKS) as Iterable<DomNode>)]
    // Skip blocks nested in another block (an <li> wrapping a <p>) so text is not duplicated.
    .filter((el) => !el.parentElement?.closest(BLOCKS))
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);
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
