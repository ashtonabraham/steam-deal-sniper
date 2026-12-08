"use client";

import { useActionState } from "react";
import { saveAlerts, stopAlerts, syncNow, submitProfileLink, type ActionState } from "./actions";

const initial: ActionState = {};

export function ProfileLinkForm() {
  const [state, action, pending] = useActionState(submitProfileLink, initial);
  return (
    <form action={action} className="flex flex-col gap-2">
      <label htmlFor="profile" className="text-sm text-slate-400">
        Steam profile link or SteamID64
      </label>
      <div className="flex gap-2">
        <input
          id="profile"
          name="profile"
          required
          placeholder="76561198000000000"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 outline-none focus:border-sky-500"
        />
        <button
          disabled={pending}
          className="rounded-lg border border-slate-700 px-4 py-2 hover:border-slate-500 disabled:opacity-50"
        >
          {pending ? "Importing…" : "Continue"}
        </button>
      </div>
      <p className="text-xs text-slate-500">
        Your SteamID64 is the &ldquo;Steam ID&rdquo; number at store.steampowered.com/account.
      </p>
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
    </form>
  );
}

export function SyncButtons() {
  const [state, action, pending] = useActionState(syncNow, initial);
  return (
    <div className="flex flex-col items-end gap-1">
      <form action={action} className="flex gap-2">
        <button
          disabled={pending}
          className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {pending ? "Syncing…" : "Sync"}
        </button>
        <button
          name="force"
          value="1"
          disabled={pending}
          title="Reload every price now, ignoring the 6-hour cache"
          aria-label="Reload all prices"
          className="rounded-lg border border-slate-700 px-2 py-1.5 hover:border-slate-500 disabled:opacity-50"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`size-4 ${pending ? "animate-spin" : ""}`}
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
        </button>
      </form>
      {state.error && <p className="text-xs text-rose-400">{state.error}</p>}
      {state.message && <p className="text-xs text-slate-400">{state.message}</p>}
    </div>
  );
}

export function AlertsForm({ on }: { on: boolean }) {
  const [state, action, pending] = useActionState(saveAlerts, initial);
  return (
    <div className="flex flex-col gap-2">
      <form action={action} className="flex flex-wrap gap-2">
        <input
          name="webhook"
          type="url"
          required
          placeholder="https://discord.com/api/webhooks/…"
          aria-label="Discord webhook link"
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-sky-500"
        />
        <button
          disabled={pending}
          className="rounded-lg bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
        >
          {pending ? "Testing…" : on ? "Change" : "Turn on"}
        </button>
      </form>
      {on && (
        <form action={stopAlerts}>
          <button className="text-xs text-slate-400 underline decoration-slate-600 hover:text-slate-200">
            Turn alerts off
          </button>
        </form>
      )}
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
      {state.message && <p className="text-sm text-emerald-300">{state.message}</p>}
    </div>
  );
}
