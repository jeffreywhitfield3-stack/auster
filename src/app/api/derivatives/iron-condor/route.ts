import { NextResponse } from "next/server";
import { massiveChain } from "@/lib/derivatives/massive";
import { buildIronCondors } from "@/lib/derivatives/ironCondor";

export const runtime = "nodejs";

type ReqBody = {
  symbol: string;
  expiration: string;
  topN?: number;
  rankBy?: "returnOnRisk" | "pop" | "credit";
  filters?: {
    minOpenInterest?: number;
    minVolume?: number;
    maxSpreadPct?: number;
  };
};

export async function POST(req: Request) {
  try {
    const u = new URL(req.url);
    const download = u.searchParams.get("download");

    const body = (await req.json()) as ReqBody;

    const symbol = String(body.symbol || "").trim().toUpperCase();
    const expiration = String(body.expiration || "").trim();
    const topN = Math.max(1, Math.min(Number(body.topN ?? 50), 300));
    const rankBy = (body.rankBy ?? "returnOnRisk") as "returnOnRisk" | "pop" | "credit";

    if (!symbol) return NextResponse.json({ error: "missing_symbol" }, { status: 400 });
    if (!expiration) return NextResponse.json({ error: "missing_expiration" }, { status: 400 });

    // Direct call (no internal URL fetch => no prod URL/env issues)
    const snap = await massiveChain(symbol, expiration);

    const out = buildIronCondors({
      symbol,
      expiration,
      underlying: snap.underlying,
      asOf: snap.asOf ?? null,
      calls: snap.calls,
      puts: snap.puts,
      topN,
      rankBy,
      filters: {
        minOpenInterest: Number(body.filters?.minOpenInterest ?? 200),
        minVolume: Number(body.filters?.minVolume ?? 50),
        maxSpreadPct: Number(body.filters?.maxSpreadPct ?? 0.25),
      },
    });

    if (download === "csv") {
      const header =
        "symbol,expiration,spot,putLong,putShort,callShort,callLong,credit,maxProfit,maxLoss,returnOnRisk,lowerBE,upperBE,pop\n";
      const rows = out.condors
        .map((c) =>
          [
            out.symbol,
            out.expiration,
            out.underlying,
            c.putLong,
            c.putShort,
            c.callShort,
            c.callLong,
            c.credit,
            c.maxProfit,
            c.maxLoss,
            c.returnOnRisk,
            c.lowerBE,
            c.upperBE,
            c.pop ?? "",
          ].join(",")
        )
        .join("\n");

      return new NextResponse(header + rows + "\n", {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${symbol}_${expiration}_iron_condors.csv"`,
        },
      });
    }

    return NextResponse.json(out);
  } catch (e: any) {
    return NextResponse.json({ error: "condor_failed", detail: String(e?.message || e) }, { status: 500 });
  }
}