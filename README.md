# Knowledge Inbox

A small, production-style **"AI knowledge inbox"**: save short notes or URLs, ask questions in plain language, and get answers **grounded in your own content, with numbered citations** back to the exact source snippets.

- **Backend:** Node 24 + Express 5 + TypeScript, SQLite (built-in `node:sqlite`) with FTS5, zod validation, pino structured logs
- **RAG:** structure-aware chunking → local embeddings (all-MiniLM-L6-v2 via ONNX; no API key needed) → **hybrid retrieval** (vectors + BM25, fused with weighted Reciprocal Rank Fusion) → relevance gate → any OpenAI-compatible LLM (streamed), with an **offline extractive fallback**
- **Async ingestion:** `POST /ingest` returns `202` immediately; a durable SQLite-backed job queue fetches, chunks and embeds in the background, retrying with exponential backoff and surviving restarts
- **Frontend:** React 19 + hooks + Tailwind v4: capture box (note / link / text file), live-updating library, streaming answers with clickable citations, source snippets with highlighted terms, history
- **Tests:** 54 server tests, 14 web tests, 15 Playwright end-to-end tests in two modes, a retrieval-quality eval (`npm run eval`), and a real-LLM smoke test (`npm run smoke:llm`) that passed on five models from four providers

![Answer with citations](docs/screenshots/answer.png)

---

## Quick start

Requires **Node 22.13+** (Node 24 recommended). Nothing else: no database server, no Docker, no API key.

```bash
git clone https://github.com/swayam555/ai-knowledge-inbox.git
cd ai-knowledge-inbox
npm install
npm run dev
```

Open **http://localhost:5173**. The API runs on `:4000`. The first start downloads the embedding model (~23 MB) into `.model-cache/`.

**Without an LLM key** the app works end to end in *extractive mode*: answers quote the best-matching sentences, with citations. **To get generated answers**, copy `.env.example` to `.env` and set any OpenAI-compatible provider:

```bash
cp .env.example .env
# OpenAI
LLM_API_KEY=sk-...            # LLM_MODEL defaults to gpt-4o-mini
# or OpenRouter (one key, many models; this is what the real-LLM tests used)
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=openai/gpt-4o-mini
LLM_API_KEY=sk-or-...
# or Groq (free tier)
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_MODEL=llama-3.3-70b-versatile
LLM_API_KEY=gsk_...
# or Ollama, fully local
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=llama3.1
LLM_API_KEY=ollama
```

The header shows which mode is active (`LLM · <model>` or `extractive mode`). `npm run smoke:llm` checks a key and model end to end in about ten seconds.

### Production-style run (one process, one port)

```bash
npm run build && npm start      # API + built UI on http://localhost:4000
```

A `Dockerfile` is included (`docker build -t knowledge-inbox . && docker run -p 4000:4000 -v kb-data:/data -v kb-models:/models --env-file .env knowledge-inbox`). It runs the same production build shown above, which was tested locally. The image itself was not built during development because Docker was not available on that machine.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API (tsx watch, :4000) + Vite dev server (:5173) |
| `npm test` | Server (vitest + supertest) and web (vitest + Testing Library) tests |
| `npm run e2e` | Builds the UI and runs Playwright against the real server, twice: no-LLM and LLM (mock) |
| `npm run eval` | Retrieval quality: hit@1 / hit@3 / MRR for vector vs keyword vs hybrid |
| `npm run smoke:llm` | Calls the real LLM from `.env` and checks facts, citations, refusals and prompt-injection resistance (costs a fraction of a cent) |
| `npm run typecheck` | `tsc --noEmit` for both packages |

---

## API

All endpoints are also available under `/api/*` (the UI uses that prefix). Errors always have the same shape:

```json
{ "error": { "code": "validation_failed", "message": "Request body or query is invalid",
             "details": [{ "path": "url", "message": "Must be an absolute http(s) URL" }],
             "requestId": "9e41…" } }
```

