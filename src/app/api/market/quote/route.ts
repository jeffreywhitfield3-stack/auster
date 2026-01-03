import { NextResponse } from "next/server";
import { z } from "zod";

const Q = z.object({ symbol: z.string().min(1).max(15) });

function parseStooqCSV(csv: string) {
  const lines = csv.trim().split("\n");
  if (lines.length < 2) return null;
  const cols = lines[0].split(",");
  const vals = lines[1].split(",");
  const m: any = {};
  cols.forEach((c, i) => (m[c.trim()] = (vals[i] ?? "").trim()));
  const close = Number(m["Close"]);
  const open = Number(m["Open"]);
  const high = Number(m["High"]);
  const low = Number(m["Low"]);
  const date = m["Date"];
  if (!Number.isFinite(close)) return null;
  return { date, open, high, low, close };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const parsed = Q.safeParse({ symbol });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const sym = parsed.data.symbol.toLowerCase();
  const url = `https://stooq.com/q/l/?s=${encodeURIComponent(sym)}&f=sd2t2ohlcv&h&e=csv`;

  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) return NextResponse.json({ error: "fetch_failed" }, { status: 502 });
  const text = await r.text();
  const row = parseStooqCSV(text);
  if (!row) return NextResponse.json({ error: "parse_failed" }, { status: 502 });

  return NextResponse.json({ symbol: parsed.data.symbol.toUpperCase(), ...row });
}
