import { ApiStats } from "./http";

// ITAD deal links (itad.link/...) bounce through affiliate trackers such as
// awin1.com and sjv.io before reaching the store. Ad blockers often kill
// those hops, leaving a blank page, so we follow the chain once on the server
// and link straight to the store. Results are cached per ITAD link.

const MAX_HOPS = 10;
const CONCURRENCY = 4;
// Some trackers reject requests without a browser-ish user agent.
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";

// Hosts that are only ever redirect hops. If a chain stops on one of these
// (a JavaScript redirect we can't follow), we haven't reached the store.
const TRACKER_HOSTS = /(^|\.)(itad\.link|isthereanydeal\.com|awin1\.com|sjv\.io|ojrq\.net|pxf\.io|anrdoezrs\.net|dpbolvw\.net|kqzyfj\.com|jdoqocy\.com|tkqlhce\.com|linksynergy\.com|impact\.com|prf\.hn|go2cloud\.org)$/i;

// Tracking parameters the affiliate hops append to the store URL.
const TRACKING_PARAM = /^(utm_.*|awc|sv1|sv_campaign_id|irclickid|irgwc|afsrc|clickref|cjevent|ranmid|raneaid|ransiteid|siteid|partner|affiliate|aff_.*|gclid|fbclid)$/i;

function clean(url: string): string {
  const u = new URL(url);
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) u.searchParams.delete(key);
  }
  return u.toString();
}

/** Follows redirects hop by hop. Returns the store URL, or null if we never got past the trackers. */
export async function resolveStoreUrl(itadUrl: string, stats: ApiStats): Promise<string | null> {
  let url = itadUrl;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    stats.count("store-link");
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    // We only need the headers, so don't download the page.
    await res.body?.cancel();

    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString();
      continue;
    }
    // Not a redirect: either we're on the store (any status, including
    // bot-protection 403s, which still tell us the address) or stuck on a tracker.
    return TRACKER_HOSTS.test(new URL(url).hostname) ? null : clean(url);
  }
  return null;
}

/** Resolves many links a few at a time. A failure resolves to null instead of failing the sync. */
export async function resolveStoreUrls(itadUrls: string[], stats: ApiStats): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const queue = [...itadUrls];
  const worker = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      out.set(url, await resolveStoreUrl(url, stats).catch(() => null));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return out;
}
