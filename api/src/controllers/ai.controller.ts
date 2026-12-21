import type { Request, Response } from 'express';
import { idParam } from '../middleware/common.js';
import { smartSearchSchema } from '../schemas/index.js';
import { aiStatus } from '../services/ai/index.js';
import { embeddingIndex, similarProducts } from '../services/ai/embeddings.service.js';
import { priceGuidance } from '../services/ai/guidance.service.js';
import { searchSpec, smartSearch } from '../services/ai/search.service.js';

export async function status(_req: Request, res: Response) {
  res.json(await aiStatus());
}

export async function search(req: Request, res: Response) {
  const { query } = smartSearchSchema.parse(req.body);
  res.json(await smartSearch(query, req.user));
}

export async function similar(req: Request, res: Response) {
  res.json(await similarProducts(idParam(req.params.id), req.user));
}

export async function guidance(req: Request, res: Response) {
  res.json(await priceGuidance(idParam(req.params.id), req.user));
}

export async function spec(_req: Request, res: Response) {
  res.json(await searchSpec());
}

export async function index(_req: Request, res: Response) {
  res.set('Cache-Control', 'no-cache');
  res.json(await embeddingIndex());
}
