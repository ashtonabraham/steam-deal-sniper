import type { NextRequest } from "next/server";
import { runDailyAlerts } from "@/lib/alerts";

// Vercel Cron calls this once a day (see vercel.json) with
// "Authorization: Bearer $CRON_SECRET". Anything else is turned away.
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("CRON_SECRET is not set", { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  return Response.json(await runDailyAlerts());
}
