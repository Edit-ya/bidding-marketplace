import type { Request, Response } from 'express';
import { liveHub } from '../services/events.service.js';

/** Server-Sent Events stream of bids and auction closes. */
export async function stream(req: Request, res: Response) {
  await liveHub.attach(res, req.user?.id, req.get('Last-Event-ID'));
}
