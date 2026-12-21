import type { Request, Response } from 'express';
import { idParam } from '../middleware/common.js';
import { productQuerySchema } from '../schemas/index.js';
import * as products from '../services/products.service.js';

export async function categories(_req: Request, res: Response) {
  res.json(await products.listCategories());
}

export async function list(req: Request, res: Response) {
  const query = productQuerySchema.parse(req.query);
  res.json(await products.listProducts(query, req.user));
}

export async function endingSoon(req: Request, res: Response) {
  res.json(await products.endingSoon(req.user));
}

export async function detail(req: Request, res: Response) {
  res.json(await products.getProduct(idParam(req.params.id), req.user));
}
