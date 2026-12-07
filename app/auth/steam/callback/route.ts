import { NextResponse, type NextRequest } from "next/server";
import { sessionCookie } from "@/lib/session";
import { verifySteamLogin } from "@/lib/steam-login";
import { syncWishlist } from "@/lib/sync";
import { visitorCountry } from "@/lib/country";

// Steam sends the user back here after they sign in.
export async function GET(req: NextRequest) {
  const home = new URL("/", req.nextUrl.origin);
  const steamid = await verifySteamLogin(req.nextUrl.searchParams, req.nextUrl.origin).catch(() => null);
  if (!steamid) {
    home.searchParams.set("error", "login");
    return NextResponse.redirect(home);
  }

  // Import the wishlist right away so the dashboard isn't empty. Mostly
  // cached after the first time, so a returning user costs ~1 request.
  try {
    await syncWishlist(steamid, { country: await visitorCountry() });
  } catch {
    home.searchParams.set("error", "sync");
  }

  const res = NextResponse.redirect(home);
  res.cookies.set(sessionCookie(steamid, { verified: true }));
  return res;
}
