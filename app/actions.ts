"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ApiStats } from "@/lib/http";
import { endSession, getSession, sessionCookie } from "@/lib/session";
import { resolveSteamId } from "@/lib/steam";
import { syncWishlist } from "@/lib/sync";
import { visitorCountry } from "@/lib/country";
import { disableAlerts, enableAlerts } from "@/lib/alerts";

export type ActionState = { error?: string; message?: string };

/** Backup for networks that block Steam sign-in: track a wishlist by profile link. */
export async function submitProfileLink(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const steamid = await resolveSteamId(String(form.get("profile") ?? ""), new ApiStats());
    const result = await syncWishlist(steamid, { country: await visitorCountry() });
    if (result.wishlist === 0) {
      return { error: "That wishlist came back empty. Is it public? (Steam → Privacy → Game details: Public)" };
    }
    (await cookies()).set(sessionCookie(steamid, { verified: false }));
  } catch (e) {
    return { error: (e as Error).message };
  }
  // Outside the try: redirect() works by throwing, which the catch would swallow.
  redirect("/");
}

export async function syncNow(_: ActionState, form: FormData): Promise<ActionState> {
  const session = await getSession();
  if (!session) return { error: "Sign in first." };
  try {
    const r = await syncWishlist(session.steamid, {
      force: form.get("force") === "1",
      country: await visitorCountry(),
    });
    revalidatePath("/");
    return { message: `${r.requests} API calls · ${r.priced} priced · ${r.skipped} cached · ${r.changed} changed` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function signOut() {
  await endSession();
  redirect("/");
}

// Alerts post to a channel of the user's choosing, so only someone who proved
// they own the Steam account (signed in through Steam) can set them.
export async function saveAlerts(_: ActionState, form: FormData): Promise<ActionState> {
  const session = await getSession();
  if (!session?.verified) return { error: "Sign in with Steam to turn on alerts." };
  try {
    await enableAlerts(session.steamid, String(form.get("webhook") ?? ""));
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/");
  return { message: "Alerts are on. Check Discord for a test message." };
}

export async function stopAlerts() {
  const session = await getSession();
  if (!session?.verified) return;
  await disableAlerts(session.steamid);
  revalidatePath("/");
}
