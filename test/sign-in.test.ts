import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { steamLoginUrl, verifySteamLogin } from "@/lib/steam-login";
import { fakeWeb } from "./fake-web";

const ORIGIN = "https://steam-deal-sniper.vercel.app";
const STEAM = "https://steamcommunity.com/openid/login";
const STEAMID = "76561198000000001";

/** What Steam sends back to the callback after a successful sign-in. */
function assertion(overrides: Record<string, string> = {}) {
  return new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "id_res",
    "openid.op_endpoint": STEAM,
    "openid.claimed_id": `https://steamcommunity.com/openid/id/${STEAMID}`,
    "openid.identity": `https://steamcommunity.com/openid/id/${STEAMID}`,
    "openid.return_to": `${ORIGIN}/auth/steam/callback`,
    "openid.response_nonce": "2026-12-10T00:00:00Zabc",
    "openid.assoc_handle": "1234567890",
    "openid.signed": "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
    "openid.sig": "c2lnbmF0dXJl",
    ...overrides,
  });
}

const steamSays = (valid: boolean) => () => new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${valid}\n`);

afterEach(() => vi.unstubAllGlobals());

describe("steamLoginUrl", () => {
  it("sends Steam back to this site's callback", () => {
    const url = new URL(steamLoginUrl(ORIGIN));
    expect(url.origin + url.pathname).toBe(STEAM);
    expect(url.searchParams.get("openid.return_to")).toBe(`${ORIGIN}/auth/steam/callback`);
    expect(url.searchParams.get("openid.realm")).toBe(ORIGIN);
    expect(url.searchParams.get("openid.mode")).toBe("checkid_setup");
  });
});

describe("verifySteamLogin", () => {
  it("returns the SteamID when Steam confirms the signature", async () => {
    const web = fakeWeb({ [STEAM]: steamSays(true) });
    expect(await verifySteamLogin(assertion(), ORIGIN)).toBe(STEAMID);
    // Asked with GET (Steam stalls on POST), as check_authentication.
    expect(web.calls).toHaveLength(1);
    expect(web.calls[0].method).toBe("GET");
    expect(web.calls[0].url.searchParams.get("openid.mode")).toBe("check_authentication");
    expect(web.calls[0].url.searchParams.get("openid.sig")).toBe("c2lnbmF0dXJl");
  });

  it("returns null when Steam says the signature is invalid", async () => {
    fakeWeb({ [STEAM]: steamSays(false) });
    expect(await verifySteamLogin(assertion(), ORIGIN)).toBeNull();
  });

  // These are rejected before asking Steam at all.
  it.each([
    ["a cancelled sign-in", { "openid.mode": "cancel" }],
    ["an assertion meant for another site", { "openid.return_to": "https://evil.example/auth/steam/callback" }],
    ["an assertion from another provider", { "openid.op_endpoint": "https://evil.example/openid/login" }],
    ["a claimed ID that isn't a Steam one", { "openid.claimed_id": "https://evil.example/openid/id/76561198000000001" }],
    ["a malformed SteamID", { "openid.claimed_id": "https://steamcommunity.com/openid/id/123" }],
    ["identity and claimed ID that disagree", { "openid.identity": "https://steamcommunity.com/openid/id/76561198000000002" }],
  ])("refuses %s without asking Steam", async (_, overrides) => {
    const web = fakeWeb({ [STEAM]: steamSays(true) });
    expect(await verifySteamLogin(assertion(overrides), ORIGIN)).toBeNull();
    expect(web.calls).toHaveLength(0);
  });

  it("tries once more if Steam doesn't answer the first time", async () => {
    let n = 0;
    fakeWeb({ [STEAM]: () => (n++ === 0 ? Promise.reject(new Error("timeout")) : steamSays(true)()) });
    expect(await verifySteamLogin(assertion(), ORIGIN)).toBe(STEAMID);
    expect(n).toBe(2);
  });

  it("gives up (null, not an exception) if Steam never answers", async () => {
    const web = fakeWeb({ [STEAM]: () => Promise.reject(new Error("timeout")) });
    expect(await verifySteamLogin(assertion(), ORIGIN)).toBeNull();
    expect(web.calls).toHaveLength(2);
  });
});

describe("session cookie", () => {
  let jar: Map<string, string>;
  beforeEach(() => {
    jar = new Map();
    vi.doMock("next/headers", () => ({
      cookies: async () => ({
        get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
        delete: (name: string) => jar.delete(name),
      }),
    }));
  });
  afterEach(() => vi.doUnmock("next/headers"));
  const session = () => import("@/lib/session");

  it("round-trips a Steam sign-in as verified", async () => {
    const { getSession, sessionCookie } = await session();
    const c = sessionCookie(STEAMID, { verified: true });
    expect(c).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    jar.set(c.name, c.value);
    expect(await getSession()).toEqual({ steamid: STEAMID, verified: true });
  });

  it("round-trips a profile-link session as not verified", async () => {
    const { getSession, sessionCookie } = await session();
    const c = sessionCookie(STEAMID, { verified: false });
    jar.set(c.name, c.value);
    expect(await getSession()).toEqual({ steamid: STEAMID, verified: false });
  });

  it("rejects a cookie edited to another SteamID", async () => {
    const { getSession, sessionCookie } = await session();
    const c = sessionCookie(STEAMID, { verified: true });
    jar.set(c.name, c.value.replace(STEAMID, "76561198000000002"));
    expect(await getSession()).toBeNull();
  });

  it("rejects a profile-link cookie upgraded to a Steam sign-in", async () => {
    const { getSession, sessionCookie } = await session();
    const c = sessionCookie(STEAMID, { verified: false });
    jar.set(c.name, c.value.replace(".profile.", ".steam."));
    expect(await getSession()).toBeNull();
  });

  it.each(["", "garbage", `${STEAMID}.steam`, `${STEAMID}.admin.sig`, `123.steam.sig`])(
    "rejects the malformed cookie %j",
    async (value) => {
      const { getSession } = await session();
      jar.set("session", value);
      expect(await getSession()).toBeNull();
    },
  );

  it("is signed with SESSION_SECRET: another secret's cookie is rejected", async () => {
    const { sessionCookie } = await session();
    const c = sessionCookie(STEAMID, { verified: true });
    vi.stubEnv("SESSION_SECRET", "a-different-secret");
    try {
      const { getSession } = await session();
      jar.set(c.name, c.value);
      expect(await getSession()).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
