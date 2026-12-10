import { ApiStats, chunk, fetchJson } from "./http";

export type WishlistItem = { appid: number; priority: number; dateAdded: number };
export type AppInfo = { title: string; image: string };

const STEAM_API = "https://api.steampowered.com";
const ASSET_CDN = "https://shared.cloudflare.steamstatic.com/store_item_assets/";

/**
 * Turns what the user pasted into a SteamID64. A SteamID64 or a
 * /profiles/<id> URL needs no network call. A custom name (/id/<name>) has to
 * be looked up on steamcommunity.com, which some networks block, so that
 * lookup fails fast with a hint instead of hanging.
 */
export async function resolveSteamId(input: string, stats: ApiStats): Promise<string> {
  const raw = input.trim().replace(/\/+$/, "");
  const fromUrl = raw.match(/steamcommunity\.com\/(profiles|id)\/([^/?#]+)/);
  const [kind, value] = fromUrl ? [fromUrl[1], fromUrl[2]] : [/^\d+$/.test(raw) ? "profiles" : "id", raw];

  if (kind === "profiles") {
    // SteamID64s are 17 digits and all start with 7656119.
    if (!/^7656119\d{10}$/.test(value)) throw new Error(`"${value}" isn't a SteamID64 (they're 17 digits starting with 7656119).`);
    return value;
  }
  if (!value) throw new Error("Paste a profile link or SteamID64.");

  const hint = `Paste your SteamID64 instead: it's the "Steam ID" number at store.steampowered.com/account.`;
  stats.count("steam-community");
  let xml: string;
  try {
    const res = await fetch(`https://steamcommunity.com/id/${encodeURIComponent(value)}/?xml=1`, {
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    xml = await res.text();
  } catch {
    throw new Error(`Couldn't reach steamcommunity.com to look up "${value}". ${hint}`);
  }
  const id = xml.match(/<steamID64>(\d{17})<\/steamID64>/)?.[1];
  if (!id) throw new Error(`Couldn't find a Steam profile named "${value}". ${hint}`);
  return id;
}

export type Profile = { name: string; avatar: string };

/**
 * Display name and avatar from the public profile page's XML (no API key
 * needed). Returns null rather than failing: it's only decoration.
 */
export async function getProfile(steamid: string, stats: ApiStats): Promise<Profile | null> {
  stats.count("steam-community");
  try {
    const res = await fetch(`https://steamcommunity.com/profiles/${steamid}/?xml=1`, {
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    const xml = await res.text();
    const field = (tag: string) => xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([^\\]]*)\\]\\]></${tag}>`))?.[1]?.trim();
    const avatar = field("avatarFull") ?? field("avatarMedium");
    if (!avatar?.startsWith("https://")) return null;
    return { name: field("steamID") || "Steam user", avatar };
  } catch {
    return null;
  }
}

export async function getWishlist(steamid: string, stats: ApiStats): Promise<WishlistItem[]> {
  type Res = { response: { items?: { appid: number; priority: number; date_added: number }[] } };
  const data = await fetchJson<Res>(
    "steam-wishlist",
    `${STEAM_API}/IWishlistService/GetWishlist/v1/?steamid=${steamid}`,
    stats,
  );
  return (data.response.items ?? []).map((i) => ({
    appid: i.appid,
    priority: i.priority,
    dateAdded: i.date_added,
  }));
}

/** Names + header art for many apps, 100 per request. */
export async function getAppInfo(appids: number[], stats: ApiStats): Promise<Map<number, AppInfo>> {
  type Item = { appid?: number; id: number; name?: string; assets?: { asset_url_format?: string; header?: string } };
  type Res = { response: { store_items?: Item[] } };

  const out = new Map<number, AppInfo>();
  for (const ids of chunk(appids, 100)) {
    const input = {
      ids: ids.map((appid) => ({ appid })),
      context: { language: "english", country_code: "US" },
      data_request: { include_assets: true },
    };
    const data = await fetchJson<Res>(
      "steam-store",
      `${STEAM_API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`,
      stats,
    );
    for (const item of data.response.store_items ?? []) {
      const appid = item.appid ?? item.id;
      const fmt = item.assets?.asset_url_format;
      const header = item.assets?.header;
      out.set(appid, {
        title: item.name ?? `App ${appid}`,
        image: fmt && header ? ASSET_CDN + fmt.replace("${FILENAME}", header) : fallbackImage(appid),
      });
    }
  }
  return out;
}

export const fallbackImage = (appid: number) => `${ASSET_CDN}steam/apps/${appid}/header.jpg`;
