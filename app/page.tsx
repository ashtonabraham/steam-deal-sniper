import Link from "next/link";
import { getSession } from "@/lib/session";
import { signOut } from "./actions";
import { AlertsForm, ProfileLinkForm, SyncButton } from "./forms";
import { ModalButton } from "./modal";
import { getAlertSettings, type AlertSettings } from "@/lib/alerts";
import {
  getLastSync,
  getProfileInfo,
  getWishlistRows,
  type DealStatus,
  type LastSync,
  type ProfileInfo,
  type WishlistRow,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

const FILTERS: { key: string; label: string; match: (r: WishlistRow) => boolean }[] = [
  { key: "all", label: "All", match: () => true },
  { key: "atl", label: "🔥 All-time low", match: (r) => r.status === "atl" || r.status === "free" },
  { key: "near", label: "Near ATL", match: (r) => ["free", "atl", "near"].includes(r.status) },
  { key: "sale", label: "On sale", match: (r) => r.status !== "full" && r.status !== "none" },
  { key: "subs", label: "🎮 In a subscription", match: (r) => r.subs.length > 0 },
];

const BADGE: Record<DealStatus, { text: string; cls: string } | null> = {
  free: { text: "🎁 Free", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40" },
  atl: { text: "🔥 All-time low", cls: "bg-orange-500/15 text-orange-300 ring-orange-500/40" },
  near: { text: "Near ATL", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/40" },
  sale: { text: "On sale", cls: "bg-sky-500/15 text-sky-300 ring-sky-500/40" },
  full: null,
  none: { text: "No price yet", cls: "bg-slate-500/15 text-slate-400 ring-slate-500/40" },
};

/** Formats an amount in the currency's minor unit (cents, or whole yen for JPY). */
function money(minor: number | null, currency: string | null): string {
  if (minor === null || currency === null) return "—";
  if (minor === 0) return "Free";
  const fmt = new Intl.NumberFormat("en", { style: "currency", currency });
  return fmt.format(minor / 10 ** (fmt.resolvedOptions().maximumFractionDigits ?? 2));
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });

const ERRORS: Record<string, string> = {
  login: "Steam sign-in didn't go through. Please try again.",
  sync: "You're signed in, but importing your wishlist failed. Try Sync in a minute.",
};

export default async function Home({ searchParams }: { searchParams: Promise<{ filter?: string; error?: string }> }) {
  const session = await getSession();
  const steamid = session?.steamid;
  const { filter = "all", error } = await searchParams;
  const errorText = error ? ERRORS[error] : undefined;

  if (!steamid) {
    return (
      <main className="mx-auto max-w-xl px-4 py-24">
        <h1 className="mb-2 text-3xl font-bold">Steam Deal Sniper</h1>
        <p className="mb-8 text-slate-400">
          Watches your Steam wishlist across ~30 stores and flags anything at or near its all-time low.
        </p>
        {/* A plain <a>, not <Link>: this leaves the app for Steam's login page. */}
        <a
          href="/auth/steam"
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 font-medium hover:bg-sky-500"
        >
          Sign in with Steam
        </a>
        <p className="mt-3 text-xs text-slate-500">
          You sign in on steamcommunity.com. Steam Deal Sniper only receives your public Steam ID, never your password. Not affiliated with Valve or Steam.
        </p>
        {errorText && <p className="mt-4 text-sm text-rose-400">{errorText}</p>}

        <details className="mt-10 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3" open={error === "login"}>
          <summary className="cursor-pointer text-sm text-slate-300">
            Steam sign-in won&apos;t load? Use your profile link instead
          </summary>
          <p className="mb-4 mt-2 text-xs text-slate-500">
            Some school and work networks block steamcommunity.com, where Steam sign-in happens. This shows your
            public wishlist without signing in.
          </p>
          <ProfileLinkForm />
        </details>
      </main>
    );
  }

  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const [{ country, rows }, lastSync, alerts, profile] = await Promise.all([
    getWishlistRows(steamid),
    getLastSync(steamid),
    getAlertSettings(steamid),
    getProfileInfo(steamid),
  ]);
  const verified = session!.verified;
  const shown = rows.filter(active.match);
  const count = (key: string) => rows.filter(FILTERS.find((f) => f.key === key)!.match).length;
  const currency = rows.find((r) => r.currency)?.currency;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Steam Deal Sniper</h1>
          <div className="text-sm text-slate-400">
            {rows.length} wishlisted games · prices for {countryName(country)}
            {currency ? ` (${currency})` : ""}
          </div>
        </div>
        <div className="flex items-start gap-2">
          <SyncButton />
          <ModalButton
            label={alerts ? "Alerts (on)" : "Alerts"}
            title="Daily Discord alerts"
            buttonClass="relative flex size-9 items-center justify-center rounded-lg border border-slate-700 hover:border-slate-500"
            button={
              <>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-4">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {alerts && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-emerald-400" />}
              </>
            }
          >
            <AlertsPanel settings={alerts} verified={verified} />
          </ModalButton>
          <ModalButton
            label="Account"
            title="Account"
            buttonClass="size-9 overflow-hidden rounded-full ring-2 ring-slate-700 hover:ring-slate-500"
            button={<Avatar profile={profile} />}
          >
            <AccountPanel steamid={steamid} profile={profile} verified={verified} />
          </ModalButton>
        </div>
      </header>

      {errorText && <p className="mb-6 text-sm text-rose-400">{errorText}</p>}

      {rows.length === 0 && (
        <p className="mb-6 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-sm text-slate-400">
          Your wishlist came back empty. If it isn&apos;t, Steam is hiding it: go to Profile → Edit Profile → Privacy
          Settings, set <b className="text-slate-200">Game details</b> to Public, then hit Sync.
        </p>
      )}

      {lastSync && <SyncStats s={lastSync} />}


      <nav className="mb-6 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "all" ? "/" : `/?filter=${f.key}`}
            className={`rounded-full px-3 py-1 text-sm ring-1 ${
              f.key === active.key ? "bg-slate-100 text-slate-900 ring-slate-100" : "ring-slate-700 hover:ring-slate-500"
            }`}
          >
            {f.label} <span className="opacity-60">{count(f.key)}</span>
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <p className="py-16 text-center text-slate-500">Nothing here right now.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((r) => (
            <GameCard key={r.appid} r={r} />
          ))}
        </ul>
      )}

      {shown.length < rows.length && (
        <p className="mt-8 text-center text-sm text-slate-500">
          {rows.length - shown.length} more {rows.length - shown.length === 1 ? "game isn't" : "games aren't"} shown
          under “{active.label}”.{" "}
          <Link href="/" className="text-slate-300 underline decoration-slate-600 hover:text-slate-100">
            Show all
          </Link>
        </p>
      )}
    </main>
  );
}

