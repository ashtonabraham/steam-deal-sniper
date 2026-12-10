import { describe, expect, it } from "vitest";
import { parseWebhook, shouldAlert } from "@/lib/alerts";

const ID = "123456789012345678";
const TOKEN = "abcdefghijklmnopqrstuvwxyz_ABC-123";

describe("parseWebhook", () => {
  it.each([
    `https://discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://ptb.discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://canary.discord.com/api/webhooks/${ID}/${TOKEN}`,
  ])("accepts %s", (url) => expect(parseWebhook(url)).toBe(url));

  it("trims whitespace and rewrites the old discordapp.com domain", () => {
    expect(parseWebhook(`  https://discordapp.com/api/webhooks/${ID}/${TOKEN}\n`)).toBe(
      `https://discord.com/api/webhooks/${ID}/${TOKEN}`,
    );
  });

  // The server posts to whatever is saved, so anything but a Discord webhook
  // must be refused: other hosts, look-alikes, and other Discord endpoints.
  it.each([
    ["plain http", `http://discord.com/api/webhooks/${ID}/${TOKEN}`],
    ["another site", `https://example.com/api/webhooks/${ID}/${TOKEN}`],
    ["a look-alike host", `https://discord.com.evil.example/api/webhooks/${ID}/${TOKEN}`],
    ["a subdomain trick", `https://evil.discord.com/api/webhooks/${ID}/${TOKEN}`],
    ["credentials in the URL", `https://user@discord.com/api/webhooks/${ID}/${TOKEN}`],
    ["an extra path", `https://discord.com/api/webhooks/${ID}/${TOKEN}/slack`],
    ["a query string", `https://discord.com/api/webhooks/${ID}/${TOKEN}?wait=true`],
    ["a missing token", `https://discord.com/api/webhooks/${ID}/`],
    ["a non-numeric id", `https://discord.com/api/webhooks/abc/${TOKEN}`],
    ["another Discord endpoint", `https://discord.com/api/channels/${ID}/messages`],
    ["not a URL", "my webhook"],
    ["nothing", ""],
  ])("refuses %s", (_, url) => expect(parseWebhook(url)).toBeNull());
});

describe("shouldAlert", () => {
  const DAY = 24 * 60 * 60;
  const now = 1_000 * DAY;
  const low = { currency: "USD", priceCents: 999 };

  it("alerts on a game never alerted before", () => expect(shouldAlert(low, undefined, now)).toBe(true));
  it("stays quiet about the same low", () =>
    expect(shouldAlert(low, { currency: "USD", priceCents: 999, sentAt: now - DAY }, now)).toBe(false));
  it("stays quiet if the price went up but is still the low", () =>
    expect(shouldAlert(low, { currency: "USD", priceCents: 899, sentAt: now - DAY }, now)).toBe(false));
  it("alerts when the low drops further", () =>
    expect(shouldAlert(low, { currency: "USD", priceCents: 1099, sentAt: now - DAY }, now)).toBe(true));
  it("alerts when the currency changed (the user moved country)", () =>
    expect(shouldAlert(low, { currency: "GBP", priceCents: 999, sentAt: now - DAY }, now)).toBe(true));
  it("reminds after 30 days", () => {
    expect(shouldAlert(low, { currency: "USD", priceCents: 999, sentAt: now - 29 * DAY }, now)).toBe(false);
    expect(shouldAlert(low, { currency: "USD", priceCents: 999, sentAt: now - 30 * DAY }, now)).toBe(true);
  });
});
