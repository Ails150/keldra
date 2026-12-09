import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { runDailySummaries } from "@/lib/daily-summary/send";

// Vercel Cron (vercel.json) calls this at 06:00 and 07:00 UTC with
// "Authorization: Bearer <CRON_SECRET>". Whichever run lands in an org's local
// 7am hour sends (07:00 Dublin is 07:00 UTC in winter, 06:00 UTC in summer);
// the other is a no-op. Only orgs with daily_summary.enabled = true send.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured." }, { status: 503 });
  const presented = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const results = await runDailySummaries(createAdminClient());
    return NextResponse.json({ ok: true, results });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