function GameCard({ r }: { r: WishlistRow }) {
  const badge = BADGE[r.status];
  const aboveLow = r.priceCents !== null && r.lowAllCents ? r.priceCents - r.lowAllCents : null;
  return (
    <li className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={r.image} alt="" loading="lazy" className="aspect-[460/215] w-full object-cover" />
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="font-semibold leading-tight">{r.title}</h2>
          {badge && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ring-1 ${badge.cls}`}>{badge.text}</span>}
        </div>

        {r.subs.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {r.subs.map((s) => (
              <span key={s.name} className="rounded-full bg-violet-500/15 px-2 py-0.5 text-xs text-violet-300 ring-1 ring-violet-500/40">
                🎮 In {s.name}
                {s.leaving ? ` · leaving ${shortDate(s.leaving)}` : ""}
              </span>
            ))}
          </div>
        )}

        {r.priceCents !== null ? (
          <>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold">{money(r.priceCents, r.currency)}</span>
              {r.cut > 0 && (
                <>
                  <span className="text-sm text-slate-500 line-through">{money(r.regularCents, r.currency)}</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 text-sm font-medium text-emerald-300">-{r.cut}%</span>
                </>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 text-xs text-slate-400">
              <dt>All-time low</dt>
              <dd className="text-right text-slate-300">{money(r.lowAllCents, r.currency)}</dd>
              <dt>1-year low</dt>
              <dd className="text-right text-slate-300">{money(r.lowY1Cents, r.currency)}</dd>
              <dt>Above ATL</dt>
              <dd className="text-right text-slate-300">{aboveLow === null ? "—" : aboveLow <= 0 ? "at the low" : `+${money(aboveLow, r.currency)}`}</dd>
            </dl>
            <a
              href={r.url!}
              target="_blank"
              rel="noreferrer"
              className="mt-1 rounded-lg bg-slate-800 py-2 text-center text-sm hover:bg-slate-700"
            >
              Buy on {r.shop} →
            </a>
          </>
        ) : (
          <p className="text-sm text-slate-500">
            {r.itadId ? "Not on sale anywhere (unreleased or delisted?)" : "Not tracked by IsThereAnyDeal"}
          </p>
        )}
      </div>
    </li>
  );
}

function SyncStats({ s }: { s: LastSync }) {
  const ago = Math.round((Date.now() / 1000 - s.ranAt) / 60);
  const items = [
    ["API calls", s.requests],
    ["new games", s.newGames],
    ["priced", s.priced],
    ["served from cache", s.skipped],
    ["price changes", s.changed],
  ] as const;
  return (
    <section className="mb-6 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-sm">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <span className="text-slate-400">
          Last sync {ago < 1 ? "just now" : `${ago} min ago`} in {(s.ms / 1000).toFixed(1)}s
        </span>
        {items.map(([label, n]) => (
          <span key={label}>
            <b>{n}</b> <span className="text-slate-400">{label}</span>
          </span>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {Object.entries(s.byApi)
          .map(([api, n]) => `${api}: ${n}`)
          .join(" · ")}
      </p>
    </section>
  );
}

function AlertsPanel({ settings, verified }: { settings: AlertSettings; verified: boolean }) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className={settings ? "font-medium text-emerald-300" : "text-slate-400"}>
        {settings ? `Alerts are on (webhook …${settings.webhookTail}).` : "Alerts are off."}
      </p>
      <p className="text-slate-400">
        Once a day, Steam Deal Sniper checks your wishlist and posts in Discord when a game hits its all-time low or
        goes free. Lows already on your list when you turn this on aren&apos;t announced.
      </p>
      {verified ? (
        <>
          <ol className="list-decimal space-y-0.5 pl-5 text-xs text-slate-500">
            <li>In Discord, open the server and channel you want alerts in (your own server is fine).</li>
            <li>Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL.</li>
            <li>Paste it here. You&apos;ll get a test message right away.</li>
          </ol>
          <AlertsForm on={!!settings} />
        </>
      ) : (
        <p className="text-slate-400">
          You opened this with a profile link. To turn on alerts,{" "}
          <a href="/auth/steam" className="text-sky-400 underline decoration-sky-800 hover:text-sky-300">
            sign in with Steam
          </a>{" "}
          so we know the account is yours.
        </p>
      )}
    </div>
  );
}

function Avatar({ profile, size = "size-full" }: { profile: ProfileInfo; size?: string }) {
  if (profile) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={profile.avatar} alt="" className={`${size} rounded-full object-cover`} />;
  }
  return (
    <span className={`${size} flex items-center justify-center rounded-full bg-slate-800 text-slate-400`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="size-1/2">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </svg>
    </span>
  );
}

function AccountPanel({ steamid, profile, verified }: { steamid: string; profile: ProfileInfo; verified: boolean }) {
  return (
    <div className="flex flex-col gap-5 text-sm">
      <div className="flex items-center gap-4">
        <Avatar profile={profile} size="size-16" />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{profile?.name ?? "Steam user"}</p>
          <p className="text-xs text-slate-500">Steam ID {steamid}</p>
          <p className={`mt-1 text-xs ${verified ? "text-emerald-300" : "text-amber-300"}`}>
            {verified ? "Signed in with Steam" : "Viewing by profile link (not signed in)"}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {!verified && (
          <a href="/auth/steam" className="rounded-lg bg-sky-600 py-2 text-center font-medium hover:bg-sky-500">
            Sign in with Steam
          </a>
        )}
        <a
          href={`https://steamcommunity.com/profiles/${steamid}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-lg border border-slate-700 py-2 text-center hover:border-slate-500"
        >
          View Steam profile ↗
        </a>
        <form action={signOut}>
          <button className="w-full rounded-lg border border-rose-500/40 py-2 text-rose-300 hover:bg-rose-500/10">
            Sign out
          </button>
        </form>
      </div>
      {verified && (
        <p className="text-xs text-slate-500">
          To use a different Steam account, sign out, then sign in again. If Steam signs you straight back in, switch
          accounts on steamcommunity.com first.
        </p>
      )}
    </div>
  );
}
