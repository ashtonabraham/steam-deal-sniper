# Steam Deal Sniper

Watches your Steam wishlist across ~30 stores and flags any game at or near its all-time low price.

Sign in with Steam (or paste a profile link), and Steam Deal Sniper imports your wishlist, finds the cheapest current price for every game across Steam, GOG, Fanatical, Humble, Green Man Gaming and more, and sorts the list so the best deals come first: 🎁 free, 🔥 at the all-time low, near the low (within 15%), then everything else on sale.

## Making few API calls

The point of the project is to stay fast and cheap on API calls as the wishlist grows:

- **Batching.** Prices come from IsThereAnyDeal's batch endpoint, 200 games per request, so a 500-game wishlist needs 3 price requests, not 500.
- **Caching what never changes.** Game names, art and the Steam → IsThereAnyDeal ID mapping are fetched once and stored. Games IsThereAnyDeal doesn't know are re-checked weekly.
- **Caching what changes slowly.** Prices are re-checked at most every 6 hours unless you force a reload.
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

You need a free IsThereAnyDeal API key from [isthereanydeal.com/apps](https://isthereanydeal.com/apps/my/) and a random `SESSION_SECRET` (`openssl rand -base64 32`). Your Steam profile's **Game details** must be public for the wishlist to be readable.
