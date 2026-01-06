import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({ symbol: z.string().min(1).max(15) });

function parseStooq(text: string) {
  const csv = text.trim();
  if (!csv) return null;

  const lines = csv.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return null;

  // Case A: header-based CSV (older format)
  if (lines[0].toLowerCase().includes("close") && lines.length >= 2) {
    const cols = lines[0].split(",").map((s) => s.trim());
    const vals = lines[1].split(",").map((s) => s.trim());
    const m: Record<string, string> = {};
    cols.forEach((c, i) => (m[c] = vals[i] ?? ""));

    const close = Number(m["Close"]);
    const open = Number(m["Open"]);
    const high = Number(m["High"]);
    const low = Number(m["Low"]);
    const date = m["Date"];

    if (!Number.isFinite(close)) return null;
    return { date, open, high, low, close };
  }

  // Case B: raw single-line CSV (newer stooq response)
  // Example:
  // AAPL.US,20260105,220019,270.64,271.51,266.15,267.27,45537043,
  const row = lines[0].split(",").map((s) => s.trim());
  if (row.length < 7) return null;

  const dateRaw = row[1]; // YYYYMMDD
  const timeRaw = row[2]; // HHMMSS (maybe)
  const open = Number(row[3]);
  const high = Number(row[4]);
  const low = Number(row[5]);
  const close = Number(row[6]);

  if (!Number.isFinite(close)) return null;

  const date =
    typeof dateRaw === "string" && dateRaw.length === 8
      ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
      : dateRaw;

  // optional, not used by your UI but might be nice later:
  const time =
    typeof timeRaw === "string" && timeRaw.length === 6
      ? `${timeRaw.slice(0, 2)}:${timeRaw.slice(2, 4)}:${timeRaw.slice(4, 6)}`
      : timeRaw;

  return { date, time, open, high, low, close };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = (searchParams.get("symbol") || "").trim();
  const parsed = Q.safeParse({ symbol });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  // stooq expects lowercase and often uses .us suffix for US listings
  // We'll keep your existing behavior: pass whatever user gives,
  // but if they pass "AAPL" we query "aapl.us" for reliability.
  const raw = parsed.data.symbol.trim();
  const sym = raw.includes(".") ? raw.toLowerCase() : `${raw.toLowerCase()}.us`;

  const url = `https://stooq.com/q/l/?s=${encodeURIComponent(sym)}&i=d`;

  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    return NextResponse.json({ error: "fetch_failed", detail: { status: r.status, body: body.slice(0, 200) } }, { status: 502 });
  }

  const text = await r.text();
  const row = parseStooq(text);
  if (!row) {
    return NextResponse.json({ error: "parse_failed", detail: { stage: "lines", body: text.slice(0, 200) } }, { status: 502 });
  }

  return NextResponse.json({ symbol: raw.toUpperCase(), ...row });
}
