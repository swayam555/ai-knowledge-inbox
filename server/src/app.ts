import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { pinoHttp } from 'pino-http';
import type { Services } from './container.js';
import { errorHandler, notFoundRoute } from './http/errors.js';
import { healthRouter } from './routes/health.js';
import { ingestRouter } from './routes/ingest.js';
import { itemsRouter } from './routes/items.js';
import { queryRouter } from './routes/query.js';

export interface AppOptions {
  /** Directory with the built React app to serve on the same origin (production mode). */
  webDir?: string;
}

export function createApp(services: Services, opts: AppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use(
    pinoHttp({
      logger: services.log,
      genReqId: (req, res) => {
        const id = (req.headers['x-request-id'] as string | undefined)?.slice(0, 64) || randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      // Keep access logs to one compact line per request.
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );

  if (services.config.CORS_ORIGIN) {
    const origin = services.config.CORS_ORIGIN;
    app.use((req, res, next) => {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-headers', 'content-type, accept, x-request-id');
      res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return void res.status(204).end();
      next();
    });
  }

  app.use(express.json({ limit: '256kb' }));

  const api = [healthRouter, ingestRouter, itemsRouter, queryRouter].map((r) => r(services));
  // The spec's paths (/ingest, /items, /query) plus an /api prefix for deployments behind one origin.
  app.use(api);
  app.use('/api', api);

  if (opts.webDir && fs.existsSync(path.join(opts.webDir, 'index.html'))) {
    app.use(express.static(opts.webDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res, next) => {
      if (!req.accepts('html')) return next();
      // `root` matters: without it, `send` rejects absolute paths that contain a dot-directory (e.g. ~/.local/...).
      res.sendFile('index.html', { root: opts.webDir! });
    });
  }

  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}