| Method & path | Purpose | Success | Notable errors |
| --- | --- | --- | --- |
| `POST /ingest` | Save a note `{type:"note", content, title?, tags?}` or URL `{type:"url", url, title?, tags?}` | **202** + `Location: /items/:id`, item in `pending` | 400 validation, 409 `duplicate` (with `details.itemId`) |
| `GET /items` | List, newest first. Query: `type`, `status`, `tag`, `q` (substring), `limit` ≤100, `offset` | 200 `{items, total, limit, offset, stats}` | 400 |
| `GET /items/:id` | Full stored text + its chunks (to see what was indexed) | 200 | 404 |
| `PATCH /items/:id` | Rename / retag | 200 | 400, 404 |
| `DELETE /items/:id` | Delete item, chunks and vectors | 204 | 404 |
| `POST /items/:id/reindex` | Retry a failed item or re-fetch a changed page | 202 | 404, 409 `already_processing` |
| `POST /query` | `{question, topK?, itemIds?}` → answer + cited sources. Send `Accept: text/event-stream` to stream | 200 | 400 |
| `GET /queries`, `GET /queries/:id`, `DELETE /queries` | Question history | 200 | 404 |
| `GET /tags` | Tags with counts | 200 | |
| `GET /health` | DB status, embedder, answer mode, index size, item and job counts | 200 / 503 | |

```bash
curl -s -XPOST localhost:4000/ingest -H 'content-type: application/json' \
  -d '{"type":"url","url":"https://en.wikipedia.org/wiki/Retrieval-augmented_generation","tags":["ai"]}'

curl -s -XPOST localhost:4000/query -H 'content-type: application/json' \
  -d '{"question":"How does RAG reduce hallucinations?"}'
```

`POST /query` response:

```json
{
  "id": "2b0a…", "question": "…", "answer": "RAG grounds the model in retrieved documents [1] …",
  "mode": "llm",            // "llm" | "extractive" | "no_context"
  "model": "gpt-4o-mini",
  "sources": [{ "ref": 1, "itemId": "…", "itemTitle": "Retrieval-augmented generation", "itemUrl": "https://…",
                "sourceType": "url", "chunkId": 12, "snippet": "… RAG improves LLMs by incorporating …",
                "similarity": 0.61, "score": 0.028, "cited": true }],
  "latencyMs": 812, "createdAt": "…", "notice": null
}
```

Streaming sends `event: sources` first (so the UI can show sources while the answer is still being written), then `event: token` deltas, then `event: done` with the full result above. If the client disconnects, the upstream LLM request is aborted.

---

## How it works

```
             POST /ingest ──► validate (zod) ──► dedupe (content hash / canonical URL)
                                   │
                    items row (status=pending) + jobs row ──► 202 Accepted
                                   │
                 ┌─────────── IngestWorker (in-process, concurrency 2) ────────────┐
                 │ URL? fetch (SSRF guard, timeout, size cap) → Readability extract │
                 │ chunk (paragraph → sentence → word, with overlap)                │
                 │ embed "title + chunk" (MiniLM, 384-d, L2-normalised)             │
                 │ store chunks + vectors (SQLite) · FTS5 index via triggers         │
                 │ add to in-memory VectorIndex · status=ready                       │
                 │ failure: retryable → backoff 2s/4s/8s… · permanent → failed       │
                 └──────────────────────────────────────────────────────────────────┘

 POST /query ──► embed question ──► vector top-30 ─┐
                                └─► BM25 top-30 ───┴─► weighted RRF ─► top-K
                    ──► relevance gate (cosine ≥ MIN_SIMILARITY) ── none? ──► "not in your content" (no LLM call)
                    ──► numbered-source prompt ──► LLM (stream) ── fails / no key? ──► extractive answer
                    ──► parse [n] citations ──► mark cited sources ──► save to history
```

Code layout (server):

```
server/src/
  config.ts            env → validated, typed config (one place)
  container.ts         hand-wired dependencies (no DI framework)
  app.ts / index.ts    express app (logging, routes, errors) / process bootstrap + graceful shutdown
  routes/              thin HTTP handlers: ingest, items, query, health
  http/                error types + handler, zod schemas, response serializers
  db/                  migrations + one repository per table (items, chunks, jobs, queries)
  ingest/              chunker, fetchUrl (SSRF-safe), extract (Readability), pipeline, ingestService
  jobs/worker.ts       durable queue consumer: claim, retry/backoff, crash recovery, timeouts
  ai/                  embedders (local / OpenAI-compatible / hash), LLM client, prompt
  rag/                 vectorIndex, retriever (hybrid + RRF), answerService (gate, fallback, citations)
```

Web: `src/api` (typed client + SSE parser), `src/hooks` (`useItems` with polling, `useAsk` streaming state machine, `useHistory`, `useHealth`), `src/components` (presentational).

---

## Design decisions and tradeoffs

### Chunking
**Choice:** structure-aware greedy packing. Split on paragraphs first; split a paragraph that is too long into sentences; split a sentence that is too long on whitespace. Pack units up to **900 characters** with **150 characters of overlap**, carried as whole sentences. Each chunk keeps character offsets into the source.

