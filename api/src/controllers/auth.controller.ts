import type { Request, Response } from 'express';
import { clearSession, currentUser, setSession } from '../middleware/auth.js';
import { loginSchema, signupSchema } from '../schemas/index.js';
import * as auth from '../services/auth.service.js';

export async function signup(req: Request, res: Response) {
  const body = signupSchema.parse(req.body);
  const user = await auth.signup(body.name, body.email, body.password);
  setSession(res, user);
  res.status(201).json({ user });
}

export async function login(req: Request, res: Response) {
  const body = loginSchema.parse(req.body);
  const user = await auth.login(body.email, body.password);
  setSession(res, user);
  res.json({ user });
}

export function logout(_req: Request, res: Response) {
  clearSession(res);
  res.json({ ok: true });
}

export async function me(req: Request, res: Response) {
  res.json({ user: await auth.findUser(currentUser(req).id) });
}
