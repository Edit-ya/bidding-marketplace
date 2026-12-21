import type { Request, Response } from 'express';
import { currentUser } from '../middleware/auth.js';
import { idParam } from '../middleware/common.js';
import { productInputSchema } from '../schemas/index.js';
import * as admin from '../services/admin.service.js';
import { embedProductsInBackground } from '../services/ai/embeddings.service.js';

export async function stats(_req: Request, res: Response) {
  res.json(await admin.stats());
}

export async function products(req: Request, res: Response) {
  res.json(await admin.listAll(currentUser(req)));
}

export async function images(_req: Request, res: Response) {
  res.json(await admin.listImages());
}

export async function create(req: Request, res: Response) {
  const product = await admin.createProduct(currentUser(req), productInputSchema.parse(req.body));
  embedProductsInBackground();
  res.status(201).json(product);
}

export async function update(req: Request, res: Response) {
  const product = await admin.updateProduct(currentUser(req), idParam(req.params.id), productInputSchema.parse(req.body));
  embedProductsInBackground();
  res.json(product);
}
