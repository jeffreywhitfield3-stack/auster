import { NextResponse } from "next/server";
import { massiveExpirations } from "@/lib/derivatives/massive";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const symbol = String(u.searchParams.get("symbol") || "").trim().toUpperCase();
    if (!symbol) return NextResponse.json({ error: "missing_symbol" }, { status: 400 });

    const expirations = await massiveExpirations(symbol);
    return NextResponse.json({ symbol, expirations });
  } catch (e: any) {
    return NextResponse.json({ error: "expirations_failed", detail: String(e?.message || e) }, { status: 500 });
  }
}