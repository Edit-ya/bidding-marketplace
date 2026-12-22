# API contract

All routes are under `/api`. JSON in, JSON out. Money is **whole rupees as integers** (₹12,500 → `12500`).
Times are ISO-8601 strings in UTC.

- **Auth:** an httpOnly cookie `sid` holding a JWT. Browsers send it automatically (`credentials: 'include'`).
- **Errors:** `{ "error": "human message", "code": "MACHINE_CODE", ...extra }` with a 4xx/5xx status.
- **Server clock:** every API response carries the header `X-Server-Now: <epoch ms>`. The web app computes
  `offset = serverNow - Date.now()` and uses `Date.now() + offset` for countdowns, so a wrong laptop clock
  never shows a wrong timer.
- **Images:** product images are SVG files served at `/images/<name>.svg`.

## Types

```ts
type Role = 'buyer' | 'admin';
interface User { id: number; name: string; email: string; role: Role }

interface Category { id: number; name: string; slug: string; productCount: number }

type ListingType = 'fixed' | 'auction';
type AuctionStatus = 'scheduled' | 'open' | 'sold' | 'unsold' | 'bought_now';

interface AuctionInfo {
  status: AuctionStatus;        // 'open' = accepting bids now (start_at <= now < end_at)
  startingPrice: number;
  reservePrice?: number | null; // only sent to admins
  hasReserve: boolean;
  reserveMet: boolean;
  minIncrement: number;
  buyNowPrice: number | null;
  buyNowAvailable: boolean;     // open, and current bid below the Buy-Now price
  currentAmount: number | null; // null = no bids yet
  nextMinimum: number;          // the smallest bid the server will accept right now
  bidCount: number;
  leaderIsYou: boolean;
  winnerIsYou: boolean;         // only meaningful once status is 'sold'
  startAt: string;
  endAt: string;                // moves when anti-sniping extends the auction
}

interface ProductSummary {
  id: number;
  title: string;
  category: { id: number; name: string; slug: string };
  listingType: ListingType;
  price: number | null;         // fixed-price listings only
  stock: number;
  image: string;                // first image URL
  tags: string[];
  auction: AuctionInfo | null;  // auction listings only
  createdAt: string;
}

interface ProductDetail extends ProductSummary {
  description: string;
  images: string[];
  specs: Record<string, string>;
  seller: { name: string; isYou: boolean }; // isYou: you listed it, so you can't bid on or buy it
}

interface Bid { id: number; amount: number; bidder: string /* masked, e.g. "R***h" */; isYou: boolean; auto: boolean /* placed by the system from a maximum */; createdAt: string }

interface CartItem { productId: number; title: string; image: string; unitPrice: number; qty: number; stock: number }
interface Cart { items: CartItem[]; subtotal: number }

type OrderStatus = 'pending_payment' | 'paid';
interface OrderItem { productId: number; title: string; image: string; qty: number; unitPrice: number; source: 'cart' | 'buy_now' | 'auction_win' }
interface Order { id: number; status: OrderStatus; total: number; createdAt: string; paidAt: string | null; items: OrderItem[] }

interface SmartFilters { keywords?: string; category?: string /* slug */; minPrice?: number; maxPrice?: number; listingType?: ListingType }
```

## Auth

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/auth/signup` | `{ name, email, password }` | `{ user }` and sets the cookie. 409 `EMAIL_TAKEN` |
| POST | `/auth/login` | `{ email, password }` | `{ user }` and sets the cookie. 401 `BAD_CREDENTIALS` |
| POST | `/auth/logout` | – | `{ ok: true }` |
| GET | `/auth/me` | – | `{ user }`, or 401 when not logged in |

## Catalogue

| Method | Path | Returns |
|---|---|---|
| GET | `/categories` | `Category[]` |
| GET | `/products?q=&category=<slug>&type=all\|fixed\|auction&minPrice=&maxPrice=&sort=relevance\|newest\|price_asc\|price_desc\|ending_soon&page=1&pageSize=24&ids=1,2,3` | `{ items: ProductSummary[], total, page, pageSize }`. `relevance` (the default when `q` is set) ranks by full-text match. `minPrice`/`maxPrice` filter on the effective price. Price sorts use the effective price (fixed price, or current bid / starting price). `ending_soon` lists open auctions first, soonest end first. `ids` returns exactly those products in that order (used by on-device search). |
| GET | `/products/ending-soon` | `ProductSummary[]`, open auctions ending soonest, at most 10 |
| GET | `/products/:id` | `ProductDetail` |

## Auctions

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/products/:id/bids` | – | `Bid[]`, newest first |
| POST | `/products/:id/bids` | `{ amount }` | 201 `{ bid: Bid, auction: AuctionInfo }`. Errors: 400 `BID_TOO_LOW` with `nextMinimum`; 400 `BAD_AMOUNT` (not a positive whole number, or too large); 400 `VALIDATION` (malformed body); 409 `AUCTION_CLOSED` or `AUCTION_NOT_STARTED`; 409 `DUPLICATE_BID` (someone bid that exact amount at the same moment); 409 `ALREADY_LEADING` (you are the highest bidder and the reserve is met: set a maximum instead); 403 `OWN_ITEM`; 404 when the product isn't an auction; 401 when logged out |
| GET | `/products/:id/max-bid` | – | `{ maxBid: number \| null }`: your maximum for proxy bidding |
| PUT | `/products/:id/max-bid` | `{ maxAmount }` | `{ maxBid, auction: AuctionInfo, placed: Bid[] }`, where `placed` is the bids the system made at once. The system bids the minimum for you whenever you are outbid, up to `maxAmount`. Errors as for a bid; also 400 `BID_TOO_LOW` if you lead and `maxAmount` isn't above your bid |
| DELETE | `/products/:id/max-bid` | – | `{ maxBid: null }`. Bids already placed stay |
| POST | `/products/:id/buy-now` | – | 201 `{ order: Order }`. 409 `BUY_NOW_UNAVAILABLE` |

