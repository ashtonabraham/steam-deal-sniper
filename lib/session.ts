import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

// The session cookie is "<steamid>.<method>.<signature>". The signature (HMAC
// with a server-only secret) means nobody can edit the cookie to become
// someone else or to upgrade their method.
//
// method "steam":   signed in through Steam, so we know they own the account.
// method "profile": typed in a profile link (backup for networks that block
//                   steamcommunity.com). Fine for reading a public wishlist,
//                   but proves nothing about ownership, so anything private
//                   later on (alert settings, etc.) should require "steam".

export type Session = { steamid: string; verified: boolean };

const COOKIE = "session";
const ONE_YEAR = 60 * 60 * 24 * 365;

function sign(payload: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set (see .env.example)");
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export async function getSession(): Promise<Session | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  const [steamid, method, sig] = value?.split(".") ?? [];
  if (!steamid || !sig || !/^\d{17}$/.test(steamid) || (method !== "steam" && method !== "profile")) return null;
  const given = Buffer.from(sig);
  const expected = Buffer.from(sign(`${steamid}.${method}`));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { steamid, verified: method === "steam" };
}

export function sessionCookie(steamid: string, { verified }: { verified: boolean }) {
  const payload = `${steamid}.${verified ? "steam" : "profile"}`;
  return {
    name: COOKIE,
    value: `${payload}.${sign(payload)}`,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge: ONE_YEAR,
    path: "/",
  };
}

export async function endSession() {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete("steamid"); // cookie from before Steam login existed
}
