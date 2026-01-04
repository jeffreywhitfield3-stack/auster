"use client";

import { useMemo, useState } from "react";
import RequireAuth from "@/components/RequireAuth";
import { UpgradeModal } from "@/components/UpgradeModal";
import { Tip } from "@/components/Tip";
import { useEntitlement } from "@/hooks/useEntitlement";
import { incrementUsage, peekUsage } from "@/lib/usage-client";
import { Badge, Button, Card, Container } from "@/components/ui";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";

type Quote = {
  ticker: string;
  price: number | null;
  asOf: string | null;
};

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

function fmt(n: number, d = 2) {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
}

function fmt0(n: number) {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString(undefined, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
}

function pv(cf: number, r: number, t: number) {
  return cf / Math.pow(1 + r, t);
}

function buildDcf(params: {
  revenue0: number;
  shares: number;
  netDebt: number;
  taxRate: number;
  opMargin: number;
  revGrowth: number[];
  reinvestRate: number;
  wacc: number;
  terminalGrowth: number;
}) {
  const years = [1, 2, 3, 4, 5];
  const rows = years.map((y, i) => {
    const prevRev = i === 0 ? params.revenue0 : 0;
    return { y, revenue: prevRev };
  });

  const out = years.map((y, i) => {
    const g = params.revGrowth[i];
    const prevRevenue = i === 0 ? params.revenue0 : out[i - 1].revenue;
    const revenue = prevRevenue * (1 + g);
    const ebit = revenue * params.opMargin;
    const nopat = ebit * (1 - params.taxRate);
    const reinvest = nopat * params.reinvestRate;
    const fcf = nopat - reinvest;
    const pvFcf = pv(fcf, params.wacc, y);
    return { year: y, revenue, ebit, nopat, reinvest, fcf, pvFcf };
  });

  const fcf5 = out[out.length - 1]?.fcf ?? 0;
  const tv = (fcf5 * (1 + params.terminalGrowth)) / Math.max(1e-6, params.wacc - params.terminalGrowth);
  const pvTv = pv(tv, params.wacc, 5);

  const ev = out.reduce((s, r) => s + r.pvFcf, 0) + pvTv;
  const equity = ev - params.netDebt;
  const perShare = equity / Math.max(1e-6, params.shares);

  return { out, tv, pvTv, ev, equity, perShare };
}

function sensitivityGrid(params: {
  revenue0: number;
  shares: number;
  netDebt: number;
  taxRate: number;
  opMargin: number;
  revGrowth: number[];
  reinvestRate: number;
  baseWacc: number;
  baseG: number;
}) {
  const waccs = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => clamp(params.baseWacc + d, 0.02, 0.25));
  const gs = [-0.01, -0.005, 0, 0.005, 0.01].map((d) => clamp(params.baseG + d, -0.02, 0.06));

  const cells = gs.map((g) => {
    const row = waccs.map((wacc) => {
      const r = buildDcf({
        revenue0: params.revenue0,
        shares: params.shares,
        netDebt: params.netDebt,
        taxRate: params.taxRate,
        opMargin: params.opMargin,
        revGrowth: params.revGrowth,
        reinvestRate: params.reinvestRate,
        wacc,
        terminalGrowth: g,
      });
      return { wacc, g, perShare: r.perShare };
    });
    return { g, row };
  });

  return { waccs, gs, cells };
}

