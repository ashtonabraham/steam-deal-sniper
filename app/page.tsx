import Link from "next/link";
import { getSession } from "@/lib/session";
import { signOut } from "./actions";
import { AlertsForm, ProfileLinkForm, SyncButton } from "./forms";
import { ModalButton } from "./modal";
import { formatMoney as money } from "@/lib/money";
import { getAlertSettings, type AlertSettings } from "@/lib/alerts";
import {
  getLastSyncedAt,
  getProfileInfo,
  getWishlistRows,
  type DealStatus,
  type ProfileInfo,
  type WishlistRow,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

const FILTERS: { key: string; label: string; match: (r: WishlistRow) => boolean }[] = [
  { key: "all", label: "All", match: () => true },
  { key: "atl", label: "🔥 All-time low", match: (r) => r.status === "atl" || r.status === "free" },
  { key: "near", label: "Near low", match: (r) => ["free", "atl", "near"].includes(r.status) },
  { key: "sale", label: "On sale", match: (r) => r.status !== "full" && r.status !== "none" },
  { key: "subs", label: "🎮 In a subscription", match: (r) => r.subs.length > 0 },
];

const BADGE: Record<DealStatus, { text: string; cls: string } | null> = {
  free: { text: "🎁 Free", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40" },
  atl: { text: "🔥 All-time low", cls: "bg-orange-500/15 text-orange-300 ring-orange-500/40" },
  near: { text: "Near low", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/40" },
  sale: null, // the discount next to the price already says it
  full: null,
  none: { text: "No price yet", cls: "bg-slate-500/15 text-slate-400 ring-slate-500/40" },
};

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });

function timeAgo(unixSeconds: number): string {
  const min = Math.floor((Date.now() / 1000 - unixSeconds) / 60);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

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
      // Equal rows above and below keep the button centered, even when the link below it expands.
      <main className="grid min-h-dvh grid-rows-[1fr_auto_1fr] justify-items-center px-4 text-center">
        <div className="self-end pb-8 pt-8">
          <h1 className="mb-2 text-3xl font-bold">Steam Deal Sniper</h1>
          <p className="text-slate-400">Your wishlist at its lowest price.</p>
        </div>
        {/* A plain <a>, not <Link>: this leaves the app for Steam's login page. */}
        <a
          href="/auth/steam"
          aria-label="Sign in with Steam"
          className="inline-flex items-center gap-2.5 rounded-lg bg-sky-600 px-6 py-3 font-medium hover:bg-sky-500"
        >
          Sign in
          <SteamLogo />
        </a>
        <div className="flex w-full max-w-sm flex-col pb-6 pt-4">
          {errorText && <p className="mb-4 text-sm text-rose-400">{errorText}</p>}
          <details open={error === "login"}>
            <summary className="mx-auto w-fit list-none text-sm text-slate-400 underline decoration-slate-600 underline-offset-4 hover:text-slate-200 [&::-webkit-details-marker]:hidden">
              Use your profile link instead
            </summary>
            <div className="mt-4">
              <ProfileLinkForm />
            </div>
          </details>
          <p className="mt-auto pt-8 text-xs text-slate-500">Not affiliated with Valve or Steam.</p>
        </div>
      </main>
    );
  }

  const active = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const [{ country, rows }, syncedAt, alerts, profile] = await Promise.all([
    getWishlistRows(steamid),
    getLastSyncedAt(steamid),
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
          <SyncButton synced={syncedAt === null ? undefined : `Synced ${timeAgo(syncedAt)}`} />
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

function SteamLogo() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="size-5">
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z" />
    </svg>
  );
}

function GameCard({ r }: { r: WishlistRow }) {
  const badge = BADGE[r.status];
  const aboveLow = r.priceCents !== null && r.lowAllCents !== null ? r.priceCents - r.lowAllCents : null;
  // At the low, the badge already says so.
  const lowText = aboveLow !== null && aboveLow > 0 ? `${money(aboveLow, r.currency)} above all-time low` : null;
  return (
    <li className="flex flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={r.image} alt="" loading="lazy" className="aspect-[460/215] w-full object-cover" />
      <div className="flex flex-1 flex-col gap-3 p-4">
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
            {lowText && <p className="text-sm text-slate-400">{lowText}</p>}
            <a
              href={r.url!}
              target="_blank"
              rel="noreferrer"
              className="mt-auto rounded-lg bg-slate-800 py-2 text-center text-sm hover:bg-slate-700"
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
