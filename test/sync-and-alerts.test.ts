// The whole sync and the daily alerts, against an in-memory database and a
// fake Steam / IsThereAnyDeal / Discord. Checks what users see and what each
// sync costs in requests.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { disableAlerts, enableAlerts, getAlertSettings, runDailyAlerts } from "@/lib/alerts";
import { getProfileInfo, getWishlistRows } from "@/lib/queries";
import { syncWishlist } from "@/lib/sync";
import { fakeWeb, json, redirect, type Call } from "./fake-web";

const ME = "76561198000000001";
const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABC-123";
const ITAD = "https://api.isthereanydeal.com";
const STEAM_API = "https://api.steampowered.com";

// Three wishlisted games: A is at its all-time low, B is on sale and in Game
// Pass, C isn't tracked by IsThereAnyDeal.
let wishlist = [10, 20, 30];
// Prices per country, in minor units.
const PRICES: Record<string, { currency: string; a: number; b: number }> = {
  US: { currency: "USD", a: 999, b: 2999 },
  GB: { currency: "GBP", a: 899, b: 2599 },
};
let discordStatus = 204;

const money = (amountInt: number, currency: string) => ({ amountInt, currency });

function priceEntry(id: string, price: number, regular: number, low: number, currency: string, shop: string) {
  return {
    id,
    historyLow: { all: money(low, currency), y1: money(low, currency), m3: money(low, currency) },
    deals: [
      { shop: { name: "Steam" }, price: money(regular, currency), regular: money(regular, currency), cut: 0, url: `https://itad.link/${id}-steam` },
      { shop: { name: shop }, price: money(price, currency), regular: money(regular, currency), cut: Math.round(100 - (price / regular) * 100), url: `https://itad.link/${id}-deal` },
    ],
  };
}

function setUpWeb() {
  return fakeWeb({
    [`${STEAM_API}/IWishlistService/GetWishlist/v1/`]: () =>
      json({ response: { items: wishlist.map((appid, i) => ({ appid, priority: i + 1, date_added: 1_700_000_000 })) } }),
    [`${STEAM_API}/IStoreBrowseService/GetItems/v1/`]: ({ url }: Call) => {
      const ids: { appid: number }[] = JSON.parse(url.searchParams.get("input_json")!).ids;
      return json({ response: { store_items: ids.map(({ appid }) => ({ appid, name: `Game ${appid}` })) } });
    },
    "https://steamcommunity.com/profiles/": () =>
      new Response("<profile><steamID><![CDATA[Tester]]></steamID><avatarFull><![CDATA[https://avatars.example/me.jpg]]></avatarFull></profile>"),
    [`${ITAD}/lookup/id/shop/61/v1`]: ({ body }: Call) => {
      const ids: string[] = JSON.parse(body!);
      const known: Record<string, string> = { "app/10": "id-a", "app/20": "id-b", "app/40": "id-d" };
      return json(Object.fromEntries(ids.map((k) => [k, known[k] ?? null])));
    },
    [`${ITAD}/games/prices/v3`]: ({ url, body }: Call) => {
      const country = url.searchParams.get("country")!;
      const p = PRICES[country];
      if (!p) return json({ status_code: 400, reason_phrase: `Unknown Country '${country}'` }, 400);
      const ids: string[] = JSON.parse(body!);
      const all = [
        priceEntry("id-a", p.a, p.a * 2, p.a, p.currency, "GOG"),
        priceEntry("id-b", p.b, p.b * 2, Math.round(p.b * 0.5), p.currency, "Fanatical"),
        priceEntry("id-d", p.a, p.a * 2, p.a, p.currency, "Humble Store"),
      ];
      return json(all.filter((e) => ids.includes(e.id)));
    },
    [`${ITAD}/games/subs/v1`]: ({ body }: Call) =>
      json((JSON.parse(body!) as string[]).includes("id-b") ? [{ id: "id-b", subs: [{ id: 6, name: "Game Pass", leaving: null }] }] : []),
    "https://itad.link/": ({ url }: Call) => redirect(`https://store.example${url.pathname}?utm_source=itad`),
    "https://store.example/": () => new Response("store page"),
    "https://discord.com/api/webhooks/": () => new Response(null, { status: discordStatus }),
  });
}

let web: ReturnType<typeof setUpWeb>;

