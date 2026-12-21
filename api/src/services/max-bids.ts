// Proxy bidding: the bids the system places for buyers' maximums. Pure (no database), so it is
// easy to test; bidding.service.ts calls it under the auction's row lock and writes the result.

export interface MaxBid {
  userId: number;
  maxAmount: number;
  updatedAt: Date; // when the maximum was last changed: on a tie, the earlier one goes first
}

export interface AuctionPoint {
  currentAmount: number | null; // null = no bids yet
  leaderId: number | null;
  startingPrice: number;
  increment: number;
}

export interface AutoBid {
  userId: number;
  amount: number;
}

interface Candidate {
  userId: number;
  max: number;
  isLeader: boolean;
  since: number;
}

/**
 * Whenever a buyer with a maximum is outbid, the system bids the minimum for them (current bid +
 * increment), as long as that stays within their maximum. So the two highest maximums end up bidding
 * against each other one increment at a time until one of them can't go higher.
 *
 * That ladder is worked out directly rather than step by step (steps can number in the thousands),
 * and only its last two bids are returned, in order: the runner-up's last bid, then the leader's.
 * Every returned bid is at least the previous one plus the increment, exactly as if two people had
 * kept bidding the minimum, so the normal bid rules hold for automatic bids too.
 */
export function resolveMaxBids(at: AuctionPoint, maxes: MaxBid[]): AutoBid[] {
  const inc = at.increment;
  // Step k of the ladder is base + k * inc: step 1 is the next minimum (the starting price if no bids).
  const base = at.currentAmount ?? at.startingPrice - inc;
  const step = (k: number) => base + k * inc;

  const candidates: Candidate[] = maxes.map((m) => {
    const isLeader = m.userId === at.leaderId;
    // a leader whose maximum is below their own standing bid simply stands on that bid
    const max = isLeader ? Math.max(m.maxAmount, at.currentAmount ?? 0) : m.maxAmount;
    return { userId: m.userId, max, isLeader, since: m.updatedAt.getTime() };
  });
  if (at.leaderId != null && at.currentAmount != null && !candidates.some((x) => x.isLeader)) {
    candidates.push({ userId: at.leaderId, max: at.currentAmount, isLeader: true, since: -Infinity });
  }

  // Nobody except the current leader can afford the next minimum: nothing to do.
  if (!candidates.some((x) => !x.isLeader && x.max >= step(1))) return [];

  // Highest maximum first; on a tie, whoever set it first (once the climb starts, the current leader
  // is just another participant, so it gets no priority).
  candidates.sort((x, y) => y.max - x.max || x.since - y.since);
  const [top, second] = candidates;
  // The first automatic bid comes from the strongest buyer who isn't leading; then the two alternate.
  const odd = top.isLeader ? second : top; // bids steps 1, 3, 5, ...
  const even = top.isLeader ? top : second; // bids steps 2, 4, 6, ... (may not exist)

  // First step of the given parity that this maximum can't reach.
  const firstMiss = (max: number | undefined, first: 1 | 2) => {
    if (max === undefined) return first;
    let k = Math.max(first, Math.floor((max - base) / inc) + 1);
    if ((k - first) % 2 !== 0) k++;
    return k;
  };
  const last = Math.min(firstMiss(odd.max, 1), firstMiss(even?.max, 2)) - 1;
  if (last < 1) return [];

  const bidderAt = (k: number) => (k % 2 === 1 ? odd : even!);
  const out: AutoBid[] = [];
  if (last >= 2) out.push({ userId: bidderAt(last - 1).userId, amount: step(last - 1) });
  out.push({ userId: bidderAt(last).userId, amount: step(last) });
  return out;
}
