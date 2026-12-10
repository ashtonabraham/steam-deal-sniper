import { describe, expect, it } from "vitest";
import { dealStatus } from "@/lib/queries";
import { formatMoney } from "@/lib/money";

describe("dealStatus", () => {
  it("is 'none' with no price", () => expect(dealStatus(null, 0, null)).toBe("none"));
  it("is 'free' at zero, even with no history", () => expect(dealStatus(0, 100, null)).toBe("free"));
  it("is 'atl' at or below the all-time low", () => {
    expect(dealStatus(999, 50, 999)).toBe("atl");
    expect(dealStatus(899, 55, 999)).toBe("atl");
  });
  it("is 'near' on sale within 15% of the low", () => {
    expect(dealStatus(1149, 40, 1000)).toBe("near");
    expect(dealStatus(1150, 40, 1000)).toBe("near");
  });
  it("is 'sale' when discounted but more than 15% above the low", () => expect(dealStatus(1151, 40, 1000)).toBe("sale"));
  it("is never 'near' at full price, however close to the low", () => expect(dealStatus(1100, 0, 1000)).toBe("full"));
  it("is 'sale' when discounted with no history", () => expect(dealStatus(500, 50, null)).toBe("sale"));
});

describe("formatMoney", () => {
  it("formats cents", () => expect(formatMoney(1499, "USD")).toBe("$14.99"));
  it("formats pounds and euros", () => {
    expect(formatMoney(1500, "GBP")).toBe("£15.00");
    expect(formatMoney(1399, "EUR")).toBe("€13.99");
  });
  it("treats yen and won as whole units (no minor unit)", () => {
    expect(formatMoney(1480, "JPY")).toBe("¥1,480");
    expect(formatMoney(15551, "KRW")).toBe("₩15,551");
  });
  it("divides rupees by 100 (ITAD's amountInt is in paise)", () => expect(formatMoney(47900, "INR")).toBe("₹479.00"));
  it("says Free at zero, and a dash with nothing to show", () => {
    expect(formatMoney(0, "USD")).toBe("Free");
    expect(formatMoney(null, "USD")).toBe("—");
    expect(formatMoney(100, null)).toBe("—");
  });
});