function ValuationInner() {
  const { isPaid } = useEntitlement();
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [busy, setBusy] = useState(false);

  const [ticker, setTicker] = useState("AAPL");
  const [quote, setQuote] = useState<Quote | null>(null);

  const [revenue0, setRevenue0] = useState(1000000000);
  const [shares, setShares] = useState(100000000);
  const [netDebt, setNetDebt] = useState(0);

  const [taxRate, setTaxRate] = useState(0.21);
  const [opMargin, setOpMargin] = useState(0.18);
  const [reinvestRate, setReinvestRate] = useState(0.35);

  const [wacc, setWacc] = useState(0.09);
  const [terminalGrowth, setTerminalGrowth] = useState(0.03);

  const [g1, setG1] = useState(0.08);
  const [g2, setG2] = useState(0.06);
  const [g3, setG3] = useState(0.05);
  const [g4, setG4] = useState(0.04);
  const [g5, setG5] = useState(0.03);

  const usage = useMemo(() => peekUsage("valuation_run", 15, 5), []);

  const revGrowth = [g1, g2, g3, g4, g5];

  const dcf = useMemo(() => {
    return buildDcf({
      revenue0,
      shares,
      netDebt,
      taxRate,
      opMargin,
      revGrowth,
      reinvestRate,
      wacc,
      terminalGrowth,
    });
  }, [revenue0, shares, netDebt, taxRate, opMargin, g1, g2, g3, g4, g5, reinvestRate, wacc, terminalGrowth]);

  const grid = useMemo(() => {
    return sensitivityGrid({
      revenue0,
      shares,
      netDebt,
      taxRate,
      opMargin,
      revGrowth,
      reinvestRate,
      baseWacc: wacc,
      baseG: terminalGrowth,
    });
  }, [revenue0, shares, netDebt, taxRate, opMargin, g1, g2, g3, g4, g5, reinvestRate, wacc, terminalGrowth]);

  async function fetchQuote() {
    setBusy(true);
    try {
      const res = await fetch(`/api/market/quote?ticker=${encodeURIComponent(ticker.trim())}`, { cache: "no-store" });
      const j = (await res.json()) as Quote;
      setQuote(j);
    } catch {
      setQuote({ ticker: ticker.trim(), price: null, asOf: null });
    } finally {
      setBusy(false);
    }
  }

  async function runModel() {
    if (!isPaid) {
      const u = await incrementUsage("valuation_run", 15, 5);
      if (!u.allowed) {
        setShowUpgrade(true);
        return;
      }
    }
    await fetchQuote();
  }

  const chartData = dcf.out.map((r) => ({
    year: `Y${r.year}`,
    fcf: r.fcf,
    pvFcf: r.pvFcf,
    revenue: r.revenue,
  }));

  const impliedUpside =
    quote?.price && Number.isFinite(quote.price) ? (dcf.perShare / Math.max(1e-6, quote.price) - 1) * 100 : null;

  return (
    <main className="pb-20 pt-10">
      <Container>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Badge>Valuation</Badge>
              <div className="text-sm text-slate-600">DCF & sensitivity</div>
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 md:text-3xl">DCF / Valuation Studio</h1>
            <div className="mt-1 text-sm text-slate-600">
              Run a full model from a ticker, then override assumptions to stress-test value.
            </div>
          </div>

          <Card className="p-3">
            <div className="text-xs text-slate-600">Free usage</div>
            <div className="mt-1 text-sm font-semibold text-slate-900">
              {isPaid ? "Unlimited" : `${usage.remainingProduct} left here, ${usage.remainingTotal} left sitewide`}
            </div>
          </Card>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <Card className="p-5">
              <div className="text-sm font-semibold text-slate-900">Inputs</div>

              <div className="mt-4 grid gap-3">
                <div>
                  <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                    <span>Ticker</span>
                    <Tip text="Used for pulling the latest quote (via stooq). You can still model manually." />
                  </div>
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    value={ticker}
                    onChange={(e) => setTicker(e.target.value)}
                    placeholder="AAPL"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>Revenue (TTM)</span>
                      <Tip text="Starting revenue level. Growth rates project this forward." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      value={revenue0}
                      onChange={(e) => setRevenue0(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>Shares</span>
                      <Tip text="Used to convert equity value into value-per-share." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      value={shares}
                      onChange={(e) => setShares(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                    <span>Net debt</span>
                    <Tip text="Enterprise value minus net debt ≈ equity value. Use negative for net cash." />
                  </div>
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    type="number"
                    value={netDebt}
                    onChange={(e) => setNetDebt(Number(e.target.value))}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>Op margin</span>
                      <Tip text="EBIT / Revenue. Higher margins raise cash flows." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      step="0.01"
                      value={opMargin}
                      onChange={(e) => setOpMargin(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>Tax rate</span>
                      <Tip text="Applied to EBIT to estimate NOPAT." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      step="0.01"
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                    <span>Reinvestment rate</span>
                    <Tip text="Share of NOPAT reinvested (capex + working capital). More reinvestment lowers near-term FCF." />
                  </div>
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    type="number"
                    step="0.01"
                    value={reinvestRate}
                    onChange={(e) => setReinvestRate(Number(e.target.value))}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>WACC</span>
                      <Tip text="Discount rate. Higher WACC reduces PV of cash flows." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      step="0.005"
                      value={wacc}
                      onChange={(e) => setWacc(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-sm font-medium text-slate-800">
                      <span>Terminal g</span>
                      <Tip text="Long-run growth used in terminal value. Must be below WACC." />
                    </div>
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      type="number"
                      step="0.005"
                      value={terminalGrowth}
                      onChange={(e) => setTerminalGrowth(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="mt-2">
                  <div className="text-sm font-semibold text-slate-900">Revenue growth (Y1–Y5)</div>
                  <div className="mt-2 grid grid-cols-5 gap-2">
                    {[g1, g2, g3, g4, g5].map((v, idx) => (
                      <input
                        key={idx}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900"
                        type="number"
                        step="0.01"
                        value={v}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (idx === 0) setG1(n);
                          if (idx === 1) setG2(n);
                          if (idx === 2) setG3(n);
                          if (idx === 3) setG4(n);
                          if (idx === 4) setG5(n);
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-2 flex gap-3">
                  <Button variant="primary" onClick={runModel} disabled={busy}>
                    {busy ? "Running…" : "Run valuation"}
                  </Button>
                  <Button variant="secondary" href="/pricing">
                    Pricing
                  </Button>
                </div>

                {quote?.price !== null ? (
                  <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs text-slate-600">Latest quote</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {quote.ticker}: ${fmt(quote.price, 2)}
                    </div>
                    {quote.asOf ? <div className="mt-1 text-xs text-slate-600">As of {quote.asOf}</div> : null}
                  </div>
                ) : null}
              </div>
            </Card>
          </div>

          <div className="lg:col-span-8">
            <div className="grid gap-6">
              <Card className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Output</div>
                    <div className="mt-1 text-sm text-slate-600">Enterprise value → equity value → value per share</div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <div className="text-xs text-slate-600">EV</div>
                      <div className="text-sm font-semibold text-slate-900">${fmt0(dcf.ev)}</div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <div className="text-xs text-slate-600">Equity</div>
                      <div className="text-sm font-semibold text-slate-900">${fmt0(dcf.equity)}</div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <div className="text-xs text-slate-600">Value / share</div>
                      <div className="text-sm font-semibold text-slate-900">${fmt(dcf.perShare, 2)}</div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="text-xs font-semibold text-slate-700">FCF profile</div>
                    <div className="mt-3 h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="year" />
                          <YAxis tickFormatter={(v) => `${Math.round(v / 1e6)}M`} />
                          <RTooltip formatter={(v) => `${fmt(Number(v) / 1e6, 2)}M`} />
                          <Line type="monotone" dataKey="fcf" dot={false} />
                          <Line type="monotone" dataKey="pvFcf" dot={false} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="text-xs font-semibold text-slate-700">Market comparison</div>
                    <div className="mt-3 grid gap-3">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="text-xs text-slate-600">Implied upside vs quote</div>
                        <div className="text-sm font-semibold text-slate-900">
                          {impliedUpside === null ? "—" : `${fmt(impliedUpside, 1)}%`}
                        </div>
                      </div>
                      <div className="text-sm text-slate-600">
                        Use the sensitivity grid below to see what assumptions drive the value-per-share.
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 overflow-x-auto">
                  <table className="min-w-full border-collapse text-sm">
                    <thead>
                      <tr className="text-left">
                        {["Year", "Revenue", "EBIT", "NOPAT", "Reinvest", "FCF", "PV(FCF)"].map((h) => (
                          <th key={h} className="border-b border-slate-200 px-3 py-2 font-semibold text-slate-800">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {dcf.out.map((r) => (
                        <tr key={r.year} className="text-slate-700">
                          <td className="border-b border-slate-100 px-3 py-2">{`Y${r.year}`}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.revenue)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.ebit)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.nopat)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.reinvest)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.fcf)}</td>
                          <td className="border-b border-slate-100 px-3 py-2">${fmt0(r.pvFcf)}</td>
                        </tr>
                      ))}
                      <tr className="text-slate-700">
                        <td className="px-3 py-2 font-semibold text-slate-800">Terminal</td>
                        <td className="px-3 py-2" colSpan={4}>
                          <span className="text-slate-600">PV(TV)</span>
                        </td>
                        <td className="px-3 py-2" colSpan={2}>
                          <span className="font-semibold text-slate-900">${fmt0(dcf.pvTv)}</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card className="p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Sensitivity</div>
                    <div className="mt-1 text-sm text-slate-600">Value/share across WACC × terminal growth</div>
                  </div>
                  <div className="text-xs text-slate-600">
                    Rows: g, Columns: WACC
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <table className="min-w-[720px] border-collapse text-sm">
                    <thead>
                      <tr>
                        <th className="border-b border-slate-200 px-3 py-2 text-left font-semibold text-slate-800">g</th>
                        {grid.waccs.map((w) => (
                          <th key={w} className="border-b border-slate-200 px-3 py-2 text-left font-semibold text-slate-800">
                            {fmt(w * 100, 1)}%
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {grid.cells.map((row) => (
                        <tr key={row.g}>
                          <td className="border-b border-slate-100 px-3 py-2 text-slate-700">{fmt(row.g * 100, 1)}%</td>
                          {row.row.map((c) => (
                            <td key={`${row.g}-${c.wacc}`} className="border-b border-slate-100 px-3 py-2 text-slate-700">
                              ${fmt(c.perShare, 2)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
        </div>

        <UpgradeModal open={showUpgrade} onClose={() => setShowUpgrade(false)} />
      </Container>
    </main>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <ValuationInner />
    </RequireAuth>
  );
}
