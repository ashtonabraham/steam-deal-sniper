import { headers } from "next/headers";

/**
 * The visitor's country, from the header Vercel adds to every request based
 * on their IP address. Running locally there is no header, so it falls back
 * to DEFAULT_COUNTRY, or US.
 */
export async function visitorCountry(): Promise<string> {
  const code = (await headers()).get("x-vercel-ip-country") ?? process.env.DEFAULT_COUNTRY ?? "US";
  return /^[A-Za-z]{2}$/.test(code) ? code.toUpperCase() : "US";
}
