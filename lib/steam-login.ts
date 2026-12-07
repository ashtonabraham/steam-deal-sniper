// "Sign in through Steam" uses OpenID 2.0: we send the user to Steam, Steam
// sends them back with a signed assertion of their SteamID64, and we ask
// Steam to confirm the signature. No API key, and we never see a password.

const STEAM_OPENID = "https://steamcommunity.com/openid/login";
const NS = "http://specs.openid.net/auth/2.0";
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;

export const callbackUrl = (origin: string) => `${origin}/auth/steam/callback`;

export function steamLoginUrl(origin: string): string {
  const params = new URLSearchParams({
    "openid.ns": NS,
    "openid.mode": "checkid_setup",
    "openid.return_to": callbackUrl(origin),
    "openid.realm": origin,
    "openid.identity": `${NS}/identifier_select`,
    "openid.claimed_id": `${NS}/identifier_select`,
  });
  return `${STEAM_OPENID}?${params}`;
}

/** Returns the verified SteamID64, or null if the response isn't a genuine Steam login for this site. */
export async function verifySteamLogin(query: URLSearchParams, origin: string): Promise<string | null> {
  if (query.get("openid.mode") !== "id_res") return null;
  // The assertion must be for our callback (not replayed from another site)
  // and must come from Steam's endpoint.
  if (query.get("openid.return_to") !== callbackUrl(origin)) return null;
  if (query.get("openid.op_endpoint") !== STEAM_OPENID) return null;

  const claimed = query.get("openid.claimed_id") ?? "";
  const steamid = claimed.match(CLAIMED_ID)?.[1];
  if (!steamid || query.get("openid.identity") !== claimed) return null;

  // Ask Steam whether it really signed this. It also rejects reused nonces.
  const params = new URLSearchParams();
  for (const [k, v] of query) if (k.startsWith("openid.")) params.set(k, v);
  params.set("openid.mode", "check_authentication");

  // Steam's endpoint often stalls on POST for 30s or more, while the same
  // check sent as GET answers in well under a second. Ask with GET, with a
  // short timeout, and try once more before giving up.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${STEAM_OPENID}?${params}`, {
        signal: AbortSignal.timeout(6_000),
        cache: "no-store",
      });
      const text = await res.text();
      const valid = text.split("\n").some((line) => line.trim() === "is_valid:true");
      return res.ok && valid ? steamid : null;
    } catch {
      // Timed out or the connection failed: retry.
    }
  }
  return null;
}
