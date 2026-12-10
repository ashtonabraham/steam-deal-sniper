import { db } from "./db";
import { ApiStats } from "./http";
import { getPrices, getSubs, lookupSteamApps } from "./itad";
import { resolveStoreUrls } from "./links";
import { fallbackImage, getAppInfo, getProfile, getWishlist } from "./steam";

// Game prices move a few times a month, so re-pricing more often than this
// just burns quota. A forced sync ignores it.
export const PRICE_TTL_SECS = 6 * 60 * 60;
// Names and avatars rarely change.
const PROFILE_TTL_SECS = 24 * 60 * 60;
// Retry ITAD matching for unknown games weekly (they may get added).
const MAP_RETRY_SECS = 7 * 24 * 60 * 60;

export type SyncResult = {
  country: string;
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

/**
 * `country` is where the visitor is (two letters); prices, stores, currency
 * and subscriptions all depend on it. Countries ITAD doesn't know fall back
 * to US.
 */
export async function syncWishlist(
  steamid: string,
  { force = false, country = "US" }: { force?: boolean; country?: string } = {},
): Promise<SyncResult> {
  const started = Date.now();
  const stats = new ApiStats();
  const conn = await db();

  // 1. Wishlist: always one request, it's the source of truth. The profile
  //    (name and avatar) is fetched alongside when it's a day old.
  const [items] = await Promise.all([getWishlist(steamid, stats), refreshProfile(steamid, stats)]);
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

  // 3. Prices and subscriptions for matched games that are stale.
  let priced: { stale: number; changed: number; matched: number };
  try {
    priced = await refreshPrices(steamid, country, force, stats);
  } catch (e) {
    if (country === "US" || !/Unknown Country/i.test((e as Error).message)) throw e;
    country = "US";
    priced = await refreshPrices(steamid, country, force, stats);
  }
  await conn.execute({
    sql: "INSERT INTO users (steamid, country) VALUES (?, ?) ON CONFLICT (steamid) DO UPDATE SET country = excluded.country",
    args: [steamid, country],
  });

  // 4. Direct store links for any current deal link we haven't resolved yet.
  //    Runs even when prices came from cache, so old deals get resolved too.
  const unresolved = await conn.execute({
    sql: `SELECT DISTINCT p.url FROM wishlist w
          JOIN games g ON g.appid = w.appid
          JOIN prices p ON p.itad_id = g.itad_id AND p.country = ?
            AND p.taken_at = (SELECT MAX(taken_at) FROM prices WHERE itad_id = g.itad_id AND country = p.country)
          LEFT JOIN store_links l ON l.itad_url = p.url
          WHERE w.steamid = ? AND (l.itad_url IS NULL OR (l.store_url IS NULL AND l.resolved_at < ?))`,
    args: [country, steamid, now() - MAP_RETRY_SECS],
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
    country,
    ms: Date.now() - started,
    requests: stats.requests,
    retries: stats.retries,
    byApi: stats.byApi,
    wishlist: items.length,
    newGames: unknown.length,
    priced: priced.stale,
    skipped: priced.matched - priced.stale,
    changed: priced.changed,
  };
  await conn.execute({
    sql: `INSERT INTO syncs (steamid, ran_at, ms, requests, retries, by_api, wishlist, new_games, priced, skipped, changed)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [steamid, now(), result.ms, result.requests, result.retries, JSON.stringify(result.byApi),
      result.wishlist, result.newGames, result.priced, result.skipped, result.changed],
  });
  return result;
}

async function refreshProfile(steamid: string, stats: ApiStats) {
  const conn = await db();
  const res = await conn.execute({ sql: "SELECT checked_at FROM profiles WHERE steamid = ?", args: [steamid] });
  const checked = res.rows[0]?.checked_at;
  if (checked !== undefined && now() - Number(checked) < PROFILE_TTL_SECS) return;
  const profile = await getProfile(steamid, stats);
  if (!profile) return;
  await conn.execute({
    sql: `INSERT INTO profiles (steamid, name, avatar, checked_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (steamid) DO UPDATE SET name = excluded.name, avatar = excluded.avatar, checked_at = excluded.checked_at`,
    args: [steamid, profile.name, profile.avatar, now()],
  });
}

/** Re-prices this user's stale games for `country`, and refreshes their subscriptions. */
async function refreshPrices(steamid: string, country: string, force: boolean, stats: ApiStats) {
  const conn = await db();
  const due = await conn.execute({
    sql: `SELECT g.itad_id, c.checked_at FROM games g
          JOIN wishlist w ON w.appid = g.appid
          LEFT JOIN price_checks c ON c.itad_id = g.itad_id AND c.country = ?
          WHERE w.steamid = ? AND g.itad_id IS NOT NULL`,
    args: [country, steamid],
  });
  const stale = due.rows
    .filter((r) => force || r.checked_at === null || now() - Number(r.checked_at) >= PRICE_TTL_SECS)
    .map((r) => String(r.itad_id));
  if (stale.length === 0) return { stale: 0, changed: 0, matched: due.rows.length };

  // Prices first: an unknown country fails here, before anything is written.
  const prices = await getPrices(stale, country, stats);
  // Subscriptions are a bonus: if that call fails, keep the old ones rather than fail the sync.
  const subs = await getSubs(stale, country, stats).catch(() => null);
  const latest = await latestPoints(stale, country);
  const t = now();
  const writes = [];
  let changed = 0;
  for (const [id, p] of prices) {
    const prev = latest.get(id);
    const same =
      prev &&
      prev.currency === p.currency &&
      prev.price_cents === p.priceCents &&
      prev.shop === p.shop &&
      prev.regular_cents === p.regularCents &&
      prev.low_all_cents === p.lowAllCents;
    if (same) continue;
    changed++;
    writes.push({
      sql: `INSERT INTO prices (itad_id, country, taken_at, currency, price_cents, regular_cents, cut, shop, url,
              low_all_cents, low_y1_cents, low_m3_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            -- Two syncs in the same second (the daily job and a click on
            -- Sync) can both record a change: the later one wins.
            ON CONFLICT (itad_id, country, taken_at) DO UPDATE SET currency = excluded.currency,
              price_cents = excluded.price_cents, regular_cents = excluded.regular_cents, cut = excluded.cut,
              shop = excluded.shop, url = excluded.url, low_all_cents = excluded.low_all_cents,
              low_y1_cents = excluded.low_y1_cents, low_m3_cents = excluded.low_m3_cents`,
      args: [id, country, t, p.currency, p.priceCents, p.regularCents, p.cut, p.shop, p.url,
        p.lowAllCents, p.lowY1Cents, p.lowM3Cents],
    });
  }
  for (const id of stale) {
    writes.push({
      sql: `INSERT INTO price_checks (itad_id, country, checked_at) VALUES (?, ?, ?)
            ON CONFLICT (itad_id, country) DO UPDATE SET checked_at = excluded.checked_at`,
      args: [id, country, t],
    });
    if (!subs) continue;
    const list = subs.get(id);
    writes.push(
      list
        ? {
            sql: `INSERT INTO subs (itad_id, country, subs) VALUES (?, ?, ?)
                  ON CONFLICT (itad_id, country) DO UPDATE SET subs = excluded.subs`,
            args: [id, country, JSON.stringify(list)],
          }
        : { sql: "DELETE FROM subs WHERE itad_id = ? AND country = ?", args: [id, country] },
    );
  }
  await conn.batch(writes, "write");
  return { stale: stale.length, changed, matched: due.rows.length };
}

async function latestPoints(ids: string[], country: string) {
  const conn = await db();
  const out = new Map<
    string,
    { currency: string; price_cents: number; regular_cents: number; shop: string; low_all_cents: number | null }
  >();
  // SQLite caps bound parameters, so look these up in slices.
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500);
    const res = await conn.execute({
      sql: `SELECT p.itad_id, p.currency, p.price_cents, p.regular_cents, p.shop, p.low_all_cents FROM prices p
            JOIN (SELECT itad_id, MAX(taken_at) AS t FROM prices
                  WHERE country = ? AND itad_id IN (${slice.map(() => "?").join(",")}) GROUP BY itad_id) m
              ON m.itad_id = p.itad_id AND m.t = p.taken_at AND p.country = ?`,
      args: [country, ...slice, country],
    });
    for (const r of res.rows) {
      out.set(String(r.itad_id), {
        currency: String(r.currency),
        price_cents: Number(r.price_cents),
        regular_cents: Number(r.regular_cents),
        shop: String(r.shop),
        low_all_cents: r.low_all_cents === null ? null : Number(r.low_all_cents),
      });
    }
  }
  return out;
}
