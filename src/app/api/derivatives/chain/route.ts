import { NextResponse } from "next/server";
import { massiveChain } from "@/lib/derivatives/massive";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const symbol = String(u.searchParams.get("symbol") || "").trim().toUpperCase();
    const expiration = String(u.searchParams.get("expiration") || "").trim();

    if (!symbol) return NextResponse.json({ error: "missing_symbol" }, { status: 400 });
    if (!expiration) return NextResponse.json({ error: "missing_expiration" }, { status: 400 });

    const snap = await massiveChain(symbol, expiration);
    return NextResponse.json(snap);
  } catch (e: any) {
    return NextResponse.json({ error: "chain_failed", detail: String(e?.message || e) }, { status: 500 });
  }
}