beforeEach(async () => {
  wishlist = [10, 20, 30];
  discordStatus = 204;
  web = setUpWeb();
  const conn = await db();
  for (const t of ["games", "wishlist", "prices", "price_checks", "subs", "users", "profiles", "store_links", "syncs", "alerts", "alerts_sent"]) {
    await conn.execute(`DELETE FROM ${t}`);
  }
});
afterEach(() => vi.unstubAllGlobals());

const discordPosts = () => web.to("https://discord.com/").map((c) => JSON.parse(c.body!));
/** Makes game A cheaper than ever, as if a new sale started. */
const newLowForA = async () => {
  PRICES.US.a = 799;
  await (await db()).execute("UPDATE price_checks SET checked_at = 0");
};

describe("syncWishlist", () => {
  it("imports, prices and ranks the wishlist", async () => {
    const r = await syncWishlist(ME, { country: "US" });
    expect(r).toMatchObject({ country: "US", wishlist: 3, newGames: 3, priced: 2, skipped: 0, changed: 2 });

    const { country, rows } = await getWishlistRows(ME);
    expect(country).toBe("US");
    expect(rows.map((x) => [x.title, x.status])).toEqual([
      ["Game 10", "atl"], // ranked first: at its all-time low
      ["Game 20", "sale"],
      ["Game 30", "none"], // not tracked by IsThereAnyDeal
    ]);
    const [a, b] = rows;
    expect(a).toMatchObject({ currency: "USD", priceCents: 999, shop: "GOG", cut: 50 });
    // The cheapest deal wins, and its link skips the affiliate hops and tracking.
    expect(a.url).toBe("https://store.example/id-a-deal");
    expect(b.subs).toEqual([{ name: "Game Pass", leaving: null }]);
    expect(await getProfileInfo(ME)).toEqual({ name: "Tester", avatar: "https://avatars.example/me.jpg" });
  });

  it("batches: one request per API, not one per game", async () => {
    const r = await syncWishlist(ME, { country: "US" });
    expect(r.byApi).toMatchObject({
      "steam-wishlist": 1,
      "steam-store": 1,
      "steam-community": 1,
      "itad-lookup": 1,
      "itad-prices": 1,
      "itad-subs": 1,
    });
  });

  it("a repeat sync within 6 hours costs one request", async () => {
    await syncWishlist(ME, { country: "US" });
    const before = web.calls.length;
    const r = await syncWishlist(ME, { country: "US" });
    expect(r).toMatchObject({ requests: 1, byApi: { "steam-wishlist": 1 }, priced: 0, skipped: 2 });
    expect(web.calls.length - before).toBe(1);
  });

  it("only looks up and prices games that are new to the wishlist", async () => {
    await syncWishlist(ME, { country: "US" });
    wishlist = [10, 20, 30, 40];
    const r = await syncWishlist(ME, { country: "US" });
    expect(r).toMatchObject({ newGames: 1, priced: 1, skipped: 2 });
    const lookup = web.to(`${ITAD}/lookup`).at(-1)!;
    expect(JSON.parse(lookup.body!)).toEqual(["app/40"]);
  });

  it("drops games removed from the wishlist", async () => {
    await syncWishlist(ME, { country: "US" });
    wishlist = [10];
    await syncWishlist(ME, { country: "US" });
    expect((await getWishlistRows(ME)).rows.map((x) => x.title)).toEqual(["Game 10"]);
  });

  it("prices in the visitor's currency, cached separately per country", async () => {
    await syncWishlist(ME, { country: "US" });
    const r = await syncWishlist(ME, { country: "GB" });
    expect(r).toMatchObject({ country: "GB", priced: 2 });
    const { country, rows } = await getWishlistRows(ME);
    expect(country).toBe("GB");
    expect(rows[0]).toMatchObject({ currency: "GBP", priceCents: 899 });
    expect(web.to(`${ITAD}/games/prices`).at(-1)!.url.searchParams.get("country")).toBe("GB");
  });

  it("falls back to US prices for a country IsThereAnyDeal doesn't know", async () => {
    const r = await syncWishlist(ME, { country: "XX" });
    expect(r.country).toBe("US");
    const { country, rows } = await getWishlistRows(ME);
    expect(country).toBe("US");
    expect(rows[0].currency).toBe("USD");
  });

  it("still syncs when the subscriptions call fails", async () => {
    vi.unstubAllGlobals();
    const base = setUpWeb().fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      String(url).startsWith(`${ITAD}/games/subs`) ? Promise.resolve(new Response("down", { status: 400 })) : base(url, init),
    );
    await syncWishlist(ME, { country: "US" });
    const { rows } = await getWishlistRows(ME);
    expect(rows[0].priceCents).toBe(999);
    expect(rows.every((x) => x.subs.length === 0)).toBe(true);
  });
});

