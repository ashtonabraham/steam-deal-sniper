import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiStats, chunk, fetchJson } from "@/lib/http";
import { resolveStoreUrl, resolveStoreUrls } from "@/lib/links";
import { getProfile, resolveSteamId } from "@/lib/steam";
import { fakeWeb, json, redirect } from "./fake-web";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("resolveSteamId", () => {
  it("takes a SteamID64 or /profiles/ link without any request", async () => {
    const web = fakeWeb({});
    expect(await resolveSteamId("76561198000000001", new ApiStats())).toBe("76561198000000001");
    expect(await resolveSteamId("https://steamcommunity.com/profiles/76561198000000001/", new ApiStats())).toBe(
      "76561198000000001",
    );
    expect(web.calls).toHaveLength(0);
  });

  it("rejects numbers that aren't SteamID64s", async () => {
    await expect(resolveSteamId("12345", new ApiStats())).rejects.toThrow(/isn't a SteamID64/);
    await expect(resolveSteamId("https://steamcommunity.com/profiles/123/", new ApiStats())).rejects.toThrow(/isn't a SteamID64/);
  });

  it("looks up a custom profile name", async () => {
    fakeWeb({
      "https://steamcommunity.com/id/gabelogannewell": () =>
        new Response("<profile><steamID64>76561197960287930</steamID64></profile>"),
    });
    expect(await resolveSteamId("https://steamcommunity.com/id/gabelogannewell", new ApiStats())).toBe("76561197960287930");
  });

  it("explains what to paste when a name isn't found or Steam can't be reached", async () => {
    fakeWeb({ "https://steamcommunity.com/id/nobody": () => new Response("<response><error>not found</error></response>") });
    await expect(resolveSteamId("nobody", new ApiStats())).rejects.toThrow(/Couldn't find.*SteamID64 instead/);
    fakeWeb({ "https://steamcommunity.com/id/": () => Promise.reject(new Error("blocked")) });
    await expect(resolveSteamId("someone", new ApiStats())).rejects.toThrow(/Couldn't reach steamcommunity\.com/);
  });
});

describe("getProfile", () => {
  const xml = `<profile><steamID><![CDATA[ah jr]]></steamID>
    <avatarMedium><![CDATA[https://avatars.fastly.steamstatic.com/x_medium.jpg]]></avatarMedium>
    <avatarFull><![CDATA[https://avatars.fastly.steamstatic.com/x_full.jpg]]></avatarFull></profile>`;

  it("reads the name and full-size avatar", async () => {
    fakeWeb({ "https://steamcommunity.com/profiles/": () => new Response(xml) });
    expect(await getProfile("76561198000000001", new ApiStats())).toEqual({
      name: "ah jr",
      avatar: "https://avatars.fastly.steamstatic.com/x_full.jpg",
    });
  });

  it("returns null instead of failing when Steam is down or the avatar isn't https", async () => {
    fakeWeb({ "https://steamcommunity.com/profiles/": () => Promise.reject(new Error("down")) });
    expect(await getProfile("76561198000000001", new ApiStats())).toBeNull();
    fakeWeb({ "https://steamcommunity.com/profiles/": () => new Response(xml.replaceAll("https://", "javascript://")) });
    expect(await getProfile("76561198000000001", new ApiStats())).toBeNull();
  });
});

describe("resolveStoreUrl", () => {
  it("follows the affiliate chain to the store and strips tracking parameters", async () => {
    fakeWeb({
      "https://itad.link/abc": () => redirect("https://www.awin1.com/cread.php?id=1"),
      "https://www.awin1.com/cread.php": () => redirect("https://www.gog.com/en/game/hades?utm_source=itad&awc=123&pp=1"),
      "https://www.gog.com/en/game/hades": () => new Response("ok"),
    });
    expect(await resolveStoreUrl("https://itad.link/abc", new ApiStats())).toBe("https://www.gog.com/en/game/hades?pp=1");
  });

  it("returns null when the chain stops on a tracker", async () => {
    fakeWeb({ "https://itad.link/abc": () => new Response("<script>location='...'</script>") });
    expect(await resolveStoreUrl("https://itad.link/abc", new ApiStats())).toBeNull();
  });

  it("gives up on endless redirects", async () => {
    fakeWeb({ "https://store.example/loop": () => redirect("https://store.example/loop") });
    expect(await resolveStoreUrl("https://store.example/loop", new ApiStats())).toBeNull();
  });

  it("turns a failed link into null without failing the rest", async () => {
    fakeWeb({
      "https://itad.link/good": () => redirect("https://store.steampowered.com/app/10/"),
      "https://store.steampowered.com/app/10/": () => new Response("ok"),
      "https://itad.link/bad": () => Promise.reject(new Error("blocked by ad blocker")),
    });
    const out = await resolveStoreUrls(["https://itad.link/good", "https://itad.link/bad"], new ApiStats());
    expect(out.get("https://itad.link/good")).toBe("https://store.steampowered.com/app/10/");
    expect(out.get("https://itad.link/bad")).toBeNull();
  });
});

describe("fetchJson", () => {
  it("retries a rate limit, honoring Retry-After, and counts it", async () => {
    vi.useFakeTimers();
    let n = 0;
    fakeWeb({ "https://api.example/x": () => (n++ === 0 ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } }) : json({ ok: 1 })) });
    const stats = new ApiStats();
    const result = fetchJson("api", "https://api.example/x", stats);
    await vi.advanceTimersByTimeAsync(1999);
    expect(n).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ ok: 1 });
    expect(stats).toMatchObject({ requests: 2, retries: 1, byApi: { api: 2 } });
  });

  it("doesn't retry a client error, and says what the API answered", async () => {
    const web = fakeWeb({ "https://api.example/x": () => json({ reason_phrase: "Invalid or expired api key" }, 403) });
    await expect(fetchJson("itad", "https://api.example/x", new ApiStats())).rejects.toThrow(/itad 403: .*Invalid or expired api key/);
    expect(web.calls).toHaveLength(1);
  });

  it("stops retrying after 3 retries", async () => {
    vi.useFakeTimers();
    const web = fakeWeb({ "https://api.example/x": () => new Response("down", { status: 503 }) });
    const result = fetchJson("api", "https://api.example/x", new ApiStats());
    const failed = expect(result).rejects.toThrow(/api 503/);
    await vi.runAllTimersAsync();
    await failed;
    expect(web.calls).toHaveLength(4);
  });
});

describe("chunk", () => {
  it("splits into batches of at most n", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 200)).toEqual([]);
  });
});
