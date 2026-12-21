-- Core schema. Business rules that must never break live here as constraints,
-- so a bug in the application code cannot violate them.

create extension if not exists vector;

create table users (
  id            serial primary key,
  name          text not null check (length(trim(name)) > 0),
  email         text not null unique check (email = lower(email)),
  password_hash text not null,
  role          text not null default 'buyer' check (role in ('buyer', 'admin')),
  created_at    timestamptz not null default now()
);

create table categories (
  id   serial primary key,
  slug text not null unique,
  name text not null unique
);

-- Full-text document for keyword search. Declared immutable so it can feed a generated column.
create function product_search_doc(title text, tags text[], description text)
returns tsvector language sql immutable as $$
  select setweight(to_tsvector('english', coalesce(title, '')), 'A')
      || setweight(to_tsvector('english', coalesce(array_to_string(tags, ' '), '')), 'B')
      || setweight(to_tsvector('english', coalesce(description, '')), 'C')
$$;

create table products (
  id              serial primary key,
  seller_id       int  not null references users(id),
  category_id     int  not null references categories(id),
  title           text not null check (length(trim(title)) > 0),
  description     text not null default '',
  specs           jsonb not null default '{}',
  images          text[] not null default '{}',
  tags            text[] not null default '{}',
  listing_type    text not null check (listing_type in ('fixed', 'auction')),
  price           int check (price > 0),
  stock           int not null default 0 check (stock >= 0),           -- overselling is impossible
  embedding       vector,                                             -- dimension depends on the embedding model
  embedding_model text,                                               -- which model produced it; search only compares like with like
  search          tsvector generated always as (product_search_doc(title, tags, description)) stored,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (listing_type <> 'fixed' or price is not null)
);
create index products_search_idx on products using gin (search);
create index products_category_idx on products (category_id);

create table auctions (
  product_id        int primary key references products(id) on delete cascade,
  starting_price    int not null check (starting_price > 0),
  reserve_price     int check (reserve_price >= starting_price),
  min_increment     int not null check (min_increment > 0),
  buy_now_price     int check (buy_now_price > starting_price),
  start_at          timestamptz not null,
  end_at            timestamptz not null,
  current_amount    int,
  current_bidder_id int references users(id),
  bid_count         int not null default 0,
  -- 'scheduled' is not stored: it is status 'open' with start_at in the future
  status            text not null default 'open' check (status in ('open', 'sold', 'unsold', 'bought_now')),
  winner_id         int references users(id),
  closed_at         timestamptz,
  check (end_at > start_at),
  check (buy_now_price is null or reserve_price is null or buy_now_price >= reserve_price),
  check ((current_amount is null) = (current_bidder_id is null))
);
create index auctions_open_by_end on auctions (end_at) where status = 'open';

create table bids (
  id         serial primary key,
  auction_id int not null references auctions(product_id) on delete cascade,
  bidder_id  int not null references users(id),
  amount     int not null check (amount > 0),
  created_at timestamptz not null default now(),
  -- last line of defence: two bids of the same amount on one auction can never both exist
  unique (auction_id, amount)
);
create index bids_by_auction on bids (auction_id, created_at desc);
create index bids_by_bidder on bids (bidder_id);

create table cart_items (
  user_id    int not null references users(id) on delete cascade,
  product_id int not null references products(id) on delete cascade,
  qty        int not null check (qty > 0),
  added_at   timestamptz not null default now(),
  primary key (user_id, product_id)
);

create table orders (
  id              serial primary key,
  user_id         int not null references users(id),
  status          text not null default 'pending_payment' check (status in ('pending_payment', 'paid')),
  total           int not null default 0 check (total >= 0),
  idempotency_key text,
  created_at      timestamptz not null default now(),
  paid_at         timestamptz,
  unique (user_id, idempotency_key)   -- a double-clicked checkout returns the same order
);

create table order_items (
  id         serial primary key,
  order_id   int not null references orders(id) on delete cascade,
  product_id int not null references products(id),
  qty        int not null check (qty > 0),
  unit_price int not null check (unit_price >= 0),
  source     text not null check (source in ('cart', 'buy_now', 'auction_win'))
);
-- an auction can produce at most one winning order, whatever happens
create unique index order_items_one_win_per_auction on order_items (product_id) where source in ('buy_now', 'auction_win');

-- Outbox of live events. Rows are written in the same transaction as the change they describe,
-- and the trigger's NOTIFY is only delivered if that transaction commits. The SSE stream sends
-- each row's id, so a reconnecting browser can ask for what it missed (Last-Event-ID).
create table events (
  id         bigserial primary key,
  type       text not null,
  product_id int,
  payload    jsonb not null,
  created_at timestamptz not null default now()
);

create function notify_event() returns trigger language plpgsql as $$
begin
  perform pg_notify('marketplace_events', new.id::text);
  return new;
end $$;

create trigger events_notify after insert on events for each row execute function notify_event();