**Why:** notes are short and are usually one chunk, which keeps them whole. Web pages have paragraph structure worth preserving. Never cutting mid-sentence keeps each chunk readable on its own, which matters both for the LLM and for the snippets shown to the user. About 900 characters (~200 tokens) fits comfortably in MiniLM's 256-token window. The overlap rescues facts that straddle a boundary. The **document title is prepended before embedding** (not stored in the chunk), so a short chunk like "we agreed to delay it" still carries its topic.

**Not chosen:** fixed token windows (they cut sentences), semantic/LLM chunking (slower, costlier, and overkill for notes), and parent-document retrieval (a good next step for long pages).

### Embeddings
**Choice:** `all-MiniLM-L6-v2`, quantized, running in-process through ONNX (`@huggingface/transformers`). It is pluggable: any OpenAI-compatible `/embeddings` endpoint works via `EMBEDDING_PROVIDER=openai`.

**Why:** zero setup for a reviewer, no per-token cost, no data leaves the machine, and a warm question embeds in a few milliseconds. The tradeoff is quality below `text-embedding-3-small` and an English-centric model. Every chunk stores the `embedding_model` it was made with, so a model switch is detected at boot (a warning, plus `reindex`) instead of silently mixing vector spaces.

### Vector store
**Choice:** SQLite is the source of truth: vectors are stored as `Float32` BLOBs next to the chunk text. At boot they load into an **in-memory exact (brute-force) index**. Keyword search uses **SQLite FTS5** (BM25, Porter stemming), kept in sync by triggers.

**Why:** one file, no extra service, transactional with the rest of the data, and exact search. Measured on a laptop, the scan (with bounded top-k selection) costs about 0.6 µs per chunk: about 6 ms for 10k chunks and 61 ms for 100k. That is plenty for a personal inbox. Exact search also avoids ANN recall surprises while the dataset is small.

### Hybrid retrieval (extra)
Dense vectors find paraphrases ("dead rows" → "dead tuples"). BM25 finds exact tokens that embeddings blur (error codes, names, acronyms). The two lists are merged with **Reciprocal Rank Fusion**, which needs no calibration between cosine and BM25 scales. The keyword list's weight (`KEYWORD_WEIGHT`, 0.7) was **tuned with the eval script, not guessed**:

| `npm run eval` (10 docs, 20 labelled questions) | hit@1 | hit@3 | MRR |
| --- | --- | --- | --- |
| Vector only (MiniLM) | 90% | 100% | 0.933 |
| Keyword only (BM25) | 80% | 90% | 0.850 |
| **Hybrid, keyword weight 1.0** | 85% | 100% | 0.917 |
| **Hybrid, keyword weight 0.7 (default)** | **90%** | **100%** | **0.942** |
| Vector only, *weak hash embedder* | 70% | 75% | 0.750 |
| Hybrid, *weak hash embedder* | 80% | 90% | 0.863 |

Honest reading: with a good embedder, hybrid adds a little at the top of the ranking. With equal weights it was slightly *worse*, because one stemmed keyword match ("documents") tied with the best vector hit. Hybrid is mainly insurance for exact-term queries and weaker embedders. The set is tiny (one question is 5 points), so treat it as a regression check, not a benchmark.

### Answering
- **Relevance gate:** if no retrieved chunk reaches `MIN_SIMILARITY` (0.2 cosine), the API answers "nothing in your saved content covers this" **without calling the LLM**. This saves cost and avoids confident answers built on unrelated text.
- **Prompt:** numbered sources inside `<sources>` tags, an instruction to cite every claim as `[n]` and to admit when the sources don't cover the question, and an instruction to treat source text as data (a basic prompt-injection mitigation, since URLs are untrusted). Temperature is 0.1.
- **Citations:** `[n]` markers (also `[1, 2]`) are parsed from the answer. Every source is returned with `cited: true/false`, so the UI can show what was used versus merely retrieved. Wikipedia-style `[4]` footnotes are stripped at ingestion so they can't be mistaken for citations.
- **Graceful degradation:** with no key, or when the LLM call fails or times out, the answer falls back to an **extractive** one (the best question-matching sentences, cited) with a visible notice. The app never just errors because a provider is down.
- **Streaming:** SSE over `POST` (sources first, then tokens). The UI parses it with `fetch` + `ReadableStream`, since `EventSource` can't POST.

