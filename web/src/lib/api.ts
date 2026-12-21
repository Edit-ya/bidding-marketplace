import type { ApiErrorBody } from './types';

/** Error thrown for any non-2xx response (or a network failure, status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, string> | undefined;
  readonly body: Partial<ApiErrorBody>;

  constructor(status: number, body: Partial<ApiErrorBody>, fallbackMessage: string) {
    super(typeof body.error === 'string' && body.error ? body.error : fallbackMessage);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof body.code === 'string' ? body.code : status === 0 ? 'NETWORK' : `HTTP_${status}`;
    this.details = body.details && typeof body.details === 'object' ? body.details : undefined;
    this.body = body;
  }
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

export function errorMessage(e: unknown, fallback = 'Something went wrong'): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

// ---- Server clock ----
// Every response carries X-Server-Now (epoch ms). We keep offset = server - local, estimated at the
// midpoint of the request, so countdowns are right even when this laptop's clock is wrong.

let clockOffset = 0;
let bestRtt = Number.POSITIVE_INFINITY;
let bestAt = 0;

export function serverNow(): number {
  return Date.now() + clockOffset;
}

/** Record a server timestamp. Samples from faster round trips win; a stale best sample is replaced. */
export function syncServerClock(serverMs: number, sentAt = Date.now(), receivedAt = Date.now()) {
  if (!Number.isFinite(serverMs)) return;
  const rtt = Math.max(0, receivedAt - sentAt);
  const stale = receivedAt - bestAt > 60_000;
  if (stale || rtt <= bestRtt) {
    clockOffset = serverMs - (sentAt + receivedAt) / 2;
    bestRtt = rtt;
    bestAt = receivedAt;
  }
}

// ---- fetch wrapper ----

interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  const sentAt = Date.now();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, {}, "Can't reach the server. Check your connection and try again.");
  }
  const receivedAt = Date.now();

  const now = res.headers.get('X-Server-Now');
  if (now) syncServerClock(Number(now), sentAt, receivedAt);

  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined; // e.g. a proxy's plain-text 502 while the API is down
    }
  }

  if (!res.ok) {
    const body = data && typeof data === 'object' ? (data as Partial<ApiErrorBody>) : {};
    const fallback =
      res.status === 502 || res.status === 503 || res.status === 504
        ? 'The server is unavailable right now. Try again in a moment.'
        : `Request failed (${res.status})`;
    throw new ApiError(res.status, body, fallback);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, opts),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) =>
    request<T>('POST', path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>) =>
    request<T>('PUT', path, { ...opts, body }),
  del: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts),
};
