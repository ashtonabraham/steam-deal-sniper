// Shared fetch wrapper: timeouts, retry with backoff on rate limits, and a
// per-sync request counter so we can see exactly what each sync cost.

export class ApiStats {
  requests = 0;
  retries = 0;
  byApi: Record<string, number> = {};

  count(api: string) {
    this.requests++;
    this.byApi[api] = (this.byApi[api] ?? 0) + 1;
  }
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson<T>(
  api: string,
  url: string,
  stats: ApiStats,
  init: RequestInit = {},
  { retries = 3, timeoutMs = 15_000 } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    stats.count(api);
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });

    if (res.ok) return (await res.json()) as T;

    if (RETRYABLE.has(res.status) && attempt < retries) {
      // Honor the server's Retry-After if it sends one; otherwise back off
      // exponentially (1s, 2s, 4s) with jitter so retries don't stampede.
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt + Math.random() * 250;
      stats.retries++;
      await sleep(wait);
      continue;
    }

    const body = (await res.text()).slice(0, 200);
    throw new Error(`${api} ${res.status}: ${body}`);
  }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
