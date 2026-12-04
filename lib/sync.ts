import { db } from "./db";
import { ApiStats } from "./http";
import { getPrices, lookupSteamApps } from "./itad";
import { resolveStoreUrls } from "./links";
import { fallbackImage, getAppInfo, getWishlist } from "./steam";

// Game prices move a few times a month, so re-pricing more often than this
// just burns quota. A forced sync ignores it.
export const PRICE_TTL_SECS = 6 * 60 * 60;
// Retry ITAD matching for unknown games weekly (they may get added).
const MAP_RETRY_SECS = 7 * 24 * 60 * 60;

export type SyncResult = {
  ms: number;
  requests: number;
  retries: number;
  byApi: Record<string, number>;
  wishlist: number;
  newGames: number;
  priced: number;
  skipped: number;
  changed: number;
};

const now = () => Math.floor(Date.now() / 1000);

export async function syncWishlist(steamid: string, { force = false } = {}): Promise<SyncResult> {
  const started = Date.now();
  const stats = new ApiStats();
  const conn = await db();

  // 1. Wishlist: always one request, it's the source of truth.
  const items = await getWishlist(steamid, stats);
  await conn.batch(
    [
      { sql: "DELETE FROM wishlist WHERE steamid = ?", args: [steamid] },
      ...items.map((i) => ({
        sql: "INSERT INTO wishlist (steamid, appid, priority, added_at) VALUES (?, ?, ?, ?)",
        args: [steamid, i.appid, i.priority, i.dateAdded],
      })),
    ],
    "write",
  );

  // 2. Static data only for games we've never seen (or failed to match a
  //    while ago). Steam names and ITAD ids are fetched in parallel.
  const known = await conn.execute({
    sql: `SELECT g.appid, g.itad_id, g.mapped_at FROM games g
          JOIN wishlist w ON w.appid = g.appid WHERE w.steamid = ?`,
    args: [steamid],
  });
  const fresh = new Set(
    known.rows
      .filter((r) => r.itad_id !== null || now() - Number(r.mapped_at) < MAP_RETRY_SECS)
      .map((r) => Number(r.appid)),
  );
  const unknown = items.map((i) => i.appid).filter((a) => !fresh.has(a));

  if (unknown.length > 0) {
    const [info, ids] = await Promise.all([getAppInfo(unknown, stats), lookupSteamApps(unknown, stats)]);
    await conn.batch(
      unknown.map((appid) => ({
        sql: `INSERT INTO games (appid, title, image, itad_id, mapped_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (appid) DO UPDATE SET title = excluded.title, image = excluded.image,
                itad_id = excluded.itad_id, mapped_at = excluded.mapped_at`,
        args: [
          appid,
          info.get(appid)?.title ?? `App ${appid}`,
          info.get(appid)?.image ?? fallbackImage(appid),
          ids.get(appid) ?? null,
          now(),
        ],
      })),
      "write",
    );
  }

  // 3. Prices for matched games that are stale.
  const due = await conn.execute({
    sql: `SELECT g.itad_id, g.price_checked_at FROM games g
          JOIN wishlist w ON w.appid = g.appid
          WHERE w.steamid = ? AND g.itad_id IS NOT NULL`,
    args: [steamid],
  });
  const stale = due.rows
    .filter((r) => force || r.price_checked_at === null || now() - Number(r.price_checked_at) >= PRICE_TTL_SECS)
    .map((r) => String(r.itad_id));

  let changed = 0;
  if (stale.length > 0) {
    const prices = await getPrices(stale, stats);
    const latest = await latestPoints(stale);
    const t = now();
    const writes = [];
    for (const [id, p] of prices) {
      const prev = latest.get(id);
      const same =
        prev &&
        prev.price_cents === p.priceCents &&
        prev.shop === p.shop &&
        prev.regular_cents === p.regularCents &&
        prev.low_all_cents === p.lowAllCents;
      if (same) continue;
      changed++;
      writes.push({
        sql: `INSERT INTO price_points (itad_id, taken_at, price_cents, regular_cents, cut, shop, url,
                low_all_cents, low_y1_cents, low_m3_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [id, t, p.priceCents, p.regularCents, p.cut, p.shop, p.url, p.lowAllCents, p.lowY1Cents, p.lowM3Cents],
      });
    }
    writes.push(...stale.map((id) => ({ sql: "UPDATE games SET price_checked_at = ? WHERE itad_id = ?", args: [t, id] })));
    await conn.batch(writes, "write");
  }

  // 4. Direct store links for any current deal link we haven't resolved yet.
  //    Runs even when prices came from cache, so old deals get resolved too.
  const unresolved = await conn.execute({
    sql: `SELECT DISTINCT p.url FROM wishlist w
          JOIN games g ON g.appid = w.appid
          JOIN price_points p ON p.itad_id = g.itad_id
            AND p.taken_at = (SELECT MAX(taken_at) FROM price_points WHERE itad_id = g.itad_id)
          LEFT JOIN store_links l ON l.itad_url = p.url
          WHERE w.steamid = ? AND (l.itad_url IS NULL OR (l.store_url IS NULL AND l.resolved_at < ?))`,
    args: [steamid, now() - MAP_RETRY_SECS],
  });
  if (unresolved.rows.length > 0) {
    const links = await resolveStoreUrls(unresolved.rows.map((r) => String(r.url)), stats);
    const t = now();
    await conn.batch(
      [...links].map(([itadUrl, storeUrl]) => ({
        sql: `INSERT INTO store_links (itad_url, store_url, resolved_at) VALUES (?, ?, ?)
              ON CONFLICT (itad_url) DO UPDATE SET store_url = excluded.store_url, resolved_at = excluded.resolved_at`,
        args: [itadUrl, storeUrl, t],
      })),
      "write",
    );
  }

  const result: SyncResult = {
    ms: Date.now() - started,
    requests: stats.requests,
    retries: stats.retries,
    byApi: stats.byApi,
    wishlist: items.length,
    newGames: unknown.length,
    priced: stale.length,
    skipped: due.rows.length - stale.length,
    changed,
  };
  await conn.execute({
    sql: `INSERT INTO syncs (steamid, ran_at, ms, requests, retries, by_api, wishlist, new_games, priced, skipped, changed)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [steamid, now(), result.ms, result.requests, result.retries, JSON.stringify(result.byApi),
      result.wishlist, result.newGames, result.priced, result.skipped, result.changed],
  });
  return result;
}

async function latestPoints(ids: string[]) {
  const conn = await db();
  const out = new Map<string, { price_cents: number; regular_cents: number; shop: string; low_all_cents: number | null }>();
  // SQLite caps bound parameters, so look these up in slices.
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500);
    const res = await conn.execute({
      sql: `SELECT p.itad_id, p.price_cents, p.regular_cents, p.shop, p.low_all_cents FROM price_points p
            JOIN (SELECT itad_id, MAX(taken_at) AS t FROM price_points
                  WHERE itad_id IN (${slice.map(() => "?").join(",")}) GROUP BY itad_id) m
              ON m.itad_id = p.itad_id AND m.t = p.taken_at`,
      args: slice,
    });
    for (const r of res.rows) {
      out.set(String(r.itad_id), {
        price_cents: Number(r.price_cents),
        regular_cents: Number(r.regular_cents),
        shop: String(r.shop),
        low_all_cents: r.low_all_cents === null ? null : Number(r.low_all_cents),
      });
    }
  }
  return out;
}
