import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({
  symbol: z.string().min(1).max(15),
  window: z.coerce.number().int().min(10).max(252).default(60),
});

type StooqRow = { date: string; close: number };

function parseStooqHistoryCSV(csv: string): StooqRow[] {
  const lines = csv.trim().split("\n");
  if (lines.length < 3) return [];

  const header = lines[0].split(",").map((s) => s.trim().toLowerCase());
  const dateIdx = header.indexOf("date");
  const closeIdx = header.indexOf("close");
  if (dateIdx === -1 || closeIdx === -1) return [];

  const out: StooqRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const date = (cols[dateIdx] ?? "").trim();
    const close = Number((cols[closeIdx] ?? "").trim());
    if (!date || !Number.isFinite(close)) continue;
    out.push({ date, close });
  }
  return out;
}

function stdev(values: number[]) {
  if (values.length < 2) return NaN;
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  const v = values.reduce((s, x) => s + (x - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(v);
}

async function fetchStooqHistory(sym: string): Promise<StooqRow[]> {
  // Stooq historical endpoint:
  // https://stooq.com/q/d/l/?s=aapl.us&i=d
  // Some tickers work without .us depending on stooq mapping, so we try both.
  const candidates = [sym.toLowerCase(), `${sym.toLowerCase()}.us`];

  for (const s of candidates) {
    const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(s)}&i=d`;
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) continue;

    const text = await r.text();
    const rows = parseStooqHistoryCSV(text);

    // Stooq returns "No data" sometimes; parsed rows would be empty.
    if (rows.length >= 30) return rows;
  }

  return [];
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol") || "";
  const window = searchParams.get("window") || "60";

  const parsed = Q.safeParse({ symbol, window });
  if (!parsed.success) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const sym = parsed.data.symbol.toUpperCase();
  const win = parsed.data.window;

  try {
    const rows = await fetchStooqHistory(sym);

    // Need at least window+1 closes to compute window returns
    if (rows.length < win + 1) {
      return NextResponse.json(
        { error: "insufficient_data", detail: { symbol: sym, have: rows.length, need: win + 1 } },
        { status: 502 }
      );
    }

    // take last (win + 1) closes
    const recent = rows.slice(-1 * (win + 1));
    const closes = recent.map((r) => r.close);

    // log returns
    const rets: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      const a = closes[i - 1];
      const b = closes[i];
      if (a > 0 && b > 0) rets.push(Math.log(b / a));
    }

    const dailyVol = stdev(rets);
    const annualizedVol = dailyVol * Math.sqrt(252);

    if (!Number.isFinite(annualizedVol)) {
      return NextResponse.json({ error: "calc_failed" }, { status: 502 });
    }

    return NextResponse.json({
      symbol: sym,
      window: win,
      n: rets.length,
      dailyVol,
      annualizedVol,
      source: "stooq",
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: "fetch_failed", detail: String(e?.message || e) },
      { status: 502 }
    );
  }
}