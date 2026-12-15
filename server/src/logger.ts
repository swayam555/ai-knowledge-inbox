import pino, { type Logger } from 'pino';

export type { Logger };

/**
 * JSON logs in production (one object per line, easy to ship to any log store);
 * pretty output when a human runs `npm run dev`.
 */
export function createLogger(level: string): Logger {
  const pretty = process.env.NODE_ENV !== 'production' && process.stdout.isTTY;
  return pino({
    level,
    base: { service: 'knowledge-inbox' },
    redact: { paths: ['req.headers.authorization', '*.apiKey', '*.LLM_API_KEY'], censor: '[redacted]' },
    ...(pretty ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,service' } } } : {}),
  });
}
