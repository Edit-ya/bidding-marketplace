import { describe, expect, it } from 'vitest';
import { resolveMaxBids, type AuctionPoint, type AutoBid, type MaxBid } from '../src/services/max-bids.js';

/** The slow, obvious version: one bid per step, the strongest outbid buyer always answering with the minimum. */
function simulate(at: AuctionPoint, maxes: MaxBid[]): AutoBid[] {
  let price = at.currentAmount;
  let leader = at.leaderId;
  const bids: AutoBid[] = [];
  for (;;) {
    const next = price == null ? at.startingPrice : price + at.increment;
    const challenger = maxes
      .filter((m) => m.userId !== leader && m.maxAmount >= next)
      .sort((x, y) => y.maxAmount - x.maxAmount || x.updatedAt.getTime() - y.updatedAt.getTime())[0];
    if (!challenger) break;
    bids.push({ userId: challenger.userId, amount: next });
    price = next;
    leader = challenger.userId;
  }
  return bids.slice(-2);
}

/** Small deterministic PRNG so a failure can be replayed. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

describe('proxy bidding: resolveMaxBids', () => {
  const at = (currentAmount: number | null, leaderId: number | null): AuctionPoint => ({
    currentAmount,
    leaderId,
    startingPrice: 1000,
    increment: 100,
  });
  const max = (userId: number, maxAmount: number, t = userId): MaxBid => ({ userId, maxAmount, updatedAt: new Date(t * 1000) });

  it('a lone maximum opens at the starting price', () => {
    expect(resolveMaxBids(at(null, null), [max(1, 2000)])).toEqual([{ userId: 1, amount: 1000 }]);
  });

  it('answers a manual bid with the minimum, up to the maximum and never beyond', () => {
    expect(resolveMaxBids(at(1500, 2), [max(1, 2000)])).toEqual([{ userId: 1, amount: 1600 }]);
    expect(resolveMaxBids(at(1900, 2), [max(1, 2000)])).toEqual([{ userId: 1, amount: 2000 }]);
    expect(resolveMaxBids(at(2000, 2), [max(1, 2000)])).toEqual([]); // 2100 is over the maximum
  });

  it('two maximums climb one increment at a time; only the last two bids are written', () => {
    // 1 leads at 1000 with max 1500; 2 sets 3000: 2 1100, 1 1200, 2 1300, 1 1400, 2 1500, (1 can't bid 1600)
    expect(resolveMaxBids(at(1000, 1), [max(1, 1500), max(2, 3000)])).toEqual([
      { userId: 1, amount: 1400 },
      { userId: 2, amount: 1500 },
    ]);
  });

  it('a maximum within one increment of the leader can still take the lead (strict increments)', () => {
    // leader 1 at 1000 with max 1150; 2 has max 1100: 2 bids 1100, and 1 can't answer 1200
    expect(resolveMaxBids(at(1000, 1), [max(1, 1150), max(2, 1100)])).toEqual([{ userId: 2, amount: 1100 }]);
  });

  it('matches the step-by-step simulation on 20,000 random auctions', () => {
    const rand = rng(42);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    for (let i = 0; i < 20_000; i++) {
      const increment = [1, 50, 100, 250][int(0, 3)];
      const startingPrice = int(1, 50) * 100;
      const hasBids = rand() < 0.7;
      const currentAmount = hasBids ? startingPrice + int(0, 20) * increment + int(0, increment - 1) : null;
      const users = int(1, 4);
      const maxes: MaxBid[] = [];
      for (let u = 1; u <= users; u++) {
        if (rand() < 0.8) maxes.push(max(u, startingPrice + int(-5, 40) * increment + int(0, increment), int(1, 5)));
      }
      const leaderId = hasBids ? int(1, users + 1) : null; // users + 1 = a manual bidder without a maximum
      const point = { currentAmount, leaderId, startingPrice, increment };
      const valid = maxes.filter((m) => m.maxAmount > 0);
      expect(resolveMaxBids(point, valid), JSON.stringify({ point, valid })).toEqual(simulate(point, valid));
    }
  });
});
