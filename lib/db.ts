import { createClient, type Client } from "@libsql/client";

// Survive Next.js dev hot-reloads without opening a new connection each time.
const g = globalThis as unknown as { __db?: Client; __schema?: Promise<void> };

const SCHEMA = `
-- Static per-game data. Fetched once and cached forever; only an unmatched
-- ITAD id (itad_id NULL) gets re-checked, after MAP_RETRY_SECS.
CREATE TABLE IF NOT EXISTS games (
  appid            INTEGER PRIMARY KEY,
  title            TEXT    NOT NULL,
  image            TEXT    NOT NULL,
  itad_id          TEXT,
  mapped_at        INTEGER NOT NULL,
  price_checked_at INTEGER  -- unused since prices went per-country (see price_checks)
);

CREATE TABLE IF NOT EXISTS wishlist (
  steamid  TEXT    NOT NULL,
  appid    INTEGER NOT NULL,
  priority INTEGER NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (steamid, appid)
);

-- Prices depend on the visitor's country: different stores, prices and
-- currency. Amounts are integers in the currency's minor unit (cents for USD,
-- whole yen for JPY), as ITAD's amountInt. Only written when something
-- changes, so a week of unchanged prices is one row, not 7. (This replaced
-- the US-only price_points table, which is no longer read.)
CREATE TABLE IF NOT EXISTS prices (
  itad_id       TEXT    NOT NULL,
  country       TEXT    NOT NULL,
  taken_at      INTEGER NOT NULL,
  currency      TEXT    NOT NULL,
  price_cents   INTEGER NOT NULL,
  regular_cents INTEGER NOT NULL,
  cut           INTEGER NOT NULL,
  shop          TEXT    NOT NULL,
  url           TEXT    NOT NULL,
  low_all_cents INTEGER,
  low_y1_cents  INTEGER,
  low_m3_cents  INTEGER,
  PRIMARY KEY (itad_id, country, taken_at)
);

-- When each game was last priced for each country.
CREATE TABLE IF NOT EXISTS price_checks (
  itad_id    TEXT    NOT NULL,
  country    TEXT    NOT NULL,
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (itad_id, country)
);

-- Subscriptions a game is included in (Game Pass, EA Play, ...), refreshed
-- with its prices. JSON array of {name, leaving}; no row means none.
CREATE TABLE IF NOT EXISTS subs (
  itad_id TEXT NOT NULL,
  country TEXT NOT NULL,
  subs    TEXT NOT NULL,
  PRIMARY KEY (itad_id, country)
);

-- The country each user's prices are shown for: the one they last synced from.
CREATE TABLE IF NOT EXISTS users (
  steamid TEXT PRIMARY KEY,
  country TEXT NOT NULL
);

-- Steam display name and avatar for the account button, refreshed daily.
CREATE TABLE IF NOT EXISTS profiles (
  steamid    TEXT    PRIMARY KEY,
  name       TEXT    NOT NULL,
  avatar     TEXT    NOT NULL,
  checked_at INTEGER NOT NULL
);

-- Daily Discord alerts. One webhook per user; only users signed in through
-- Steam can set one. last_run_at orders the daily job so anyone skipped for
-- time goes first next day.
CREATE TABLE IF NOT EXISTS alerts (
  steamid     TEXT    PRIMARY KEY,
  webhook     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  last_run_at INTEGER
);

-- The low each user was last told about, per game, so the same low isn't
-- announced every day. Amounts in the currency's minor unit.
CREATE TABLE IF NOT EXISTS alerts_sent (
  steamid     TEXT    NOT NULL,
  itad_id     TEXT    NOT NULL,
  currency    TEXT    NOT NULL,
  price_cents INTEGER NOT NULL,
  sent_at     INTEGER NOT NULL,
  PRIMARY KEY (steamid, itad_id)
);

-- ITAD deal link → the store page it ends up on, resolved once. store_url is
-- NULL when the chain dead-ended on a tracker; those retry after a week.
CREATE TABLE IF NOT EXISTS store_links (
  itad_url    TEXT    PRIMARY KEY,
  store_url   TEXT,
  resolved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS syncs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  steamid    TEXT    NOT NULL,
  ran_at     INTEGER NOT NULL,
  ms         INTEGER NOT NULL,
  requests   INTEGER NOT NULL,
  retries    INTEGER NOT NULL,
  by_api     TEXT    NOT NULL,
  wishlist   INTEGER NOT NULL,
  new_games  INTEGER NOT NULL,
  priced     INTEGER NOT NULL,
  skipped    INTEGER NOT NULL,
  changed    INTEGER NOT NULL
);
`;

// Locally: a SQLite file. Online: Turso. TURSO_* are the names Vercel's Turso
// integration sets; DATABASE_* are for setting them by hand.
function connection() {
  const url = process.env.DATABASE_URL ?? process.env.TURSO_DATABASE_URL;
  const authToken = process.env.DATABASE_AUTH_TOKEN ?? process.env.TURSO_AUTH_TOKEN;
  if (!url && process.env.VERCEL) {
    // Vercel's disk is read-only and wiped between requests, so a file
    // database would silently lose everything.
    throw new Error("No database configured: set DATABASE_URL and DATABASE_AUTH_TOKEN to your Turso database.");
  }
  return { url: url ?? "file:sniper.db", authToken };
}

export async function db(): Promise<Client> {
  g.__db ??= createClient(connection());
  g.__schema ??= g.__db.executeMultiple(SCHEMA);
  await g.__schema;
  return g.__db;
}
