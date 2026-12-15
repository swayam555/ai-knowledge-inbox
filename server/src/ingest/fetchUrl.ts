import dns from 'node:dns/promises';
import net from 'node:net';
import { IngestError } from '../http/errors.js';

export interface FetchedPage {
  finalUrl: string;
  contentType: string;
  body: string;
}

export interface FetchOptions {
  timeoutMs: number;
  maxBytes: number;
  allowPrivate: boolean;
}

const MAX_REDIRECTS = 5;
const SUPPORTED = ['text/html', 'application/xhtml+xml', 'text/plain', 'text/markdown'];

/** Addresses a server-side fetcher must never reach (SSRF protection). */
const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // includes cloud metadata 169.254.169.254
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 4],
] as const) {
  blocked.addSubnet(addr, prefix, 'ipv4');
}
for (const [addr, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
] as const) {
  blocked.addSubnet(addr, prefix, 'ipv6');
}

function isBlockedAddress(address: string): boolean {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return blocked.check(mapped[1]!, 'ipv4');
  return blocked.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
}

async function assertPublicHost(url: URL, timeoutMs: number): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : await resolve(host, timeoutMs);
  if (addresses.length === 0) throw new IngestError(`Could not resolve host '${host}'`, true);
  if (addresses.some(isBlockedAddress)) {
    throw new IngestError(`Refusing to fetch '${host}': it resolves to a private or local address`, false);
  }
}

/** getaddrinfo has no timeout of its own and can hang for a long time on a bad resolver. */
async function resolve(host: string, timeoutMs: number): Promise<string[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new IngestError(`DNS lookup for '${host}' timed out`, true)), timeoutMs);
  });
  try {
    const found = await Promise.race([dns.lookup(host, { all: true }).catch(() => []), timeout]);
    return found.map((a) => a.address);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a page server-side with a timeout, a size cap, a content-type allowlist,
 * and an SSRF guard that is re-checked on every redirect hop.
 */
export async function fetchUrl(rawUrl: string, opts: FetchOptions): Promise<FetchedPage> {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!opts.allowPrivate) await assertPublicHost(url, opts.timeoutMs);

    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(opts.timeoutMs),
        headers: {
          'user-agent': 'KnowledgeInbox/1.0 (+https://github.com/swayam555/ai-knowledge-inbox)',
          accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.1',
        },
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new IngestError(timedOut ? `Timed out after ${opts.timeoutMs} ms fetching ${url.host}` : `Could not connect to ${url.host}`, true);
    }

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new IngestError(`Redirected to unsupported protocol ${url.protocol}`, false);
      }
      continue;
    }
    if (!res.ok) {
      // 5xx and 429 may be temporary; other 4xx will not get better by retrying.
      const retryable = res.status >= 500 || res.status === 429;
      throw new IngestError(`The page returned HTTP ${res.status}`, retryable);
    }

    const contentType = (res.headers.get('content-type') ?? 'text/html').split(';')[0]!.trim().toLowerCase();
    if (!SUPPORTED.includes(contentType)) {
      throw new IngestError(`Unsupported content type '${contentType}' (supported: HTML, plain text, Markdown)`, false);
    }
    const body = await readCapped(res, opts.maxBytes);
    return { finalUrl: url.toString(), contentType, body };
  }
  throw new IngestError(`Too many redirects (more than ${MAX_REDIRECTS})`, false);
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes) throw new IngestError(`Page is too large (${declared} bytes, limit ${maxBytes})`, false);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new IngestError(`Page is too large (over ${maxBytes} bytes)`, false);
    }
    parts.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(parts));
}
