import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({ symbol: z.string().min(1).max(15) });

/**
 * Stooq sometimes returns:
 *  A) header + row:
 *     Symbol,Date,Time,Open,High,Low,Close,Volume
 *     AAPL.US,2026-01-05,22:00:19,270.64,271.51,266.15,267.27,45537043
 *
 *  B) single row, no header:
 *     AAPL.US,20260105,220019,270.64,271.51,266.15,267.27,45537043,
 *
 * This parser supports both.
 */
function parseStooqCSV(csv: string) {
  const raw = csv.trim();
  if (!raw) return null;

  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 1) return null;

  const first = lines[0];

  // Heuristic: if first line contains letters like "Date" or "Close", treat as header format
  const looksLikeHeader = /date|close|open|high|low|volume|symbol/i.test(first);

  // Helper to parse numeric safely
  const n = (x: any) => {
    const v = Number(String(x ?? "").trim());
    return Number.isFinite(v) ? v : NaN;
  };

  if (looksLikeHeader) {
    if (lines.length < 2) return null;

    const cols = lines[0].split(",").map((c) => c.trim());
    const vals = lines[1].split(",").map((v) => v.trim());

    const m: Record<string, string> = {};
    cols.forEach((c, i) => (m[c] = vals[i] ?? ""));

    const close = n(m["Close"]);
    const open = n(m["Open"]);
    const high = n(m["High"]);
    const low = n(m["Low"]);
    const date = m["Date"] || "";

    if (!Number.isFinite(close)) return null;

    return { date, open, high, low, close };
  }

  // Single-line format (no header)
  // Expected order:
  // Symbol,Date(YYYYMMDD),Time(HHMMSS),Open,High,Low,Close,Volume,(maybe trailing comma)
  const parts = first.split(",").map((p) => p.trim()).filter((_, i, arr) => !(i === arr.length - 1 && arr[i] === ""));
  if (parts.length < 8) return null;

  const dateRaw = parts[1] || ""; // YYYYMMDD
  const timeRaw = parts[2] || ""; // HHMMSS
  const open = n(parts[3]);
  const high = n(parts[4]);
  const low = n(parts[5]);
  const close = n(parts[6]);
  // const volume = n(parts[7]); // optional

  if (!Number.isFinite(close)) return null;

  const date =
    dateRaw.length === 8
      ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
      : dateRaw;

  // Optional: you could format timeRaw into HH:MM:SS if you want
  // but keeping date only is fine.

  return { date, open, high, low, close };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const parsed = Q.safeParse({ symbol });
  if (!parsed.success) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const sym = parsed.data.symbol.toLowerCase();
  const url = `https://stooq.com/q/l/?s=${encodeURIComponent(sym)}&f=sd2t2ohlcv&e=csv`;

  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    return NextResponse.json(
      { error: "fetch_failed", detail: { status: r.status, body: body.slice(0, 300) } },
      { status: 502 }
    );
  }

  const text = await r.text();
  const row = parseStooqCSV(text);
  if (!row) {
    return NextResponse.json(
      { error: "parse_failed", detail: { stage: "lines", body: text.slice(0, 300) } },
      { status: 502 }
    );
  }

  return NextResponse.json({ symbol: parsed.data.symbol.toUpperCase(), ...row });
}