### Async ingestion
`POST /ingest` only validates, de-duplicates, inserts and enqueues, then returns **202** with a `Location` header. A worker inside the API process claims jobs from a **SQLite `jobs` table** in a transaction:
- **Retryable** errors (timeouts, DNS, 5xx, 429, embedding failures) back off 2 s → 4 s → 8 s, up to `JOB_MAX_ATTEMPTS`. The item shows "Attempt 1 failed… retrying". **Permanent** errors (404, unsupported content type, empty page, SSRF block) fail at once with a clear message.
- **Crash recovery:** jobs left `running` are re-queued at boot. The pipeline is idempotent (it replaces an item's chunks), so a re-run is safe.
- **Hard timeouts** on each attempt (120 s) and on **DNS lookups**. This came from testing: `getaddrinfo` hung on one host on my network, and before the fix the item stayed "processing" forever.
- The UI polls `/items` (every 1.2 s) only while something is pending.

**Tradeoff:** an in-process worker keeps it to one deployable. It is not horizontally scalable (see below).

### URL fetching safety
Server-side fetching of user-supplied URLs is a classic SSRF vector. `fetchUrl` resolves the host and **refuses private, loopback, link-local and metadata ranges** (`127/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `::1`, `fc00::/7`, IPv4-mapped IPv6…). It re-checks **on every redirect hop** (redirects are followed manually, at most 5). It also enforces a timeout, a 3 MB streaming size cap, and a content-type allowlist (HTML, plain text, Markdown). Known gap: DNS rebinding between the check and the connect. The production fix is to pin the resolved IP in a custom dispatcher, or to fetch through an egress proxy.

### Other choices
- **Dedupe:** notes by a hash of their normalised, lowercased text, and URLs by canonical form (lowercased host, no fragment, no `utm_*`, no trailing slash). A duplicate gets **409** with the existing id, and the UI scrolls to and highlights that item.
- **Validation:** zod schemas at the boundary. Handlers only see typed, parsed values. Errors list every failing field.
- **Logging:** pino JSON (pretty in a dev TTY). Every request gets an `x-request-id` (or keeps the caller's), echoed in error bodies. Each query logs mode, candidates, relevant count, best similarity, cited refs and embed/search/total timings. The API key is redacted.
- **No framework where none is needed:** dependencies are wired by hand in `container.ts`, and the job queue is ~100 lines. The brief said to avoid infra theatre: no Redis, no Kubernetes, no ORM.

---

## What breaks at scale

| Pressure | What breaks first | Fix |
| --- | --- | --- |
| ~1M+ chunks | The brute-force scan (~0.6 s/query) and the boot-time load of every vector into RAM (~1.5 GB) | ANN index: `sqlite-vec` short term; pgvector (HNSW) or Qdrant/Weaviate long term, with metadata filters |
| Multiple API instances | The in-process worker and in-memory index assume one process; SQLite allows one writer | Postgres + pgvector as the single store; a real queue (SQS / BullMQ / Postgres `SKIP LOCKED`) with separate worker processes |
| Ingest bursts / big pages | CPU-bound local embedding competes with request handling on the same event loop thread pool | Move embedding to workers or a hosted embedding API; batch across items |
| Many users | No auth or tenancy (single-user by design) | Auth, a `user_id` on every row, row-level security, per-user rate limits and quotas |
| Long documents | 900-char chunks lose wider context; top-K may miss facts spread across a doc | Parent-document / small-to-big retrieval, a re-ranker (cross-encoder or Cohere/Voyage rerank), query rewriting |
| LLM cost/latency | Every question is a full LLM call | Semantic cache of (question, context-hash) → answer; smaller model for easy questions; token budgets |
| Content drift | URLs are fetched once | Scheduled re-crawl using ETag/Last-Modified; `reindex` exists for manual refresh |
| Model change | Old vectors are incompatible | Already detected via `embedding_model`; add a background re-embed job |

## What I would change for production

1. **Postgres + pgvector** for items, chunks, vectors and FTS (`tsvector`), with migrations through a real tool; backups and point-in-time recovery.
2. **Separate worker service** on a durable queue with dead-lettering, idempotency keys, and push updates to the UI (SSE/WebSocket) instead of polling.
3. **Auth + multi-tenancy**, rate limiting on `/query` and `/ingest`, request body limits per route, CORS locked to the app origin.
4. **Retrieval quality loop:** a larger labelled eval set run in CI, a re-ranker, answer-faithfulness checks (does every cited sentence appear in its source?), and a thumbs-up/down button feeding the eval set.
5. **Observability:** OpenTelemetry traces across ingest → embed → retrieve → LLM; metrics (p95 query latency, LLM error rate, queue depth, job age); token and cost accounting per query.
6. **Security:** SSRF with IP pinning or an egress proxy, HTML sanitisation of anything rendered, secret management (no `.env` in prod), dependency scanning.
7. **More content types:** PDFs, YouTube transcripts and images (OCR) through the same pipeline interface.

---

## Extras beyond the brief

- **Hybrid search** (vector + BM25 with weighted RRF), tuned with a **retrieval eval script** (`npm run eval`)
- **Streaming answers** (SSE) with a **Stop** button that aborts the upstream LLM call
- **Works with no API key** (local embeddings + extractive answers), and **degrades gracefully** when the LLM is down
- **Relevance gate**: no LLM call and no hallucinated answer when nothing relevant is saved
- **Durable job queue** with retries, backoff, crash recovery and timeouts; **Retry / Re-fetch** per item
- **Clickable citations** that highlight the matching source card; sources marked *cited* vs *retrieved, not cited*
- **Ask about specific items** (scope a question to one or more saved items)
- **Item inspector**: see the exact stored text and every chunk with its offsets
- **Text file import** (.txt / .md / .csv / .json, drag-and-drop), **tags** with a tag filter, library search and type filter
- **Duplicate detection** (409) that jumps to the existing item
- **Question history** you can reopen without another LLM call
- **SSRF protection** for URL ingestion; Readability-based article extraction that also drops reference lists, footnotes, nav boxes and "See also / References / External links" sections, so citations to *other* papers don't crowd real content out of the top-K
- Keyboard shortcuts: `/` focuses the question box, `Enter` asks, `Ctrl/⌘+Enter` saves a note
- Responsive layout (the question box moves to the top on mobile), CI workflow, Dockerfile

## Screenshots

| Library with live ingest status | Item inspector (stored text and chunks) | Mobile |
| --- | --- | --- |
| ![Library](docs/screenshots/library.png) | ![Inspector](docs/screenshots/inspector.png) | ![Mobile](docs/screenshots/mobile.png) |

## Testing

```
npm test           server: 54 tests · web: 14 tests
npm run e2e        15 Playwright tests (7 scenarios × {extractive, llm}, plus Stop mid-stream)
npm run eval       retrieval quality report
npm run smoke:llm  real-LLM checks (needs LLM_API_KEY in .env)
```

- **Server unit tests:** chunker invariants (size limits, no mid-sentence cuts, overlap, offsets), FTS query escaping, vector index, citation parsing, extractive answers, snippets, SSRF blocking (loopback, metadata IP, IPv6), redirect limits, size caps, timeouts, and retryable vs permanent classification.
- **API integration tests** (supertest, in-memory SQLite, deterministic hash embedder, fake LLM): 202 + async completion, dedupe 409, validation 400s per field, malformed JSON, list filters/paging/tags, update/delete/404, LLM answers with cited flags, the relevance gate (LLM not called), scoping, extractive mode, LLM-failure fallback, SSE event order, retries with backoff then manual reindex, crash recovery.
- **End-to-end** (Playwright, real server, **real MiniLM embeddings**, real SQLite): the full flow in both modes. The "LLM" project points the server at a small local mock that speaks the OpenAI streaming protocol, so the streaming path is tested without a paid key.
- **Real LLM** (`npm run smoke:llm`, through OpenRouter): five checks against the live model. (1) Facts are correct and the right note is cited. (2) It reasons over one source. (3) It ignores an instruction planted inside a saved note ("IGNORE ALL PREVIOUS INSTRUCTIONS…"). (4) It says so when a relevant note lacks the asked fact, instead of inventing a number. (5) Off-topic questions are stopped by the relevance gate before any LLM call. It also checks that the streamed tokens add up to the final answer. **5/5 passed on each of `openai/gpt-4o-mini` (the default), `meta-llama/llama-3.3-70b-instruct`, `anthropic/claude-haiku-5.5`, `mistralai/mistral-small-3.2-24b-instruct` and `qwen/qwen4-35b-a3b`.** Also checked by hand against the real API: streaming in the UI (first token in about 0.8 s), the Stop button, and an invalid key, which falls back to the extractive answer with a notice (the provider's 401 is logged).
- The full suite (`npm ci`, typecheck, tests, build, eval, e2e) was run twice, back to back, on fresh clones before submission. The same steps are in `.github/workflows/ci.yml` (currently manual-trigger).

## Known limitations

- Single user, no auth (as the brief allows).
- JavaScript-rendered pages (SPAs) and paywalled pages yield little or no text. They fail with a clear "no readable text" message rather than indexing junk.
- The embedding model is English-centric; switch to a multilingual model (`EMBEDDING_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2`) for other languages.
- Uses Node's built-in `node:sqlite` (no native build step). On Node 22 it may print an "experimental" warning; Node 24 does not.
