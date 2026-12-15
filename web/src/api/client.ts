import type {
  ApiErrorBody,
  Chunk,
  Citation,
  Health,
  IngestInput,
  ItemDetail,
  ItemsPage,
  ItemStatus,
  ItemSummary,
  QueryResult,
  SourceType,
} from './types';
import { parseSseStream } from './sse';

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Human-readable message, including per-field validation errors. */
  get friendly(): string {
    if (this.code === 'validation_failed' && Array.isArray(this.details)) {
      return (this.details as { message: string }[]).map((d) => d.message).join('. ');
    }
    return this.message;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', accept: 'application/json', ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Is the API running?');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return body as T;
}

export interface ListParams {
  type?: SourceType;
  status?: ItemStatus;
  tag?: string;
  q?: string;
  limit?: number;
}

export const api = {
  health: () => request<Health>('/health'),

  listItems(params: ListParams = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<ItemsPage>(`/items${qs.size ? `?${qs}` : ''}`);
  },

  getItem: (id: string) => request<{ item: ItemDetail; chunks: Chunk[] }>(`/items/${id}`),

  ingest: (input: IngestInput) =>
    request<{ item: ItemSummary }>('/ingest', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.item),

  updateItem: (id: string, patch: { title?: string; tags?: string[] }) =>
    request<{ item: ItemSummary }>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }).then((r) => r.item),

  deleteItem: (id: string) => request<void>(`/items/${id}`, { method: 'DELETE' }),

  reindexItem: (id: string) =>
    request<{ item: ItemSummary }>(`/items/${id}/reindex`, { method: 'POST' }).then((r) => r.item),

  tags: () => request<{ tags: { tag: string; count: number }[] }>('/tags').then((r) => r.tags),

  history: (limit = 20) => request<{ queries: QueryResult[] }>(`/queries?limit=${limit}`).then((r) => r.queries),

  clearHistory: () => request<{ deleted: number }>('/queries', { method: 'DELETE' }),
};

export interface StreamHandlers {
  onSources(sources: Citation[]): void;
  onToken(delta: string): void;
}

/**
 * POST /query with `Accept: text/event-stream`. Resolves with the final result;
 * rejects with ApiError on validation/server errors. Abort with `signal`.
 */
export async function streamQuery(
  body: { question: string; topK?: number; itemIds?: string[] },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<QueryResult> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Is the API running?');
  }
  if (!res.ok || !res.body) {
    const err = ((await res.json().catch(() => null)) as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `Request failed (${res.status})`, err?.details);
  }

  let result: QueryResult | null = null;
  for await (const { event, data } of parseSseStream(res.body)) {
    if (event === 'sources') handlers.onSources((data as { sources: Citation[] }).sources);
    else if (event === 'token') handlers.onToken((data as { delta: string }).delta);
    else if (event === 'done') result = data as QueryResult;
    else if (event === 'error') {
      const e = data as { code: string; message: string };
      throw new ApiError(500, e.code, e.message);
    }
  }
  if (!result) throw new ApiError(500, 'stream_incomplete', 'The answer stream ended unexpectedly');
  return result;
}
