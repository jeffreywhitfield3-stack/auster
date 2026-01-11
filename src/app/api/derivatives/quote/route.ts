import { NextResponse } from "next/server";
import { massiveQuote } from "@/lib/derivatives/massive";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const symbol = String(u.searchParams.get("symbol") || "").trim().toUpperCase();
    if (!symbol) return NextResponse.json({ error: "missing_symbol" }, { status: 400 });

    const q = await massiveQuote(symbol);
    return NextResponse.json(q);
  } catch (e: any) {
    return NextResponse.json({ error: "quote_failed", detail: String(e?.message || e) }, { status: 500 });
  }
}