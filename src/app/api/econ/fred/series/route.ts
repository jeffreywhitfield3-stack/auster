import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({ id: z.string().min(1).max(50) });

async function fred(url: string) {
  const key = process.env.FRED_API_KEY;
  if (!key) throw new Error("Missing FRED_API_KEY");
  const r = await fetch(`${url}&api_key=${encodeURIComponent(key)}&file_type=json`, { cache: "no-store" });
  const text = await r.text();
  if (!r.ok) throw new Error(`FRED ${r.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = (searchParams.get("id") || "").trim().toUpperCase();

  const parsed = Q.safeParse({ id });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  try {
    const j = await fred(`https://api.stlouisfed.org/fred/series?series_id=${encodeURIComponent(id)}`);
    const s = Array.isArray(j?.seriess) ? j.seriess[0] : null;
    if (!s) return NextResponse.json({ error: "not_found" }, { status: 404 });

    return NextResponse.json({
      id,
      title: s.title,
      units: s.units,
      frequency: s.frequency,
      seasonal_adjustment: s.seasonal_adjustment,
      last_updated: s.last_updated,
    });
  } catch (e: any) {
    return NextResponse.json({ error: "fetch_failed", detail: String(e?.message || e) }, { status: 502 });
  }
}