describe("daily Discord alerts", () => {
  beforeEach(() => {
    PRICES.US.a = 999;
  });

  it("only accepts real Discord webhooks, and tests the link before saving", async () => {
    await syncWishlist(ME, { country: "US" });
    await expect(enableAlerts(ME, "https://example.com/hook")).rejects.toThrow(/isn't a Discord webhook/);
    expect(discordPosts()).toHaveLength(0);

    await enableAlerts(ME, WEBHOOK);
    expect(discordPosts()).toHaveLength(1);
    expect(discordPosts()[0].content).toMatch(/alerts are on/);
    expect(await getAlertSettings(ME)).toEqual({ webhookTail: WEBHOOK.slice(-6) });
  });

  it("refuses a webhook Discord rejects", async () => {
    discordStatus = 404;
    await expect(enableAlerts(ME, WEBHOOK)).rejects.toThrow(/Discord rejected/);
    expect(await getAlertSettings(ME)).toBeNull();
  });

  it("doesn't announce lows that were already showing when alerts were turned on", async () => {
    await syncWishlist(ME, { country: "US" });
    await enableAlerts(ME, WEBHOOK);
    const run = await runDailyAlerts();
    expect(run).toMatchObject({ users: 1, done: 1, alerted: 0, games: 0 });
    expect(discordPosts()).toHaveLength(1); // just the test message
  });

  it("announces a new low once, with price, store and link, and never pings anyone", async () => {
    await syncWishlist(ME, { country: "US" });
    await enableAlerts(ME, WEBHOOK);
    await newLowForA();

    expect(await runDailyAlerts()).toMatchObject({ alerted: 1, games: 1 });
    const msg = discordPosts().at(-1);
    expect(msg.content).toMatch(/just hit its all-time low/);
    expect(msg.allowed_mentions).toEqual({ parse: [] });
    expect(msg.embeds).toEqual([
      expect.objectContaining({ title: "Game 10", url: "https://store.example/id-a-deal", description: expect.stringContaining("$7.99") }),
    ]);

    await (await db()).execute("UPDATE price_checks SET checked_at = 0");
    expect(await runDailyAlerts()).toMatchObject({ games: 0 });
    expect(discordPosts()).toHaveLength(2);
  });

  it("switches alerts off when the webhook was deleted in Discord", async () => {
    await syncWishlist(ME, { country: "US" });
    await enableAlerts(ME, WEBHOOK);
    await newLowForA();
    discordStatus = 404;
    expect(await runDailyAlerts()).toMatchObject({ removed: 1 });
    expect(await getAlertSettings(ME)).toBeNull();
  });

  it("keeps going when one user's sync fails", async () => {
    await syncWishlist(ME, { country: "US" });
    await enableAlerts(ME, WEBHOOK);
    await (await db()).execute({
      sql: "INSERT INTO alerts (steamid, webhook, created_at, last_run_at) VALUES (?, ?, 0, 0)",
      args: ["76561198000000002", WEBHOOK],
    });
    vi.unstubAllGlobals();
    const base = setUpWeb().fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      String(url).includes("steamid=76561198000000002") ? Promise.resolve(new Response("private", { status: 401 })) : base(url, init),
    );
    expect(await runDailyAlerts()).toMatchObject({ users: 2, done: 1, failed: 1 });
  });

  it("turning alerts off forgets the webhook", async () => {
    await enableAlerts(ME, WEBHOOK);
    await disableAlerts(ME);
    expect(await getAlertSettings(ME)).toBeNull();
    expect(await runDailyAlerts()).toMatchObject({ users: 0 });
  });
});

describe("two syncs in the same second", () => {
  it("records a price that changed twice within one second instead of failing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    try {
      PRICES.US.a = 999;
      await syncWishlist(ME, { country: "US" });
      PRICES.US.a = 899;
      await syncWishlist(ME, { country: "US", force: true });
      expect((await getWishlistRows(ME)).rows[0].priceCents).toBe(899);
    } finally {
      vi.useRealTimers();
      PRICES.US.a = 999;
    }
  });
});
