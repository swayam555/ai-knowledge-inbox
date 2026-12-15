import type { Config } from '../config.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  /** Called with each text delta when streaming. */
  onToken?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LlmClient {
  readonly model: string;
  complete(req: CompletionRequest): Promise<string>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** Returns null when no key is configured; the answer service then uses extractive mode. */
export function createLlmClient(config: Config): LlmClient | null {
  if (!config.LLM_API_KEY) return null;
  return new OpenAiCompatibleClient(config.LLM_BASE_URL, config.LLM_API_KEY, config.LLM_MODEL, config.LLM_TIMEOUT_MS);
}

/**
 * Minimal client for the OpenAI chat-completions wire format, which OpenAI, Groq,
 * Together, OpenRouter, Ollama and LM Studio all speak. Streams when `onToken` is given.
 */
export class OpenAiCompatibleClient implements LlmClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async complete({ messages, onToken, signal }: CompletionRequest): Promise<string> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ model: this.model, messages, temperature: 0.1, max_tokens: 700, stream: Boolean(onToken) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      throw new LlmError(name === 'TimeoutError' ? `LLM did not respond within ${this.timeoutMs} ms` : 'Could not reach the LLM API');
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new LlmError(`LLM API returned HTTP ${res.status}: ${body}`, res.status);
    }
    if (!onToken) {
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return json.choices?.[0]?.message?.content ?? '';
    }
    return readStream(res, onToken);
  }
}

/** Parses an OpenAI-style server-sent-event stream into text deltas. */
async function readStream(res: Response, onToken: (delta: string) => void): Promise<string> {
  if (!res.body) return '';
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return full;
      try {
        const delta = (JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onToken(delta);
        }
      } catch {
        // ignore keep-alive or malformed lines
      }
    }
  }
  return full;
}
