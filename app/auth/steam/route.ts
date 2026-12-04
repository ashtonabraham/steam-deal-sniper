import { NextResponse, type NextRequest } from "next/server";
import { steamLoginUrl } from "@/lib/steam-login";

// "Sign in with Steam" button → Steam's login page.
export function GET(req: NextRequest) {
  return NextResponse.redirect(steamLoginUrl(req.nextUrl.origin));
}
