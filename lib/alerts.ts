// Daily Discord alerts: once a day a cron job re-syncs every wishlist that has
// a webhook, and posts the games that newly hit their all-time low (or went
// free) since the last alert.

import { db } from "./db";
import { getWishlistRows, type WishlistRow } from "./queries";
import { formatMoney as money } from "./money";
import { syncWishlist } from "./sync";

// Only real Discord webhooks: the server posts to this URL, so it must never
// be pointed anywhere else.
const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,25}\/[\w-]{20,100}$/;

// Re-announce a low after this long even if the price hasn't dropped further,
// in case it went off sale and came back.
const REMIND_SECS = 30 * 24 * 60 * 60;
// Stop starting new users before the function's time limit (maxDuration).
const BUDGET_MS = 240_000;

const now = () => Math.floor(Date.now() / 1000);

export type AlertSettings = { webhookTail: string } | null;

export async function getAlertSettings(steamid: string): Promise<AlertSettings> {
  const conn = await db();
  const res = await conn.execute({ sql: "SELECT webhook FROM alerts WHERE steamid = ?", args: [steamid] });
  const webhook = res.rows[0]?.webhook;
  return webhook ? { webhookTail: String(webhook).slice(-6) } : null;
}

/** Checks the webhook with a test message, then saves it. Lows already showing aren't re-announced. */
/** The webhook URL to post to, or null if `input` isn't a Discord webhook link. */
export function parseWebhook(input: string): string | null {
  const webhook = input.trim().replace(/^https:\/\/discordapp\.com\//, "https://discord.com/");
  return WEBHOOK.test(webhook) ? webhook : null;
}

export async function enableAlerts(steamid: string, input: string): Promise<void> {
  const webhook = parseWebhook(input);
  if (!webhook) {
    throw new Error("That isn't a Discord webhook link. It should start with https://discord.com/api/webhooks/");
  }
  const sent = await postToDiscord(webhook, {
    content: "🔔 Steam Deal Sniper alerts are on. You'll get a message here when a game on your wishlist hits its all-time low.",
  });
  if (sent !== "ok") throw new Error("Discord rejected that webhook. Was it deleted? Make a new one and try again.");

  const conn = await db();
  const { rows } = await getWishlistRows(steamid);
  await conn.batch(
    [
      {
        sql: `INSERT INTO alerts (steamid, webhook, created_at) VALUES (?, ?, ?)
              ON CONFLICT (steamid) DO UPDATE SET webhook = excluded.webhook`,
        args: [steamid, webhook, now()],
      },
      ...lows(rows).map((r) => recordSent(steamid, r)),
    ],
    "write",
  );
}

export async function disableAlerts(steamid: string): Promise<void> {
  const conn = await db();
  await conn.batch(
    [
      { sql: "DELETE FROM alerts WHERE steamid = ?", args: [steamid] },
      { sql: "DELETE FROM alerts_sent WHERE steamid = ?", args: [steamid] },
    ],
    "write",
  );
}

export type AlertRun = { users: number; done: number; alerted: number; games: number; failed: number; removed: number; deferred: number };

/** The daily job. Each user is independent: one failure doesn't stop the rest. */
export async function runDailyAlerts(): Promise<AlertRun> {
  const started = Date.now();
  const conn = await db();
  const users = await conn.execute(`
    SELECT a.steamid, a.webhook, COALESCE(u.country, 'US') AS country
    FROM alerts a LEFT JOIN users u ON u.steamid = a.steamid
    ORDER BY COALESCE(a.last_run_at, 0)`);
  const run: AlertRun = { users: users.rows.length, done: 0, alerted: 0, games: 0, failed: 0, removed: 0, deferred: 0 };

  for (const u of users.rows) {
    if (Date.now() - started > BUDGET_MS) {
      run.deferred = run.users - run.done - run.failed;
      break;
    }
    const steamid = String(u.steamid);
    try {
      await syncWishlist(steamid, { country: String(u.country) });
      const { rows } = await getWishlistRows(steamid);
      const fresh = await newLows(steamid, rows);
      if (fresh.length > 0) {
        const sent = await sendLows(String(u.webhook), fresh);
        if (sent === "gone") {
          // The webhook was deleted in Discord: stop trying.
          await disableAlerts(steamid);
          run.removed++;
          continue;
        }
        await conn.batch(fresh.map((r) => recordSent(steamid, r)), "write");
        run.alerted++;
        run.games += fresh.length;
      }
      await conn.execute({ sql: "UPDATE alerts SET last_run_at = ? WHERE steamid = ?", args: [now(), steamid] });
      run.done++;
    } catch (e) {
      console.error(`alerts: ${steamid} failed:`, (e as Error).message);
      run.failed++;
    }
  }
  return run;
}

const lows = (rows: WishlistRow[]) =>
  rows.filter((r) => r.itadId && r.currency && r.priceCents !== null && (r.status === "atl" || r.status === "free"));

/** Lows this user hasn't been told about: new, cheaper than last time, or not mentioned in a month. */
async function newLows(steamid: string, rows: WishlistRow[]): Promise<WishlistRow[]> {
  const candidates = lows(rows);
  if (candidates.length === 0) return [];
  const conn = await db();
  const res = await conn.execute({
    sql: "SELECT itad_id, currency, price_cents, sent_at FROM alerts_sent WHERE steamid = ?",
    args: [steamid],
  });
  const sent = new Map(
    res.rows.map((r) => [
      String(r.itad_id),
      { currency: String(r.currency), priceCents: Number(r.price_cents), sentAt: Number(r.sent_at) },
    ]),
  );
  const t = now();
  return candidates.filter((r) => shouldAlert(r, sent.get(r.itadId!), t));
}

export type SentAlert = { currency: string; priceCents: number; sentAt: number };

/** Whether a low is worth a message, given the last one sent for that game (if any). */
export function shouldAlert(
  low: { currency: string | null; priceCents: number | null },
  prev: SentAlert | undefined,
  nowSecs: number,
): boolean {
  return (
    !prev ||
    prev.currency !== low.currency ||
    low.priceCents! < prev.priceCents ||
    nowSecs - prev.sentAt >= REMIND_SECS
  );
}

const recordSent = (steamid: string, r: WishlistRow) => ({
  sql: `INSERT INTO alerts_sent (steamid, itad_id, currency, price_cents, sent_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (steamid, itad_id) DO UPDATE SET currency = excluded.currency,
          price_cents = excluded.price_cents, sent_at = excluded.sent_at`,
  args: [steamid, r.itadId!, r.currency!, r.priceCents!, now()],
});

/** One message per 10 games (Discord's embed limit). */
async function sendLows(webhook: string, games: WishlistRow[]): Promise<"ok" | "gone"> {
  for (let i = 0; i < games.length; i += 10) {
    const batch = games.slice(i, i + 10);
    const sent = await postToDiscord(webhook, {
      content:
        i > 0
          ? undefined
          : games.length === 1
            ? "🔥 A game on your wishlist just hit its all-time low:"
            : `🔥 ${games.length} games on your wishlist just hit their all-time low:`,
      embeds: batch.map((r) => ({
        title: r.title,
        url: r.url ?? undefined,
        color: r.status === "free" ? 0x10b981 : 0xf97316,
        description:
          r.status === "free"
            ? `🎁 **Free** on ${r.shop}`
            : `**${money(r.priceCents!, r.currency!)}** on ${r.shop} · -${r.cut}% (was ${money(r.regularCents!, r.currency!)})`,
        thumbnail: { url: r.image },
      })),
    });
    if (sent === "gone") return "gone";
    if (sent !== "ok") throw new Error(`Discord answered ${sent}`);
  }
  return "ok";
}

async function postToDiscord(webhook: string, payload: object): Promise<"ok" | "gone" | number> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Game titles come from Steam: never let one ping @everyone.
      body: JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (res.ok) return "ok";
    if (res.status === 404 || res.status === 401) return "gone";
    if (res.status === 429 && attempt < 2) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((r) => setTimeout(r, Math.min(10, body.retry_after ?? 2) * 1000));
      continue;
    }
    return res.status;
  }
}
