import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({
  id: z.string().min(1).max(50),
  start: z.string().optional(),
  end: z.string().optional(),
});

async function fred(url: string) {
  const key = process.env.FRED_API_KEY;
  if (!key) throw new Error("Missing FRED_API_KEY");
  const r = await fetch(`${url}&api_key=${encodeURIComponent(key)}&file_type=json`, { cache: "no-store" });
  const text = await r.text();
  if (!r.ok) throw new Error(`FRED ${r.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

async function getMeta(id: string) {
  const j = await fred(`https://api.stlouisfed.org/fred/series?series_id=${encodeURIComponent(id)}`);
  const s = Array.isArray(j?.seriess) ? j.seriess[0] : null;
  if (!s) return null;
  return {
    id,
    title: s.title,
    units: s.units,
    frequency: s.frequency,
    seasonal_adjustment: s.seasonal_adjustment,
    last_updated: s.last_updated,
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = (searchParams.get("id") || "").trim().toUpperCase();
  const start = (searchParams.get("start") || undefined)?.trim();
  const end = (searchParams.get("end") || undefined)?.trim();

  const parsed = Q.safeParse({ id, start, end });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  try {
    const meta = await getMeta(id).catch(() => null);

    const url =
      `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(id)}` +
      (start ? `&observation_start=${encodeURIComponent(start)}` : "") +
      (end ? `&observation_end=${encodeURIComponent(end)}` : "");

    const j = await fred(url);

    const obs = Array.isArray(j?.observations) ? j.observations : [];
    const observations = obs.map((o: any) => {
      const v = o?.value;
      const num = v === "." ? null : Number(v);
      return { date: String(o?.date ?? ""), value: Number.isFinite(num) ? num : null };
    });

    return NextResponse.json({ id, meta, observations });
  } catch (e: any) {
    return NextResponse.json({ error: "fetch_failed", detail: String(e?.message || e) }, { status: 502 });
  }
}