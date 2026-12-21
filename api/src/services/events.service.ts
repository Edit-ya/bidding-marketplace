import type { Response } from 'express';
import pg from 'pg';
import { config } from '../config.js';
import { pool, type Db } from '../db/pool.js';
import { maskName } from '../utils/mask.js';

// Payloads as stored in the events table. They hold user ids; the hub turns those into
// per-viewer flags (isYou, winnerIsYou) and masked names before anything leaves the server.
export interface BidEvent {
  productId: number;
  amount: number;
  bidCount: number;
  bidderId: number;
  bidderName: string;
  previousLeaderId: number | null;
  auto: boolean; // placed by the system from the bidder's maximum
  endAt: string;
  extended: boolean;
  nextMinimum: number;
  reserveMet: boolean;
  buyNowAvailable: boolean;
}
export interface ClosedEvent {
  productId: number;
  status: 'sold' | 'unsold' | 'bought_now';
  amount: number | null;
  winnerId: number | null;
}
export interface ProductEvent {
  productId: number;
}

type EventMap = { bid: BidEvent; closed: ClosedEvent; product: ProductEvent };
type EventType = keyof EventMap;
interface EventRow {
  id: string;
  type: EventType;
  payload: EventMap[EventType];
}

/** Records an event inside the caller's transaction. It is broadcast only if that transaction commits. */
export async function emit<T extends EventType>(db: Db, type: T, payload: EventMap[T]): Promise<void> {
  await db.query('insert into events (type, product_id, payload) values ($1, $2, $3)', [
    type,
    payload.productId,
    payload,
  ]);
}

/** What one particular viewer is allowed to see of an event. */
export function forViewer(type: EventType, payload: EventMap[EventType], userId?: number): unknown {
  if (type === 'bid') {
    const { bidderId, bidderName, previousLeaderId, ...rest } = payload as BidEvent;
    return {
      ...rest,
      bidder: maskName(bidderName),
      isYou: userId != null && bidderId === userId,
      previousLeaderWasYou: userId != null && previousLeaderId === userId,
    };
  }
  if (type === 'closed') {
    const { winnerId, ...rest } = payload as ClosedEvent;
    return { ...rest, winnerIsYou: userId != null && winnerId === userId };
  }
  return payload;
}

interface Client {
  res: Response;
  userId?: number;
  /** while missed events are being replayed, live ones wait here so none slip through the gap */
  pending?: EventRow[];
  lastSentId: bigint;
}

/** Fans committed events out to every open SSE connection. One per API process. */
class LiveHub {
  private clients = new Set<Client>();
  private listener?: pg.Client;
  private pingTimer?: NodeJS.Timeout;
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  async start(): Promise<void> {
    this.stopped = false;
    await this.connectListener();
    this.pingTimer = setInterval(() => this.writeAll(': ping\n\n'), 15_000);
  }

  private async connectListener(): Promise<void> {
    const client = new pg.Client({ connectionString: config.databaseUrl });
    client.on('notification', (msg) => {
      // keep delivery in commit order even though each fetch is async
      this.queue = this.queue.then(() => this.deliver(msg.payload)).catch((e) => console.error('live: deliver', e));
    });
    client.on('error', (err) => {
      console.error('live: listener lost', err.message);
      this.listener = undefined;
      if (!this.stopped) setTimeout(() => this.connectListener().catch(() => {}), 1000);
    });
    await client.connect();
    await client.query('listen marketplace_events');
    this.listener = client;
  }

  private async deliver(id?: string): Promise<void> {
    if (!id || this.clients.size === 0) return;
    const { rows } = await pool.query<EventRow>('select id, type, payload from events where id = $1', [id]);
    if (!rows[0]) return;
    for (const c of this.clients) {
      if (c.pending) c.pending.push(rows[0]);
      else this.send(c, rows[0]);
    }
  }

  private send(c: Client, row: EventRow): void {
    const id = BigInt(row.id);
    if (id <= c.lastSentId) return; // already sent during a replay
    c.lastSentId = id;
    const data = forViewer(row.type, row.payload, c.userId);
    c.res.write(`id: ${row.id}\nevent: ${row.type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  private writeAll(chunk: string): void {
    for (const c of this.clients) c.res.write(chunk);
  }

  /** Opens a stream; replays events after `lastEventId` when the browser is reconnecting. */
  async attach(res: Response, userId: number | undefined, lastEventId?: string): Promise<void> {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify({ serverNow: Date.now() })}\n\n`);
    const replayFrom = lastEventId && /^\d+$/.test(lastEventId) ? lastEventId : undefined;
    // Join the live list first (buffering), then replay, then flush: an event that commits while
    // the replay query runs is either in the replay or in the buffer, and never sent twice.
    const client: Client = { res, userId, pending: replayFrom ? [] : undefined, lastSentId: 0n };
    this.clients.add(client);
    res.on('close', () => this.clients.delete(client));
    if (replayFrom) {
      try {
        const { rows } = await pool.query<EventRow>(
          'select id, type, payload from events where id > $1 order by id limit 500',
          [replayFrom],
        );
        for (const row of rows) this.send(client, row);
      } finally {
        const buffered = client.pending ?? [];
        client.pending = undefined;
        for (const row of buffered) this.send(client, row);
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const c of this.clients) c.res.end();
    this.clients.clear();
    await this.listener?.end().catch(() => {});
  }
}

export const liveHub = new LiveHub();
