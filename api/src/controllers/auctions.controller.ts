import type { Request, Response } from 'express';
import { currentUser } from '../middleware/auth.js';
import { idParam } from '../middleware/common.js';
import { bidSchema, maxBidSchema } from '../schemas/index.js';
import * as bidding from '../services/bidding.service.js';

export async function listBids(req: Request, res: Response) {
  res.json(await bidding.listBids(idParam(req.params.id), req.user));
}

export async function placeBid(req: Request, res: Response) {
  const { amount } = bidSchema.parse(req.body);
  res.status(201).json(await bidding.placeBid(idParam(req.params.id), currentUser(req), amount));
}

export async function getMaxBid(req: Request, res: Response) {
  res.json(await bidding.getMaxBid(idParam(req.params.id), currentUser(req)));
}

export async function setMaxBid(req: Request, res: Response) {
  const { maxAmount } = maxBidSchema.parse(req.body);
  res.json(await bidding.setMaxBid(idParam(req.params.id), currentUser(req), maxAmount));
}

export async function cancelMaxBid(req: Request, res: Response) {
  res.json(await bidding.cancelMaxBid(idParam(req.params.id), currentUser(req)));
}

export async function buyNow(req: Request, res: Response) {
  res.status(201).json(await bidding.buyNow(idParam(req.params.id), currentUser(req)));
}

export async function myBids(req: Request, res: Response) {
  res.json(await bidding.myBids(currentUser(req)));
}

export async function myWins(req: Request, res: Response) {
  res.json(await bidding.myWins(currentUser(req)));
}
