import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const Q = z.object({
  symbol: z.string().min(1).max(15),
  expiration: z.string().min(4).max(32).optional(), // YYYY-MM-DD optional
});

type OptionRow = {
  contractSymbol?: string;
  strike: number;
  bid?: number;
  ask?: number;
  lastPrice?: number;
  impliedVolatility?: number;
  openInterest?: number;
  volume?: number;
  inTheMoney?: boolean;
};

function normalizePolygonSnapshot(x: any): OptionRow | null {
  const strike = Number(x?.details?.strike_price);
  if (!Number.isFinite(strike)) return null;

  return {
    contractSymbol: typeof x?.details?.ticker === "string" ? x.details.ticker : undefined,
    strike,
    bid: x?.last_quote?.bid !== undefined ? Number(x.last_quote.bid) : undefined,
    ask: x?.last_quote?.ask !== undefined ? Number(x.last_quote.ask) : undefined,
    lastPrice: x?.last_trade?.price !== undefined ? Number(x.last_trade.price) : undefined,
    impliedVolatility: x?.implied_volatility !== undefined ? Number(x.implied_volatility) : undefined,
    openInterest: x?.open_interest !== undefined ? Number(x.open_interest) : undefined,
    volume: x?.day?.volume !== undefined ? Number(x.day.volume) : undefined,
    inTheMoney: typeof x?.in_the_money === "boolean" ? x.in_the_money : undefined,
  };
}

function detectTypeFromTicker(t?: string): "CALL" | "PUT" | null {
  // Polygon option tickers are typically like O:AAPL260116C00150000
  if (!t) return null;
  const m = t.match(/[CP]\d{8}$/); // sometimes ends with C/P + digits; not always
  // More robust: find 'C' or 'P' before the strike block.
  // Common pattern: ...YYYYMMDDC... or ...YYYYMMDDP...
  const m2 = t.match(/\d{6,8}([CP])\d/);
  if (m2?.[1] === "C") return "CALL";
  if (m2?.[1] === "P") return "PUT";
  // Fallback: contains 'C' or 'P' after date
  if (t.includes("C")) return "CALL";
  if (t.includes("P")) return "PUT";
  return null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = (searchParams.get("symbol") || "").trim().toUpperCase();
  const expiration = (searchParams.get("expiration") || undefined)?.trim();

  const parsed = Q.safeParse({ symbol, expiration });
  if (!parsed.success) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const apiKey = process.env.POLYGON_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "missing_api_key" }, { status: 500 });

  // Options snapshots for an underlying (v3)
  // NOTE: availability depends on your Polygon/Massive Options plan.
  const base =
    `https://api.polygon.io/v3/snapshot/options/${encodeURIComponent(symbol)}` +
    `?apiKey=${encodeURIComponent(apiKey)}` +
    `&limit=250`;

  const r = await fetch(base, { cache: "no-store" });
  const text = await r.text();

  if (!r.ok) {
    return NextResponse.json(
      { error: "fetch_failed", detail: { status: r.status, body: text.slice(0, 500) } },
      { status: 502 }
    );
  }

  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "parse_failed" }, { status: 502 });
  }

  const results: any[] = Array.isArray(j?.results) ? j.results : [];
  if (!results.length) return NextResponse.json({ error: "no_data" }, { status: 502 });

  // Some responses include underlying info; if not, your UI can use Stooq quote.
  const spot = j?.underlying_asset?.price !== undefined ? Number(j.underlying_asset.price) : undefined;

  const calls: OptionRow[] = [];
  const puts: OptionRow[] = [];

  for (const raw of results) {
    const row = normalizePolygonSnapshot(raw);
    if (!row) continue;

    const t = raw?.details?.ticker as string | undefined;
    const kind = detectTypeFromTicker(t);
    if (kind === "CALL") calls.push(row);
    else if (kind === "PUT") puts.push(row);
  }

  calls.sort((a, b) => a.strike - b.strike);
  puts.sort((a, b) => a.strike - b.strike);

  // For now: expirations list is omitted unless you want a separate endpoint.
  // Your UI won’t crash; it just won’t have a populated expiry dropdown yet.
  return NextResponse.json({
    symbol,
    expirations: expiration ? [expiration] : [],
    expiration: expiration || "",
    options: { calls, puts },
    spot: Number.isFinite(Number(spot)) ? Number(spot) : undefined,
  });
}
