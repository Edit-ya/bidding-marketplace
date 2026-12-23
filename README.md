# Bidly: catalogue and live auctions, with AI search that runs locally

A marketplace where sellers list items at a fixed price or as timed auctions, and buyers browse, bid in real time, check out a cart, and pay for what they win.
Smart search, similar items and price guidance run on a **local** model by default (llama.cpp + a 1.5B model on a laptop CPU, no GPU and no API key needed). The same features can switch to a hosted model (Gemini) through `.env` alone.

**Stack:** TypeScript end to end: React 19 + Vite + Tailwind/shadcn-style UI · Node + Express 5 · Postgres 16 + pgvector · llama.cpp `llama-server` · Transformers.js (ONNX) · Server-Sent Events · Vitest + Supertest against a real database.

---

## Quick start (Docker)

```bash
git clone https://github.com/Edit-ya/bidding-marketplace.git
cd bidding-marketplace
docker compose up --build
```

Open **http://localhost:3000**. The first start downloads the chat model (about 1.1 GB) into a Docker volume. **The app is usable straight away.** Until the model is ready, smart search says it is unavailable and shows keyword results instead.

**Later starts need no internet.** The build and the first start download the images, the chat model and the 23 MB embedding model. After that, `docker compose up` (without `--build`) runs everything from the volumes:
- **How I tested it:** I restarted the stack with its network set to `internal: true`, so no container had a route out.
- **What the logs showed:** llama-server logged that it couldn't reach Hugging Face, then loaded the cached model in 7 s.
- **What worked:** inside the app container, smart search, "Is this a fair price?" and similar items all answered from the local models, not from their fallbacks.
- **Browser side:** the web app loads nothing from the internet. The exception is the optional on-device chat model, which comes from Hugging Face on first use.

