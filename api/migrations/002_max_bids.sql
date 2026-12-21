-- Proxy bidding: a buyer sets a maximum, and the system bids for them in increments.
-- One maximum per buyer per auction; it is only ever read and acted on under the auction's row lock.
create table max_bids (
  auction_id int not null references auctions(product_id) on delete cascade,
  user_id    int not null references users(id) on delete cascade,
  max_amount int not null check (max_amount > 0),
  created_at timestamptz not null default now(),
  -- when this maximum was last raised or lowered: on a tie, the earlier one bids first
  updated_at timestamptz not null default now(),
  primary key (auction_id, user_id)
);

-- Bids the system placed from a maximum, shown as "auto" in the bid history.
alter table bids add column is_auto boolean not null default false;
