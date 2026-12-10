import { db } from "./db";
import type { Sub } from "./itad";

export type DealStatus = "free" | "atl" | "near" | "sale" | "full" | "none";

export type WishlistRow = {
  appid: number;
  title: string;
  image: string;
  priority: number;
  itadId: string | null;
  // Amounts are in the minor unit of `currency` (cents for USD, yen for JPY).
  currency: string | null;
  priceCents: number | null;
  regularCents: number | null;
  cut: number;
  shop: string | null;
  url: string | null;
  lowAllCents: number | null;
  lowY1Cents: number | null;
  subs: Sub[];
  status: DealStatus;
};

// "Near" = within 15% of the all-time low: usually worth buying, since the
// last few percent can take months to show up.
const NEAR_ATL = 1.15;

export function dealStatus(price: number | null, cut: number, lowAll: number | null): DealStatus {
  if (price === null) return "none";
  if (price === 0) return "free";
  if (lowAll !== null && price <= lowAll) return "atl";
  if (lowAll !== null && cut > 0 && price <= lowAll * NEAR_ATL) return "near";
  if (cut > 0) return "sale";
  return "full";
}

const RANK: Record<DealStatus, number> = { free: 0, atl: 1, near: 2, sale: 3, full: 4, none: 5 };

/** The user's wishlist, priced for the country they last synced from. */
export async function getWishlistRows(steamid: string): Promise<{ country: string; rows: WishlistRow[] }> {
  const conn = await db();
  const user = await conn.execute({ sql: "SELECT country FROM users WHERE steamid = ?", args: [steamid] });
  const country = user.rows[0] ? String(user.rows[0].country) : "US";
  const res = await conn.execute({
    sql: `SELECT g.appid, g.title, g.image, g.itad_id, w.priority,
                 p.currency, p.price_cents, p.regular_cents, p.cut, p.shop, p.low_all_cents, p.low_y1_cents,
                 COALESCE(l.store_url, p.url) AS url, s.subs
          FROM wishlist w
          JOIN games g ON g.appid = w.appid
          LEFT JOIN prices p ON p.itad_id = g.itad_id AND p.country = ?
            AND p.taken_at = (SELECT MAX(taken_at) FROM prices WHERE itad_id = g.itad_id AND country = p.country)
          LEFT JOIN store_links l ON l.itad_url = p.url
          LEFT JOIN subs s ON s.itad_id = g.itad_id AND s.country = ?
          WHERE w.steamid = ?`,
    args: [country, country, steamid],
  });

  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const rows = res.rows.map((r): WishlistRow => {
    const priceCents = num(r.price_cents);
    const cut = Number(r.cut ?? 0);
    const lowAllCents = num(r.low_all_cents);
    return {
      appid: Number(r.appid),
      title: String(r.title),
      image: String(r.image),
      priority: Number(r.priority),
      itadId: r.itad_id === null ? null : String(r.itad_id),
      currency: r.currency === null ? null : String(r.currency),
      priceCents,
      regularCents: num(r.regular_cents),
      cut,
      shop: r.shop === null ? null : String(r.shop),
      url: r.url === null ? null : String(r.url),
      lowAllCents,
      lowY1Cents: num(r.low_y1_cents),
      subs: r.subs === null ? [] : (JSON.parse(String(r.subs)) as Sub[]),
      status: dealStatus(priceCents, cut, lowAllCents),
    };
  });

  rows.sort((a, b) => RANK[a.status] - RANK[b.status] || b.cut - a.cut || a.priority - b.priority);
  return { country, rows };
}

export type LastSync = {
  ranAt: number;
  ms: number;
  requests: number;
  byApi: Record<string, number>;
  newGames: number;
  priced: number;
  skipped: number;
  changed: number;
};

export async function getLastSync(steamid: string): Promise<LastSync | null> {
  const conn = await db();
  const res = await conn.execute({
    sql: "SELECT * FROM syncs WHERE steamid = ? ORDER BY id DESC LIMIT 1",
    args: [steamid],
  });
  const r = res.rows[0];
  if (!r) return null;
  return {
    ranAt: Number(r.ran_at),
    ms: Number(r.ms),
    requests: Number(r.requests),
    byApi: JSON.parse(String(r.by_api)),
    newGames: Number(r.new_games),
    priced: Number(r.priced),
    skipped: Number(r.skipped),
    changed: Number(r.changed),
  };
}

export type ProfileInfo = { name: string; avatar: string } | null;

export async function getProfileInfo(steamid: string): Promise<ProfileInfo> {
  const conn = await db();
  const res = await conn.execute({ sql: "SELECT name, avatar FROM profiles WHERE steamid = ?", args: [steamid] });
  const r = res.rows[0];
  return r ? { name: String(r.name), avatar: String(r.avatar) } : null;
}
