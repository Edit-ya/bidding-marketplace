import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { isPgError, PG } from '../db/pool.js';

/** An error with an HTTP status and a machine-readable code; anything else in `extra` is sent too. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string, extra?: Record<string, unknown>) =>
  new HttpError(400, code, message, extra);
export const unauthorized = (message = 'Please log in') => new HttpError(401, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) => new HttpError(403, code, message);
export const notFound = (what = 'Not found') => new HttpError(404, 'NOT_FOUND', what);
export const conflict = (code: string, message: string, extra?: Record<string, unknown>) =>
  new HttpError(409, code, message, extra);

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound('No such route'));

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    return;
  }
  if (err instanceof ZodError) {
    const details: Record<string, string> = {};
    for (const issue of err.issues) details[issue.path.join('.') || '_'] ??= issue.message;
    res.status(400).json({ error: 'Some fields are invalid', code: 'VALIDATION', details });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON body', code: 'BAD_JSON' });
    return;
  }
  // Express's own middleware (static files, body parser) sets a status, e.g. 404 for a missing model file.
  const status = Number(err?.status ?? err?.statusCode);
  if (status >= 400 && status < 500) {
    res.status(status).json(
      status === 404 ? { error: 'Not found', code: 'NOT_FOUND' } : { error: 'Bad request', code: 'BAD_REQUEST' },
    );
    return;
  }
  // Postgres "numeric value out of range": a number from the request that the schemas let through
  if (isPgError(err, PG.numericOutOfRange)) {
    res.status(400).json({ error: 'A number in the request is too large', code: 'BAD_PARAM' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side', code: 'INTERNAL' });
};
