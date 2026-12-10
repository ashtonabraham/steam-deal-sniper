# Steam Deal Sniper

Watches your Steam wishlist across ~30 stores and flags any game at or near its all-time low price.

Sign in with Steam (or paste a profile link), and Steam Deal Sniper imports your wishlist, finds the cheapest current price for every game across Steam, GOG, Fanatical, Humble, Green Man Gaming and more, and sorts the list so the best deals come first: 🎁 free, 🔥 at the all-time low, near the low (within 15%), then everything else on sale.

- **Your country's prices.** Prices, stores and currency follow where you are (from Vercel's IP country header), so a visitor in the UK sees pounds and UK stores. Countries IsThereAnyDeal doesn't cover fall back to US prices.
- **Subscriptions.** Games included in Game Pass, EA Play and other subscriptions are flagged (with the date they leave, when known), since for a subscriber that beats any sale. A filter shows just those.
- **Daily Discord alerts.** Paste a Discord webhook and, once a day, the app re-syncs your wishlist and posts the games that newly hit their all-time low or went free. Each low is announced once (again only if it drops further, or after a month). Only accounts signed in through Steam can turn this on, and only real Discord webhook links are accepted.

## Making few API calls

The point of the project is to stay fast and cheap on API calls as the wishlist grows:

- **Batching.** Prices and subscriptions come from IsThereAnyDeal's batch endpoints, 200 games per request, so a 500-game wishlist needs 3 price requests, not 500.
- **Caching what never changes.** Game names, art and the Steam → IsThereAnyDeal ID mapping are fetched once and stored. Games IsThereAnyDeal doesn't know are re-checked weekly.
- **Caching what changes slowly.** Prices and subscriptions are re-checked at most every 6 hours per country; Sync uses the cache for anything newer.
- **Storing only changes.** A new price row is written only when the price actually moves, so a week at the same price is one row, not seven.
- **Retries that back off.** Rate-limited or failed requests wait (honoring `Retry-After`, otherwise exponential backoff with jitter) instead of failing the sync.
- **Per-sync accounting.** Every sync records how many requests it made to each API, shown on the dashboard. A repeat sync of a cached wishlist costs one request.

Store links are resolved server-side once per deal, skipping the affiliate redirect chain that ad blockers tend to break.

## Stack

Next.js (App Router, server actions) · TypeScript · Tailwind CSS · SQLite locally / Turso in production · Steam Web API · Steam OpenID sign-in · IsThereAnyDeal API

## Running it locally

```sh
cp .env.example .env.local   # then fill in the values
npm install
npm run dev
```

The daily alerts run as a Vercel Cron job (`vercel.json`, `app/api/cron/alerts`). Set `CRON_SECRET` in Vercel and it sends that secret with each run; the route refuses requests without it. To try it locally: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/alerts`.

You need a free IsThereAnyDeal API key from [isthereanydeal.com/apps](https://isthereanydeal.com/apps/my/) and a random `SESSION_SECRET` (`openssl rand -base64 32`). Your Steam profile's **Game details** must be public for the wishlist to be readable.
