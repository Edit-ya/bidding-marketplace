import { Router } from 'express';
import * as admin from '../controllers/admin.controller.js';
import * as ai from '../controllers/ai.controller.js';
import * as auctions from '../controllers/auctions.controller.js';
import * as auth from '../controllers/auth.controller.js';
import * as cart from '../controllers/cart.controller.js';
import * as catalogue from '../controllers/catalogue.controller.js';
import * as events from '../controllers/events.controller.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';

// Every route in one place. Controllers parse input and call services; services own the SQL.
export const routes = Router();

// auth
routes.post('/auth/signup', auth.signup);
routes.post('/auth/login', auth.login);
routes.post('/auth/logout', auth.logout);
routes.get('/auth/me', requireAuth, auth.me);

// catalogue
routes.get('/categories', catalogue.categories);
routes.get('/products', catalogue.list);
routes.get('/products/ending-soon', catalogue.endingSoon);
routes.get('/products/:id', catalogue.detail);

// auctions
routes.get('/products/:id/bids', auctions.listBids);
routes.post('/products/:id/bids', requireAuth, auctions.placeBid);
routes.get('/products/:id/max-bid', requireAuth, auctions.getMaxBid);
routes.put('/products/:id/max-bid', requireAuth, auctions.setMaxBid);
routes.delete('/products/:id/max-bid', requireAuth, auctions.cancelMaxBid);
routes.post('/products/:id/buy-now', requireAuth, auctions.buyNow);
routes.get('/me/bids', requireAuth, auctions.myBids);
routes.get('/me/wins', requireAuth, auctions.myWins);

// live updates
routes.get('/events', events.stream);

// cart, checkout, orders
routes.get('/cart', requireAuth, cart.get);
routes.post('/cart', requireAuth, cart.add);
routes.put('/cart/:productId', requireAuth, cart.set);
routes.delete('/cart/:productId', requireAuth, cart.remove);
routes.post('/checkout', requireAuth, cart.checkout);
routes.get('/orders', requireAuth, cart.listOrders);
routes.post('/orders/:id/pay', requireAuth, cart.pay);

// AI
routes.get('/ai/status', ai.status);
routes.post('/search/smart', ai.search);
routes.get('/products/:id/similar', ai.similar);
routes.get('/products/:id/guidance', ai.guidance);
routes.get('/embeddings/index', ai.index);
routes.get('/search/spec', ai.spec);

// admin
routes.get('/admin/stats', requireAdmin, admin.stats);
routes.get('/admin/products', requireAdmin, admin.products);
routes.get('/admin/images', requireAdmin, admin.images);
routes.post('/admin/products', requireAdmin, admin.create);
routes.put('/admin/products/:id', requireAdmin, admin.update);