## Live events (Server-Sent Events)

`GET /api/events`, with `EventSource('/api/events', { withCredentials: true })`.
Each event has an `id:`; after a dropped connection the browser sends `Last-Event-ID` and the server replays what was missed.

| event | data |
|---|---|
| `hello` | `{ serverNow }` |
| `bid` | `{ productId, amount, bidCount, bidder /* masked */, isYou, previousLeaderWasYou, auto /* from a maximum */, endAt, extended /* anti-snipe fired */, nextMinimum, reserveMet, buyNowAvailable }`. A bid and the automatic answers it triggers arrive as consecutive events |
| `closed` | `{ productId, status /* sold \| unsold \| bought_now */, amount, winnerIsYou }` |
| `product` | `{ productId }`: something else changed (admin edit, stock); refetch that product |

A comment line `: ping` is sent every 15 s to keep proxies from closing the stream.

## Cart, checkout, orders

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/cart` | – | `Cart` |
| POST | `/cart` | `{ productId, qty }` | `Cart` (adds qty). 409 `OUT_OF_STOCK` with `available` |
| PUT | `/cart/:productId` | `{ qty }` | `Cart` (sets qty; 0 removes) |
| DELETE | `/cart/:productId` | – | `Cart` |
| POST | `/checkout` | – , header `Idempotency-Key: <uuid>` | 201 `{ order: Order }`. The same key returns the same order (200 on a repeat). 409 `OUT_OF_STOCK` with `productId, available, error: 'Only 1 left of "…"'` |
| GET | `/orders` | – | `Order[]`, newest first |
| POST | `/orders/:id/pay` | `{ name, cardNumber, expiry, cvc }` | `Order` (mocked; takes about 1 s; any 16-digit number works) |
| GET | `/me/wins` | – | `{ product: ProductSummary, amount, closedAt, order: { id, status } }[]` |
| GET | `/me/bids` | – | `{ product: ProductSummary, myMaxBid, leading }[]` |

## Admin (role `admin`)

```ts
interface ProductInput {
  title: string; description: string; categoryId: number; listingType: ListingType;
  price?: number;               // required for fixed
  stock: number;                // fixed: >= 0; auction: always 1
  images: string[]; specs: Record<string, string>; tags: string[];
  auction?: { startingPrice: number; reservePrice?: number | null; minIncrement: number; buyNowPrice?: number | null; startAt: string; endAt: string };
}
```

| Method | Path | Returns |
|---|---|---|
| GET | `/admin/stats` | `{ liveAuctions, endingWithinHour, ordersToday, revenueToday }` |
| GET | `/admin/products` | `ProductSummary[]` (auction info includes `reservePrice`) |
| POST | `/admin/products` | `ProductDetail`. 400 `VALIDATION` with `details` (field → message) |
| PUT | `/admin/products/:id` | `ProductDetail`. 409 `HAS_BIDS` when changing an auction's type, prices or times after bids exist; 409 `AUCTION_CLOSED` when changing them after it ended; 400 `VALIDATION` as for create |
| GET | `/admin/images` | `string[]`: image URLs that can be picked for a listing |

Server-side checks include: end after start, end in the future (for new or changed auction terms), reserve ≥ starting price, Buy-Now > starting price, increment > 0.

## AI

| Method | Path | Returns |
|---|---|---|
| GET | `/ai/status` | `{ chat: { provider, model, ok }, embeddings: { provider, model, ok } }` |
| POST | `/search/smart` | body `{ query }` → `{ items: ProductSummary[], filters: SmartFilters, mode: 'ai' \| 'fallback', notice?: string }` |
| GET | `/products/:id/similar` | `{ items: ProductSummary[], mode: 'ai' \| 'fallback' }` |
| GET | `/products/:id/guidance` | `{ mode: 'ai', verdict: 'low' \| 'fair' \| 'high', reasoning, compared: ProductSummary[] }` or `{ mode: 'unavailable', notice }`. `verdict` is computed from the price against the median of `compared` (the 3 closest listings); `reasoning` is the model's one-sentence explanation. 404 for an unknown product |
| GET | `/embeddings/index` | `{ model, provider, dims, items: { id, category /* slug */, listingType, price /* effective */, vector: number[] }[] }`: every product's embedding plus the fields filters need, for on-device search in the browser |
| GET | `/search/spec` | `{ system, jsonSchema, minSimilarity, relativeFloor }`: the exact prompt and JSON schema the server's model uses, so an on-device model (WebGPU) can do the same job |

Static files for on-device AI: `/models/Xenova/all-MiniLM-L6-v2/...` (the embedding model the server uses) and `/ort/...` (ONNX Runtime WebAssembly/WebGPU files).

`mode: 'fallback'` means the model was unreachable or returned invalid output, and the results come from keyword search instead. The UI says so; it never shows invented results.