| Demo account | Password | Role |
|---|---|---|
| `admin@demo.test` | `password123` | seller / admin |
| `buyer1@demo.test` | `password123` | buyer |
| `buyer2@demo.test` | `password123` | buyer |
| `buyer3@demo.test` | `password123` | buyer (placed some of the seed's bids, so the history has a third name) |

The seed contains 36 products in 6 categories, and **5 auctions ending 4 to 9 minutes after the first start**. They include one whose reserve won't be met, one with Buy-Now, and one with bidding already under way.

**Before trying live bidding, get fresh short auctions, then reload any open tabs:**

```bash
docker compose exec app npm run reseed -w api
```

To bid against yourself, use two separate browser sessions (two profiles, or a normal and a private window): the login is a cookie, so two windows of one profile are the same user.

`APP_PORT=8080 docker compose up` changes the port. To use Gemini instead of the local model: `AI_PROVIDER=gemini GEMINI_API_KEY=… docker compose up`.
These settings can also go in a `.env` file next to `docker-compose.yml`; none is required.

In Docker a smart search may take up to 15 s (`AI_TIMEOUT_MS`; price guidance gets twice that) before it falls back, because the model shares the container VM's CPU. The app warms the model up as soon as it has loaded, so the first search isn't the slow one. On a slow machine, `AI_TIMEOUT_MS=20000 docker compose up` gives it longer.
`docker compose down -v` deletes the database and the downloaded models. Podman works the same way: `podman compose up --build`, which needs the `docker-compose` binary.

## Running without Docker

Needs Node 22.12+ and Postgres 16 with the `vector` extension, for example `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=marketplace pgvector/pgvector:pg16`. That matches the URLs in `.env.example`. If port 5432 is taken, map another and change the URLs.

```bash
npm install
cp .env.example .env          # then set DATABASE_URL (and TEST_DATABASE_URL for tests)
npm run db:reset              # schema + demo data + embeddings
npm run dev                   # API on :4000, web on http://localhost:5173
```

**Local chat model:**
1. Download a llama.cpp build from its [releases page](https://github.com/ggml-org/llama.cpp/releases) (Windows: `llama-…-bin-win-cpu-x64.zip`, 28 MB, no installer).
2. Run:

   ```bash
   llama-server -hf Qwen/Qwen2.5-1.5B-Instruct-GGUF:Q4_K_M --port 8080 -c 4096 --alias qwen2.5-1.5b-instruct
   ```

Anything that speaks the OpenAI API also works (Ollama, LM Studio, vLLM): change only `LLM_BASE_URL` and `LLM_MODEL`.

**Tests:** `npm test`. They run against `TEST_DATABASE_URL`, create that database if it doesn't exist, and wipe it. No model is needed: AI tests use fakes, including ones that hang or return bad JSON.

---

## Architecture

```
 browser (React)  ── REST ──►  Express API  ── SQL ──►  Postgres + pgvector
       ▲                        │  ▲                      │
       └──── SSE (live) ◄───────┘  └── LISTEN/NOTIFY ◄────┘  (events outbox, NOTIFY on commit)
                                │
                                ├──► chat model: llama-server (local, OpenAI API) | Gemini
                                └──► embeddings: all-MiniLM-L6-v2 in-process (ONNX) | Gemini
       browser ──► on-device search: same embedding model in the tab (WASM) + optional Qwen2.5 0.5B (WebGPU)
```

- **One API process** serves the REST API, the SSE stream and the static web app, and runs the **auction closer** (every second, and at startup).
- **Code layout:** `routes → controllers → services → SQL`.
  - Controllers only parse input (zod) and shape output.
  - Services own the business rules and the SQL.
  - There is no ORM, so locks and constraints stay visible.
- **The database enforces the rules that must never break,** so a bug in application code can't violate them:
  - `CHECK (stock >= 0)`;
  - `UNIQUE (auction_id, amount)` on bids;
  - at most one winning order per auction (a partial unique index);
  - one order per checkout idempotency key.

```
api/
  migrations/                 001_init.sql: schema + constraints · 002_max_bids.sql: proxy bidding
  src/routes/index.ts         every endpoint in one file
  src/controllers/            HTTP in/out
  src/services/               bidding (+ max-bids.ts, the proxy ladder), cart/checkout, orders, products, events (SSE), admin, auth
  src/services/ai/            provider interface, llama-server + Gemini providers, search, similar, guidance
  src/seed/                   demo data (relative auction times)
  scripts/generate-images.mjs draws the demo product SVGs into public/images (npm run images -w api; the output is committed)
  test/                       Vitest + Supertest, real Postgres
web/src/                      React app (pages, features, ui components)
docs/API.md                   API contract · docs/benchmark.md: local vs hosted measurements
```

## Data model

```
categories ─< products >─ users (seller)
                 │ 1:1
              auctions ─< bids >─ users          (is_auto: placed from a maximum)
                 └──────< max_bids >─ users      (one maximum per buyer per auction)
users ─< cart_items >─ products
users ─< orders ─< order_items >─ products       (source: cart | buy_now | auction_win)
events                                           (outbox; a trigger NOTIFYs on insert)
```

Money is whole rupees in `int` columns, never floats. Each table and what the database itself guarantees:

| Table | Holds | Enforced by Postgres |
|---|---|---|
| `users` | buyers and the admin, bcrypt hash, role | email unique and lower-case; role `buyer` or `admin` |
| `categories` | 6 categories; their slugs are the enum the AI may answer with | unique slug and name |
| `products` | every listing: `listing_type` (`fixed` or `auction`), price, stock, `specs` (jsonb), images, tags, `embedding` + `embedding_model`, a generated full-text `search` column | `stock >= 0`; a fixed listing has a price |
| `auctions` | one row per auction product: starting price, reserve, increment, Buy-Now price, start and end; current amount, leader, bid count; status (`open`, `sold`, `unsold`, `bought_now`) and winner | end after start; reserve ≥ starting price; Buy-Now above the start and not below the reserve; amount and leader are set together |
| `bids` | every accepted bid; `is_auto` marks the ones placed from a maximum | `UNIQUE (auction_id, amount)` |
| `max_bids` | proxy bidding: a buyer's maximum for an auction; `updated_at` breaks ties | one per buyer per auction (primary key) |
| `cart_items` | quantity per buyer and product | `qty > 0`; one row per buyer and product |
| `orders`, `order_items` | `pending_payment` → `paid`, total, idempotency key; each item keeps its unit price and where it came from | `UNIQUE (user_id, idempotency_key)`; at most one `buy_now`/`auction_win` item per product (partial unique index) |
| `events` | the outbox: `bid`, `closed` and `product` (admin edit, stock change) events with their payload | a trigger calls `pg_notify` on insert |

## Bidding: why it can't go wrong under load

`POST /api/products/:id/bids` runs as **one transaction**:

1. **Lock the auction row:** `SELECT … FOR UPDATE`. Every bid, Buy-Now and close for that auction now takes turns.
2. **Read it with the database clock** (`clock_timestamp()`). Reject if the status isn't `open` **or the end time has passed, even if the closer hasn't run yet**. Also reject if it hasn't started, if the bidder is the seller, or if the bidder already leads and the reserve is met: outbidding yourself would only raise your own price, so the page offers a maximum instead. While the reserve isn't met, the leader may bid again to reach it.
3. **Minimum:** the starting price for the first bid, otherwise the current bid plus the increment. A lower bid gets `400 "Bid must be at least ₹12,500"` and the minimum.
4. Insert the bid, plus any [automatic answers](#proxy-bidding-a-maximum-that-bids-for-you) from other buyers' maximums, and update the current amount, leader and bid count.
5. **Anti-sniping:** a bid with less than 2 minutes left moves `end_at` 2 minutes later (once per request, however many automatic bids it set off).
6. Write a `bid` event per bid to the **events outbox** in the same transaction, then commit.

**Two identical bids at the same moment:** the second waits for the lock. When it gets it, the first bid has already raised the minimum, so it is rejected. `UNIQUE (auction_id, amount)` is a second, independent guarantee. The test suite fires 10 identical bids in parallel and expects exactly one to be accepted.

**Closing:** every second, the closer finds open auctions whose end time has passed. It closes each in its own transaction:
- It uses `FOR UPDATE SKIP LOCKED`: if a bid holds the row right now, it skips it and tries again next tick.
- It **re-checks the end time under the lock**, because that bid may have extended it.
- Reserve met → `sold`, with a `pending_payment` order for the winner. Otherwise → `unsold`.

Bids and the closer take the same lock, so a last-second bid either lands and extends the auction, or arrives after the close and is rejected. Several API instances could run the closer safely, because SKIP LOCKED plus the one-win-per-auction index rule out double closes.

**Buy-Now:** available while the auction is open and the current bid is below the Buy-Now price. It takes the same lock, re-checks, closes the auction as `bought_now` and creates the order.
- **It skips the cart on purpose.** Putting an auction item in a cart would reserve nothing: other people could keep bidding, or someone else could Buy-Now first. So Buy-Now ends the auction at once and creates a `pending_payment` order, and the buyer goes straight to the payment screen. Auction wins work the same way (**Account → My wins → Pay now**). The cart holds only fixed-price items.

### Proxy bidding: a maximum that bids for you

A buyer can set a maximum instead of watching the auction (`PUT /api/products/:id/max-bid`). Whenever someone outbids them, the server bids the minimum for them, up to that maximum. Other buyers see the bids (tagged "auto"), never the maximum.

- **Same rules, same transaction.** The automatic answers are computed under the auction's row lock, inside the transaction of the bid that set them off. Each is the current bid plus the increment, like a typed bid, and goes through the same `UNIQUE (auction_id, amount)` constraint. There is no background job, so a bid and the answers to it are committed (and broadcast) together, or not at all.
- **Two maximums against each other** would climb one increment at a time, maybe thousands of steps. `max-bids.ts` works out where that climb ends in closed form and writes only its last two steps: the runner-up's highest bid, then the leader's answer. The result is exactly what step-by-step bidding would give. Usually the higher maximum leads, one increment above the runner-up's last bid. Every bid must be a full increment higher, so two maximums less than one increment apart are decided by who reaches the last step either can afford (eBay instead lets the final bid fall between increments).
- **Checked against a simulation:** a unit test compares the closed form with a step-by-step simulation on 20,000 random auctions. API tests cover proxy vs typed bids, two maximums, the validation rules, cancelling, anti-sniping firing once, and maximums and typed bids racing in parallel.
- **Setting a maximum** may bid at once, if you aren't leading. A maximum must reach the next minimum, or exceed your own bid if you are leading. Cancelling stops future answers and leaves bids already placed.

**Privacy:** bidder names are masked on the server ("Rohan Mehta" → "R\*\*\*a"). Live events are personalised per connection (`isYou`, `previousLeaderWasYou`, `winnerIsYou`), so user ids and full names never reach other browsers.

**Clock:** every response carries `X-Server-Now`. The browser computes its offset from that, so countdowns are right even when the laptop's clock is wrong. The server is always the judge of whether a bid was on time.

## Live updates: Server-Sent Events with an outbox

- **Why SSE:** updates flow only from server to browser, and bids are ordinary POSTs. SSE runs over plain HTTP, reconnects by itself, and needs no library on either side. WebSockets would add a two-way protocol nothing here needs; polling would waste requests and only just meet the 2-second target.
- **Events are rows** in an `events` table, written in the same transaction as the change.
  - A trigger calls `pg_notify`, which Postgres delivers **only when the transaction commits**, so a rolled-back bid is never broadcast.
  - Each SSE message carries the row id. A reconnecting browser sends `Last-Event-ID` and receives what it missed.
  - The same channel lets several API instances share updates.

## Cart and checkout: no overselling

- Checkout locks the cart rows, then takes stock with `UPDATE products SET stock = stock - $qty WHERE id = $id AND stock >= $qty`.
  - If no row comes back, the whole checkout rolls back with "Only N left".
  - Two buyers racing for the last unit can't both win, and `CHECK (stock >= 0)` is the backstop. A test runs five parallel buyers for one unit and expects one order.
- The browser sends an `Idempotency-Key` per checkout. A double click or a retried request returns the first order instead of creating a second.
- **Payment is simulated:** any 16-digit card number, about a 1-second delay, then the order is `paid`. Won auctions appear under **Account → My wins** with **Pay now**.

## AI features

| Feature | What it does | When the model is unavailable |
|---|---|---|
| **Natural-language search** ✨ | "red leather sofa under 50k" → the LLM returns filters as JSON `{keywords, category, listingType, minPrice, maxPrice}` → results are ranked by meaning (pgvector cosine) inside those filters. The filters show as removable chips | Keyword search (any word), with a notice. Never invented results |
| **Similar items** | Nearest neighbours by embedding on the product page | Other items in the same category |
| **"Is this a fair price?"** | The verdict (low / fair / high) is worked out in code: the item's price against the median of its 3 closest real listings (same category first, then by embedding; fixed prices, final auction prices, live bids). The model only writes the one-sentence explanation, from comparisons already worked out for it. A 1.5B model got the arithmetic wrong ("₹7,200 is lower than ₹2,499"). The UI shows and links the 3 listings so the buyer can check. The sentence can still mix up which listing costs what | "Price guidance is unavailable right now" |
| **On-device search** 📱 *(extra, beyond the brief)* | Pick **On-device** in the search box. The tab loads the *same* 23 MB embedding model from this app (not a CDN), embeds the query with WebAssembly and ranks the product vectors locally. **Load Qwen2.5 0.5B** adds the filter step in the browser too: WebLLM on WebGPU, in a worker, with the server's own prompt and JSON schema (`GET /api/search/spec`). The weights (about 270 MB) come from Hugging Face on first use and stay in the browser cache. The panel shows the time of each step and "AI server calls: 0" | No WebGPU: meaning search only, without filters. The AI services aren't involved, so this mode keeps working with them stopped |

**On-device, measured** (laptop Intel Iris Xe iGPU, Edge; a one-off measurement with a headless-Edge script that isn't in this repo):
- Meaning search: the query is embedded in 6–140 ms and ranked in under 2 ms. The 23 MB model loads in a few seconds on first use.
- Qwen2.5 0.5B filter step:
  - First visit: about 80 s, mostly the download.
  - Later visits: about 14 s to load from the browser cache and compile the JSON grammar.
  - Then 4–5 s per query in the first measurement (about 1.6 s prefill plus about 30 output tokens at about 8.5 tokens/s), and slower in the latest run (below).
- **The benchmark's 20 queries, same grading**, run in headless Edge on the same GPU with the current prompt:
  - Valid JSON 20/20. Category right on 17/20; the server's 1.5B got 15–16/20.
  - Expected item in the top 3 on **20/20**. The model call took 10.8 s p50 in that run (4.0 s in an earlier run with the previous prompt).
  - The raw answers are weak: all four filters right on only 2/20. The 0.5B model copies numbers from the prompt (5000, 50000, 150000) into most answers.
  - The app's price check drops any price that isn't written in the query, and that is what makes such a small model usable.
- On this laptop the server's 1.5B model on CPU is faster: 2.7–4.5 s p50 for the whole search. The on-device mode shows the whole pipeline can run on the device and that both sides use the same prompt, schema and embedding file. On a phone, it is the meaning search that is cheap enough to always use.

**Models (all open, Apache-2.0):**
- **Chat:** Qwen2.5-1.5B-Instruct (Q4_K_M, 1.1 GB), served by llama.cpp's `llama-server`. I chose it over Ollama because it is the same engine without a 1.4 GB installer, and because it compiles a JSON schema into a grammar.
- **Embeddings:** all-MiniLM-L6-v2 (quantized ONNX, 23 MB), run inside the API with Transformers.js. One file serves the server index and the browser, so their vectors match.

**Swapping providers:** features depend on two small interfaces, `ChatProvider.completeJson()` and `EmbeddingProvider.embed()`, never on a vendor SDK.
- `AI_PROVIDER=local|gemini` and `EMBEDDINGS_PROVIDER=local|gemini` pick the implementation.
- Each product row records which embedding model produced its vector. Search only compares vectors from the active model, and products are re-embedded in the background after a switch.

**Reliable JSON from a small model:**
1. **Constrained decoding.** The request carries a JSON schema. llama-server turns it into a grammar, so tokens that would break the schema are never sampled; Gemini's structured output does the same. Allowed values, such as category slugs, are enums built from the database.
2. **Temperature 0,** and a short prompt with four worked examples.
3. **zod validation** of the result. If it fails, one retry that includes the validation error, then the fallback.
4. **Check the model against the data and the query.** Each filter must be backed by something real, otherwise it is dropped:
   - **Category:** kept only if the single closest product by embedding is in that category. Example: the model has filed "running shoes" under sports and under furniture, but the shop lists them under fashion; without this check, the filter would hide the right item.
   - **Price:** kept only if that amount is written in the query. "smartwatch under 20k" once came back with `minPrice: 50000`. When the query has exactly one amount and the model gave only one price field, a made-up number is replaced by the query's amount instead of dropped.
   - **One amount is one bound,** on the side the query's words say ("under"/"below" = max, "over"/"above" = min). The 1.5B model answers "red leather sofa under 50k" with min and max both 50000.
   - **Listing type:** decided by code from the query's words, not by the model. "auction"/"bid" means auction, "buy now"/"fixed price" means fixed, and nothing means any. That is the rule the prompt gives the model, but the 1.5B model answered "fixed" for "old coins to bid on" and "auction" for "retro toys for collectors".
   - Both the server and the on-device search apply these checks.
5. **Timeouts:** every call gives up after `AI_TIMEOUT_MS` (8 s natively, 15 s in Docker; price guidance gets twice that because it writes a sentence), and the feature falls back. The rest of the app never waits on a model. The app sends one warm-up request once the model answers, so its prompt is already cached when the first shopper searches.

**Local vs hosted** (20 fixed queries on a laptop i5-1235U CPU, no GPU; method and every miss in [docs/benchmark.md](docs/benchmark.md)):

| | Valid JSON | All 4 filters right (raw answer) | Expected item in top 3 | Search p50 / p90 |
|---|---|---|---|---|
| **Local** Qwen2.5 1.5B (llama.cpp) | 18/20; 2 fell back (past the 8 s deadline) | 10/20 | 20/20 | 4.5 s / 8.0 s |
| **Hosted** Gemini 3.5 Flash-Lite | 14/20; 6 fell back (past the 8 s deadline) | 15/20 (every one of its 14 answers was right) | 20/20 | 6.4 s / 8.0 s |

The run was on AC power on a working laptop (other programs open; an IDE language server had been using a full core that day), and Gemini was slow that hour. An earlier run on a quiet machine had the local model at 2.7 s / 4.5 s with no fallbacks (with the previous prompt, whose examples included two benchmark queries). `gemini-2.5-flash` is now answered by `gemini-3.5-flash-lite` (the API's `modelVersion` says so), so the app names that model directly.

- The hosted model is more accurate on the raw answer. Most of the local model's misses are the category, often "furniture".
- What the shopper sees is just as good locally (20/20), because the app checks the answer against the data and the query. It drops a category the nearest products disagree with, and a price that isn't in the query. For example, "smartwatch under 20k" came back with `minPrice: 50000`, and the app dropped it.
- To be fair to the hosted model: two of the checks were written after a query in this set failed. The listing-type check came after "old coins to bid on" came back "fixed" (top 3 was 19/20 before it), and the one-amount rule came after "red leather sofa under 50k".
- The local model also needs no key, costs nothing per query, and keeps queries on the machine.
- Both runs show why every AI call has a deadline and a fallback: 6 of Gemini's 20 calls and 2 of the local model's ran past 8 s, and those searches still returned keyword results.

## Trade-offs and what I'd do with another week

- **Framework:** FastAPI would have been just as good. I chose TypeScript so the whole stack is one language. The correctness guarantees come from Postgres, not from the framework.
- **One API process** runs the closer and the SSE hub. For several instances: SSE already fans out through LISTEN/NOTIFY, and the closer is safe to run in each one (SKIP LOCKED). I'd still move the closer to a single leader (an advisory lock) to save work. I'd also put the outbox behind a durable queue if consumers other than browsers appeared.
- **Auth** is a JWT in an httpOnly cookie, with no refresh tokens or CSRF tokens. SameSite=Lax covers the demo; production would add CSRF tokens on state-changing routes and rate limiting on login and bids. Without `JWT_SECRET`, development uses a fixed, labelled secret, and production (`NODE_ENV=production`, as in Docker) makes a random one at start, so logins end when the server restarts.
- **Search** ranks all products exactly; that is fine for thousands. Beyond that: an HNSW index per embedding model, and hybrid ranking (full-text + vector, reciprocal rank fusion).
- **Payments** are simulated. A real gateway would confirm by webhook, and unpaid wins would expire and go to the next bidder.
- **Unpaid cart orders hold their stock.** Checkout takes the stock at once, so it can't be oversold, but a `pending_payment` order never expires. A real shop would release it after a few minutes.

**With another week:**
- Expire unpaid orders and wins (release stock, offer the item to the next bidder).
- A newer local model when the hardware allows. I measured Qwen3.5-2B (Apache-2.0, 1.28 GB) on the same 20 queries: every filter right on all 17 it answered (the 1.5B: 10/20), but 11.1 s p50 / 20.6 s p90 on this CPU. Its prompt cache held; writing the answer is the slow part (about 3.5–7 tokens/s here), so it needs a faster machine or a longer deadline. Gemma 4 E2B (2.8 GB) didn't fit in this laptop's free memory. Tuning the 1.5B didn't help: the thread count made no difference to generation speed, and n-gram speculative decoding was slower.
- A decision model for the category (llama.cpp `/v1/systemone`), only if a better one appears. I tried Julia-1 (168 MB) on the benchmark queries: 113 ms, but the right category on only 12/19, against the chat model's 15–16/20, and confidently wrong ("headphones" → fashion at 0.92).
- Seller accounts separate from admin, image uploads, and email notifications from the outbox.
- CSRF tokens and rate limits on login and bids.
- A service worker so on-device search also works with the network off.
- A hosted demo.
