// A stand-in for every outside service the app calls (Steam, IsThereAnyDeal,
// store links, Discord), so tests run offline and can say exactly what each
// service answers. Unexpected requests fail the test.

import { vi } from "vitest";

export type Call = { url: URL; method: string; body: string | undefined };
type Handler = (call: Call) => Response | Promise<Response>;

export function fakeWeb(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: Call = { url, method: init?.method ?? "GET", body: init?.body === undefined ? undefined : String(init.body) };
    calls.push(call);
    const key = Object.keys(routes)
      .filter((k) => `${url.origin}${url.pathname}`.startsWith(k))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) throw new Error(`unexpected request: ${call.method} ${url}`);
    return routes[key](call);
  });
  vi.stubGlobal("fetch", fetch);
  return { calls, fetch, to: (prefix: string) => calls.filter((c) => c.url.toString().startsWith(prefix)) };
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

export const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
