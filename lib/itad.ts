import { ApiStats, chunk, fetchJson } from "./http";

const ITAD_API = "https://api.isthereanydeal.com";
const STEAM_SHOP_ID = 61;
// Measured limits: prices/v3 rejects more than 200 ids; the shop lookup took
// 1,000 without complaint, so 500 leaves headroom.
const PRICES_BATCH = 200;
const LOOKUP_BATCH = 500;
const SUBS_BATCH = 200; // the endpoint's limit

// amountInt is in the currency's minor unit: cents for USD, whole yen for JPY.
type Money = { amountInt: number; currency: string };

export type PriceInfo = {
  currency: string;
  priceCents: number;
  regularCents: number;
  cut: number;
  shop: string;
  url: string;
  lowAllCents: number | null;
  lowY1Cents: number | null;
  lowM3Cents: number | null;
};

function key() {
  const k = process.env.ITAD_API_KEY;
  if (!k) throw new Error("ITAD_API_KEY is not set (see .env.example)");
  return k;
}

/** Steam appid → ITAD game id (null when ITAD doesn't know the game). */
export async function lookupSteamApps(appids: number[], stats: ApiStats): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  for (const ids of chunk(appids, LOOKUP_BATCH)) {
    const data = await fetchJson<Record<string, string | null>>(
      "itad-lookup",
      `${ITAD_API}/lookup/id/shop/${STEAM_SHOP_ID}/v1?key=${key()}`,
      stats,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ids.map((a) => `app/${a}`)) },
    );
    for (const appid of ids) out.set(appid, data[`app/${appid}`] ?? null);
  }
  return out;
}

/**
 * Cheapest current deal across every store ITAD tracks, plus historical lows.
 * Games with no current listing (unreleased, delisted) are absent from the map.
 */
export async function getPrices(itadIds: string[], country: string, stats: ApiStats): Promise<Map<string, PriceInfo>> {
  type Deal = { shop: { name: string }; price: Money; regular: Money; cut: number; url: string };
  type Entry = { id: string; historyLow: { all?: Money; y1?: Money; m3?: Money }; deals: Deal[] };

  const out = new Map<string, PriceInfo>();
  for (const ids of chunk(itadIds, PRICES_BATCH)) {
    const data = await fetchJson<Entry[]>(
      "itad-prices",
      `${ITAD_API}/games/prices/v3?key=${key()}&country=${country}`,
      stats,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ids) },
    );
    for (const entry of data) {
      const best = entry.deals.reduce<Deal | null>(
        (min, d) => (!min || d.price.amountInt < min.price.amountInt ? d : min),
        null,
      );
      if (!best) continue;
      out.set(entry.id, {
        currency: best.price.currency,
        priceCents: best.price.amountInt,
        regularCents: best.regular.amountInt,
        cut: best.cut,
        shop: best.shop.name,
        url: best.url,
        lowAllCents: entry.historyLow.all?.amountInt ?? null,
        lowY1Cents: entry.historyLow.y1?.amountInt ?? null,
        lowM3Cents: entry.historyLow.m3?.amountInt ?? null,
      });
    }
  }
  return out;
}

export type Sub = { name: string; leaving: string | null };

/** Subscriptions each game is in (Game Pass, EA Play, ...). Games in none are absent. */
export async function getSubs(itadIds: string[], country: string, stats: ApiStats): Promise<Map<string, Sub[]>> {
  type Entry = { id: string; subs: { name: string; leaving: string | null }[] };
  const out = new Map<string, Sub[]>();
  for (const ids of chunk(itadIds, SUBS_BATCH)) {
    const data = await fetchJson<Entry[]>(
      "itad-subs",
      `${ITAD_API}/games/subs/v1?key=${key()}&country=${country}`,
      stats,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ids) },
    );
    for (const entry of data) {
      if (entry.subs.length) out.set(entry.id, entry.subs.map((s) => ({ name: s.name, leaving: s.leaving })));
    }
  }
  return out;
}
