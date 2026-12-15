import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

/**
 * Every error the API returns has the same shape:
 *   { "error": { "code": "validation_failed", "message": "...", "details": [...], "requestId": "..." } }
 * `code` is stable and machine-readable; `message` is for humans.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what: string, id: string) => new AppError(404, 'not_found', `${what} '${id}' was not found`);

/** Errors raised during ingestion. `retryable` tells the job worker whether another attempt can help. */
export class IngestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'IngestError';
  }
}

export const notFoundRoute: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'route_not_found', `No route for ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id ?? '');
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'validation_failed',
        message: 'Request body or query is invalid',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId,
      },
    });
    return;
  }
  if (err instanceof AppError) {
    if (err.status >= 500) req.log.error({ err }, err.message);
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    return;
  }
  // express.json() parse failures and oversized bodies.
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status === 400 && err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON', requestId } });
    return;
  }
  if (status === 413) {
    res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large', requestId } });
    return;
  }
  req.log.error({ err }, 'unhandled error');
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on our side', requestId } });
};
