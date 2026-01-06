"use client";

import { useMemo, useState } from "react";
import RequireAuth from "@/components/RequireAuth";
import { useEntitlement } from "@/hooks/useEntitlement";
import { incrementUsage, peekUsage } from "@/lib/usage-client";
import { Badge, Button, Card, Container } from "@/components/ui";

type DcfRow = {
  year: number;
  revenue: number;
  ebit: number;
  nopat: number;
  reinvest: number;
  fcff: number;
  discountFactor: number;
  pvFcff: number;
};

function fmtMoneyM(n: number) {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}T`;
  if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(2)}B`;
  return `$${n.toFixed(2)}M`;
}

function pct(n: number) {
  if (!Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(2)}%`;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function Help({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
      <div className="font-semibold text-zinc-900">{title}</div>
      <div className="mt-1 leading-5">{children}</div>
    </div>
  );
}

export default function ValuationPage() {
  const { tier } = useEntitlement();

  const [ticker, setTicker] = useState("AAPL");
  const [hasRun, setHasRun] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [isAutofilling, setIsAutofilling] = useState(false);

  // Inputs (simple, transparent defaults)
  const [revenue0, setRevenue0] = useState(1000); // $M
  const [revGrowth, setRevGrowth] = useState([0.08, 0.07, 0.06, 0.05, 0.04]); // 5y
  const [ebitMargin, setEbitMargin] = useState(0.22);
  const [taxRate, setTaxRate] = useState(0.21);
  const [reinvestRate, setReinvestRate] = useState(0.10);
  const [wacc, setWacc] = useState(0.09);
  const [terminalGrowth, setTerminalGrowth] = useState(0.025);

  // Equity bridge inputs
  const [netDebt, setNetDebt] = useState(0); // $M
  const [shares, setShares] = useState(1000); // M shares

  const years = [1, 2, 3, 4, 5];

  async function autofillFromTicker() {
    const sym = ticker.trim().toUpperCase();
    if (!sym) return;

    setIsAutofilling(true);
    setStatus("Fetching financials…");

    try {
      const r = await fetch(`/api/market/fundamentals?symbol=${encodeURIComponent(sym)}`);
      const text = await r.text();

      if (!r.ok) {
        setStatus(`Autofill failed (${r.status}).`);
        // Helpful for debugging in devtools
        console.error("fundamentals error:", text);
        setIsAutofilling(false);
        return;
      }

      const d = JSON.parse(text);

      // FMP revenue is typically in raw currency units (not $M).
      // Convert to $M if it looks huge.
      const revenueMaybe = Number(d.revenue);
      const revenueInMillions =
        Number.isFinite(revenueMaybe) ? (revenueMaybe >= 1e6 ? revenueMaybe / 1e6 : revenueMaybe) : null;

      setRevenue0((prev) => (revenueInMillions ?? prev));
      setTaxRate((prev) => (Number.isFinite(Number(d.taxRate)) ? Number(d.taxRate) : prev));

      const sharesMaybe = Number(d.sharesOutstanding);
      const sharesInMillions =
        Number.isFinite(sharesMaybe) ? (sharesMaybe >= 1e6 ? sharesMaybe / 1e6 : sharesMaybe) : null;

      setShares((prev) => (sharesInMillions ?? prev));

      setHasRun(false);
      setStatus("Autofilled from financials. You can override anything.");
    } catch (e) {
      console.error(e);
      setStatus("Autofill failed (parse/network).");
    } finally {
      setIsAutofilling(false);
    }
  }

  const model = useMemo(() => {
    const rows: DcfRow[] = [];

    const safeWacc = clamp(wacc, 0.0001, 1);
    const safeTG = clamp(terminalGrowth, -0.05, safeWacc - 0.001);
    const safeTax = clamp(taxRate, 0, 0.6);
    const safeMargin = clamp(ebitMargin, -0.2, 0.8);
    const safeReinvest = clamp(reinvestRate, -0.5, 0.8);

    let revenuePrev = Math.max(0, revenue0);

    for (let i = 0; i < years.length; i++) {
      const year = years[i];
      const g = clamp(revGrowth[i] ?? 0, -0.5, 1.0);

      const revenue = revenuePrev * (1 + g);
      revenuePrev = revenue;

      const ebit = revenue * safeMargin;
      const nopat = ebit * (1 - safeTax);
      const reinvest = revenue * safeReinvest;
      const fcff = nopat - reinvest;

      const discountFactor = 1 / Math.pow(1 + safeWacc, i + 1);
      const pvFcff = fcff * discountFactor;

      rows.push({
        year,
        revenue,
        ebit,
        nopat,
        reinvest,
        fcff,
        discountFactor,
        pvFcff,
      });
    }

    const pvStage1 = rows.reduce((s, r) => s + r.pvFcff, 0);
    const fcff5 = rows[rows.length - 1]?.fcff ?? 0;
    const fcff6 = fcff5 * (1 + safeTG);
    const terminalValue = fcff6 / (safeWacc - safeTG);
    const pvTerminal = terminalValue / Math.pow(1 + safeWacc, years.length);

    const enterpriseValue = pvStage1 + pvTerminal;
    const equityValue = enterpriseValue - netDebt;
    const impliedPrice = shares > 0 ? equityValue / shares : NaN;

    return {
      rows,
      pvStage1,
      terminalValue,
      pvTerminal,
      enterpriseValue,
      equityValue,
      impliedPrice,
      safeWacc,
      safeTG,
    };
  }, [revenue0, revGrowth, ebitMargin, taxRate, reinvestRate, wacc, terminalGrowth, netDebt, shares]);

  async function runModel() {
    setStatus(null);

    const u = await peekUsage("valuation");
    if (!u.allowed) {
      setHasRun(false);
      setStatus("Limit reached. Upgrade to continue.");
      return;
    }

    await incrementUsage("valuation");
    setHasRun(true);

    if (tier === "free") {
      setStatus(`Computed (free). Remaining: ${u.remainingProduct} product, ${u.remainingTotal} total`);
    } else {
      setStatus("Computed (paid).");
    }
  }

  const warnTerminal = model.safeTG >= model.safeWacc - 0.001;

  return (
    <RequireAuth>
      <Container>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold text-zinc-900">DCF / Valuation Studio</h1>
              <Badge>Equity valuation</Badge>
            </div>
            <p className="mt-1 text-sm text-zinc-600">
              Scenario-first DCF. Adjust assumptions, then run once to lock results.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="primary" onClick={runModel}>
              Run valuation
            </Button>
          </div>
        </div>

        {status ? (
          <div className="mb-6 rounded-xl border border-zinc-200 bg-white p-3 text-sm text-zinc-800">
            {status}
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <Card className="p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-base font-semibold text-zinc-900">Inputs</div>
                  <div className="mt-1 text-sm text-zinc-600">
                    Values are in <span className="font-semibold">millions</span> ($M) unless noted.
                  </div>
                </div>
              </div>

              <div className="mt-5 grid gap-4">
                <div className="grid gap-2">
                  <label className="text-sm font-semibold text-zinc-900">Ticker</label>
                  <input
                    value={ticker}
                    onChange={(e) => setTicker(e.target.value.toUpperCase())}
                    placeholder="AAPL"
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                  />

                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={autofillFromTicker} disabled={isAutofilling}>
                      {isAutofilling ? "Autofilling…" : "Autofill from financials"}
                    </Button>
                  </div>

                  <div className="text-xs text-zinc-500">
                    Autofill pulls revenue, an estimated tax rate, and shares outstanding. You can override everything.
                  </div>
                </div>

                <div className="grid gap-2">
                  <label className="text-sm font-semibold text-zinc-900">Base revenue (Year 0) — $M</label>
                  <input
                    type="number"
                    value={revenue0}
                    onChange={(e) => setRevenue0(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                  />
                </div>

                <div className="grid gap-2">
                  <label className="text-sm font-semibold text-zinc-900">Revenue growth (Years 1–5)</label>
                  <div className="grid grid-cols-5 gap-2">
                    {revGrowth.map((g, i) => (
                      <div key={i} className="grid gap-1">
                        <div className="text-[11px] text-zinc-500">Y{i + 1}</div>
                        <input
                          type="number"
                          step="0.01"
                          value={g}
                          onChange={(e) => {
                            const next = [...revGrowth];
                            next[i] = Number(e.target.value);
                            setRevGrowth(next);
                          }}
                          className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="text-xs text-zinc-500">Enter as decimals (0.08 = 8%).</div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">EBIT margin</label>
                    <input
                      type="number"
                      step="0.01"
                      value={ebitMargin}
                      onChange={(e) => setEbitMargin(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>

                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">Tax rate</label>
                    <input
                      type="number"
                      step="0.01"
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>

                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">Reinvestment rate</label>
                    <input
                      type="number"
                      step="0.01"
                      value={reinvestRate}
                      onChange={(e) => setReinvestRate(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>

                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">WACC (discount rate)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={wacc}
                      onChange={(e) => setWacc(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>
                </div>

                <div className="grid gap-2">
                  <label className="text-sm font-semibold text-zinc-900">Terminal growth</label>
                  <input
                    type="number"
                    step="0.001"
                    value={terminalGrowth}
                    onChange={(e) => setTerminalGrowth(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                  />
                  {warnTerminal ? (
                    <div className="text-xs font-semibold text-red-600">
                      Terminal growth must be lower than WACC (or terminal value blows up).
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500">
                      Long-run growth (usually small).
                    </div>
                  )}
                </div>

                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">Net debt (debt − cash) — $M</label>
                    <input
                      type="number"
                      value={netDebt}
                      onChange={(e) => setNetDebt(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>

                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">Shares outstanding — M</label>
                    <input
                      type="number"
                      value={shares}
                      onChange={(e) => setShares(Number(e.target.value))}
                      className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                    />
                  </div>
                </div>

                <Help title="How to read this model">
                  We project revenue, apply an operating margin (EBIT), pay taxes, subtract reinvestment,
                  discount FCFF, then add a perpetuity terminal value. Enterprise Value → Equity Value uses net debt.
                </Help>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card className="p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-base font-semibold text-zinc-900">Outputs</div>
                  <div className="mt-1 text-sm text-zinc-600">
                    {hasRun ? (
                      <>Results for <span className="font-semibold">{ticker || "Custom"}</span></>
                    ) : (
                      <>Adjust assumptions, then click <span className="font-semibold">Run valuation</span> to reveal results.</>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-semibold text-zinc-500">Enterprise Value</div>
                  <div className="mt-2 text-2xl font-semibold text-zinc-900">
                    {hasRun ? fmtMoneyM(model.enterpriseValue) : "—"}
                  </div>
                  <div className="mt-2 text-xs text-zinc-600">PV(Years 1–5) + PV(Terminal)</div>
                </div>

                <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-semibold text-zinc-500">Equity Value</div>
                  <div className="mt-2 text-2xl font-semibold text-zinc-900">
                    {hasRun ? fmtMoneyM(model.equityValue) : "—"}
                  </div>
                  <div className="mt-2 text-xs text-zinc-600">EV − Net Debt</div>
                </div>

                <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-semibold text-zinc-500">Implied Price / Share</div>
                  <div className="mt-2 text-2xl font-semibold text-zinc-900">
                    {hasRun ? fmtMoneyM(model.impliedPrice) : "—"}
                  </div>
                  <div className="mt-2 text-xs text-zinc-600">Equity Value ÷ Shares</div>
                </div>

                <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-semibold text-zinc-500">Key assumptions</div>
                  <div className="mt-2 text-sm text-zinc-800">
                    <div className="flex justify-between"><span>WACC</span><span className="font-semibold">{pct(model.safeWacc)}</span></div>
                    <div className="flex justify-between"><span>Terminal growth</span><span className="font-semibold">{pct(model.safeTG)}</span></div>
                    <div className="flex justify-between"><span>EBIT margin</span><span className="font-semibold">{pct(ebitMargin)}</span></div>
                  </div>
                </div>
              </div>

              <div className="mt-6 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                <div className="text-sm font-semibold text-zinc-900">Value bridge</div>
                <div className="mt-3 grid gap-2 text-sm text-zinc-800">
                  <div className="flex justify-between"><span>PV of FCFF (Years 1–5)</span><span className="font-semibold">{hasRun ? fmtMoneyM(model.pvStage1) : "—"}</span></div>
                  <div className="flex justify-between"><span>PV of Terminal Value</span><span className="font-semibold">{hasRun ? fmtMoneyM(model.pvTerminal) : "—"}</span></div>
                  <div className="my-1 border-t border-zinc-200" />
                  <div className="flex justify-between"><span>Enterprise Value</span><span className="font-semibold">{hasRun ? fmtMoneyM(model.enterpriseValue) : "—"}</span></div>
                  <div className="flex justify-between"><span>Net Debt</span><span className="font-semibold">{hasRun ? fmtMoneyM(netDebt) : "—"}</span></div>
                  <div className="my-1 border-t border-zinc-200" />
                  <div className="flex justify-between"><span>Equity Value</span><span className="font-semibold">{hasRun ? fmtMoneyM(model.equityValue) : "—"}</span></div>
                </div>
              </div>

              <div className="mt-6">
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-sm font-semibold text-zinc-900">Cash flow schedule</div>
                  <div className="text-xs text-zinc-500">Values shown in $M</div>
                </div>

                <div className="overflow-hidden rounded-2xl border border-zinc-200">
                  <div className="grid grid-cols-7 gap-0 bg-white px-4 py-3 text-xs font-semibold text-zinc-700">
                    <div>Year</div>
                    <div className="text-right">Revenue</div>
                    <div className="text-right">EBIT</div>
                    <div className="text-right">NOPAT</div>
                    <div className="text-right">Reinvest</div>
                    <div className="text-right">FCFF</div>
                    <div className="text-right">PV(FCFF)</div>
                  </div>
                  <div className="divide-y divide-zinc-200 bg-white">
                    {model.rows.map((r) => (
                      <div key={r.year} className="grid grid-cols-7 gap-0 px-4 py-3 text-sm text-zinc-800">
                        <div className="font-medium">Y{r.year}</div>
                        <div className="text-right">{hasRun ? fmtMoneyM(r.revenue) : "—"}</div>
                        <div className="text-right">{hasRun ? fmtMoneyM(r.ebit) : "—"}</div>
                        <div className="text-right">{hasRun ? fmtMoneyM(r.nopat) : "—"}</div>
                        <div className="text-right">{hasRun ? fmtMoneyM(r.reinvest) : "—"}</div>
                        <div className="text-right font-medium">{hasRun ? fmtMoneyM(r.fcff) : "—"}</div>
                        <div className="text-right font-semibold">{hasRun ? fmtMoneyM(r.pvFcff) : "—"}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {!hasRun ? (
                  <div className="mt-3 text-xs text-zinc-500">
                    Results are hidden until you click <span className="font-semibold">Run valuation</span> (counts toward usage).
                  </div>
                ) : null}
              </div>
            </Card>
          </div>
        </div>
      </Container>
    </RequireAuth>
  );
}
