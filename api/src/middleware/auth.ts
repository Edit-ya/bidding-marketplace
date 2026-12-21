import type { Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { forbidden, unauthorized } from './errors.js';

export interface AuthUser {
  id: number;
  name: string;
  role: 'buyer' | 'admin';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const COOKIE = 'sid';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function setSession(res: Response, user: AuthUser): void {
  const token = jwt.sign({ name: user.name, role: user.role }, config.jwtSecret, {
    subject: String(user.id),
    expiresIn: '7d',
  });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction && process.env.COOKIE_SECURE === 'true',
    maxAge: MAX_AGE_MS,
    path: '/',
  });
}

export function clearSession(res: Response): void {
  res.clearCookie(COOKIE, { path: '/' });
}

/** Reads the session cookie if present. Never rejects: use requireAuth for that. */
export const loadUser: RequestHandler = (req, _res, next) => {
  req.user = userFromRequest(req);
  next();
};

export function userFromRequest(req: Request): AuthUser | undefined {
  const token = req.cookies?.[COOKIE];
  if (!token) return undefined;
  try {
    const claims = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    return { id: Number(claims.sub), name: String(claims.name), role: claims.role === 'admin' ? 'admin' : 'buyer' };
  } catch {
    return undefined;
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next();
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'admin') return next(forbidden('ADMIN_ONLY', 'Admins only'));
  next();
};

/** The logged-in user; only call after requireAuth. */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
