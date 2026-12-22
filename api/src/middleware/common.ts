import type { RequestHandler } from 'express';
import { MAX_INT } from '../schemas/index.js';
import { badRequest } from './errors.js';

/** Every response tells the browser the server's clock, so countdowns can correct for a wrong local clock. */
export const serverTime: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Server-Now', String(Date.now()));
  next();
};

/** Parses a positive integer route parameter, e.g. /products/:id. */
export function idParam(value: unknown, name = 'id'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > MAX_INT) throw badRequest('BAD_PARAM', `Invalid ${name}`);
  return n;
}
