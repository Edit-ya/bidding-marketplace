import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { API_ROOT, REPO_ROOT } from './config.js';
import { loadUser } from './middleware/auth.js';
import { serverTime } from './middleware/common.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { routes } from './routes/index.js';

/** Builds the Express app (no listening, no background jobs), so tests can drive it directly. */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());
  app.use(serverTime);
  app.use(loadUser);

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api', routes);
  app.use('/api', notFoundHandler);

  app.use('/images', express.static(path.join(API_ROOT, 'public', 'images'), { maxAge: '1h' }));

  // In production the API also serves the built web app (one container, one port).
  const webDist = path.join(REPO_ROOT, 'web', 'dist');
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|images\/).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
