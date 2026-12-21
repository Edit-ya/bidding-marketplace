import type { Request, Response } from 'express';
import { currentUser } from '../middleware/auth.js';
import { idParam } from '../middleware/common.js';
import { cartAddSchema, cartSetSchema, paySchema } from '../schemas/index.js';
import * as cart from '../services/cart.service.js';
import * as orders from '../services/orders.service.js';

export async function get(req: Request, res: Response) {
  res.json(await cart.getCart(currentUser(req).id));
}

export async function add(req: Request, res: Response) {
  const { productId, qty } = cartAddSchema.parse(req.body);
  res.json(await cart.addToCart(currentUser(req).id, productId, qty));
}

export async function set(req: Request, res: Response) {
  const { qty } = cartSetSchema.parse(req.body);
  res.json(await cart.setQty(currentUser(req).id, idParam(req.params.productId, 'productId'), qty));
}

export async function remove(req: Request, res: Response) {
  res.json(await cart.setQty(currentUser(req).id, idParam(req.params.productId, 'productId'), 0));
}

export async function checkout(req: Request, res: Response) {
  const result = await cart.checkout(currentUser(req).id, req.get('Idempotency-Key'));
  res.status(result.replayed ? 200 : 201).json({ order: result.order });
}

export async function listOrders(req: Request, res: Response) {
  res.json(await orders.listOrders(currentUser(req).id));
}

export async function pay(req: Request, res: Response) {
  const card = paySchema.parse(req.body);
  res.json(await orders.payOrder(idParam(req.params.id), currentUser(req).id, card));
}
