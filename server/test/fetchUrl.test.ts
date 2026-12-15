import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractText } from '../src/ingest/extract.js';
import { fetchUrl } from '../src/ingest/fetchUrl.js';
import { IngestError } from '../src/http/errors.js';
import { html, startSite } from './helpers.js';

const open = { timeoutMs: 2000, maxBytes: 50_000, allowPrivate: true };
let site: Awaited<ReturnType<typeof startSite>>;

beforeAll(async () => {
  site = await startSite({
    '/article': (res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html('Tea guide', ['Green tea is steamed.', 'Black tea is oxidised.'])),
    '/moved': (res) => res.writeHead(301, { location: '/article' }).end(),
    '/loop': (res) => res.writeHead(302, { location: '/loop' }).end(),
    '/pdf': (res) => res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF'),
    '/huge': (res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(60_000)),
    '/boom': (res) => res.writeHead(503).end(),
    '/slow': () => {
      /* never responds */
    },
  });
});
afterAll(() => site.close());

const expectIngestError = async (p: Promise<unknown>, message: RegExp, retryable: boolean) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IngestError);
  expect((err as IngestError).message).toMatch(message);
  expect((err as IngestError).retryable).toBe(retryable);
};

describe('fetchUrl', () => {
  it('follows redirects and returns the final URL', async () => {
    const page = await fetchUrl(`${site.base}/moved`, open);
    expect(page.finalUrl).toBe(`${site.base}/article`);
    expect(page.contentType).toBe('text/html');
  });

  it('blocks private and loopback addresses unless allowed (SSRF)', async () => {
    await expectIngestError(fetchUrl(`${site.base}/article`, { ...open, allowPrivate: false }), /private or local/, false);
    await expectIngestError(fetchUrl('http://169.254.169.254/latest/meta-data', { ...open, allowPrivate: false }), /private or local/, false);
    await expectIngestError(fetchUrl('http://[::1]:1/', { ...open, allowPrivate: false }), /private or local/, false);
  });

  it('classifies failures as retryable or permanent', async () => {
    await expectIngestError(fetchUrl(`${site.base}/missing`, open), /HTTP 404/, false);
    await expectIngestError(fetchUrl(`${site.base}/boom`, open), /HTTP 503/, true);
    await expectIngestError(fetchUrl(`${site.base}/pdf`, open), /Unsupported content type/, false);
    await expectIngestError(fetchUrl(`${site.base}/huge`, open), /too large/, false);
    await expectIngestError(fetchUrl(`${site.base}/loop`, open), /Too many redirects/, false);
  });

  it('times out on a server that never answers', async () => {
    await expectIngestError(fetchUrl(`${site.base}/slow`, { ...open, timeoutMs: 300 }), /Timed out/, true);
  });
});

describe('extractText', () => {
  it('drops navigation and footer boilerplate and keeps paragraphs', () => {
    const long = 'Oolong tea sits between green and black tea in oxidation. '.repeat(6);
    const doc = extractText(html('Tea', [long, 'Brew it at 90 degrees.']), 'text/html', 'host');
    expect(doc.title).toBe('Tea');
    expect(doc.text).toContain('Brew it at 90 degrees.');
    expect(doc.text).not.toContain('Login');
    expect(doc.text).not.toContain('Example Corp');
    expect(doc.text).toContain('\n\n');
  });

  it('strips wiki footnote markers that would clash with [n] citations', () => {
    const doc = extractText(html('T', ['RAG reduces hallucinations.[4] It was proposed in 2020.[citation needed]']), 'text/html', 'h');
    expect(doc.text).toContain('RAG reduces hallucinations. It was proposed in 2020.');
  });

  it('uses the first line of plain text as the title', () => {
    expect(extractText('# Notes\n\nbody', 'text/markdown', 'h').title).toBe('Notes');
  });
});

describe('extractText boilerplate removal', () => {
  it('keeps the clean article title that Readability takes from JSON-LD metadata', () => {
    const body = `<html><head><title>Vectors - Wikipedia</title>
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","name":"Vectors","headline":"Vectors"}</script>
      </head><body><article><h1>Vectors</h1><p>${'Vectors store embeddings for similarity search. '.repeat(8)}</p></article></body></html>`;
    expect(extractText(body, 'text/html', 'h').title).toBe('Vectors');
  });

  it('drops reference lists, footnotes and nav boxes so they are not indexed', () => {
    const body = `<html><head><title>Vectors</title></head><body><article>
      <h1>Vectors</h1>
      <p>${'A vector database stores embeddings and answers nearest neighbour queries. '.repeat(5)}</p>
      <p>HNSW is a popular graph index.<sup class="reference">[3]</sup></p>
      <h2>References</h2>
      <div class="reflist"><ol class="references"><li>↑ Malkov, Yury (2016). "Efficient and robust ANN search".</li></ol></div>
      <ul><li>^ Another stray citation, 2019.</li></ul>
      <div class="navbox">Databases · SQL · NoSQL · Graph</div>
      <h2>See also</h2><ul><li>Graph database – Database using graph structures</li></ul>
      <h2>External links</h2><ul><li>Official site</li></ul>
    </article></body></html>`;
    const doc = extractText(body, 'text/html', 'h');
    expect(doc.text).toContain('HNSW is a popular graph index.');
    expect(doc.text).not.toContain('Malkov');
    expect(doc.text).not.toContain('stray citation');
    expect(doc.text).not.toContain('NoSQL');
    expect(doc.text).not.toMatch(/See also|Graph database|External links|Official site/);
  });
});
