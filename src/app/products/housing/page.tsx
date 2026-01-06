"use client";

import RequireAuth from "@/components/RequireAuth";
import { Tip } from "@/components/Tip";
import { UpgradeModal } from "@/components/UpgradeModal";
import { useEntitlement } from "@/hooks/useEntitlement";
import { incrementUsage, peekUsage } from "@/lib/usage-client";
import { RequirePaidAction } from "@/components/RequirePaidAction";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { useMemo, useState } from "react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip } from "recharts";

function n(x: any) {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
}

function money(v: number) {
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function money2(v: number) {
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

function pct(v: number, d = 2) {
  if (!Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(d)}%`;
}

function pmt(rate: number, nper: number, pv: number) {
  const r = rate;
  if (r === 0) return -pv / nper;
  return (-pv * r) / (1 - Math.pow(1 + r, -nper));
}

function irr(cashflows: number[]) {
  let x0 = 0.1;
  for (let iter = 0; iter < 60; iter++) {
    let f = 0;
    let df = 0;
    for (let t = 0; t < cashflows.length; t++) {
      const c = cashflows[t];
      f += c / Math.pow(1 + x0, t);
      df += -t * c / Math.pow(1 + x0, t + 1);
    }
    if (Math.abs(df) < 1e-9) break;
    const x1 = x0 - f / df;
    if (!Number.isFinite(x1)) break;
    if (Math.abs(x1 - x0) < 1e-7) return x1;
    x0 = x1;
  }
  return x0;
}

function HousingInner() {
  const { isPaid, tier, ready } = useEntitlement();
  const supabase = useMemo(() => supabaseBrowser(), []);

  const [upgrade, setUpgrade] = useState(false);
  const [status, setStatus] = useState("");

  const [purchasePrice, setPurchasePrice] = useState(400000);
  const [downPct, setDownPct] = useState(0.25);
  const [rate, setRate] = useState(0.065);
  const [amortYears, setAmortYears] = useState(30);

  const [units, setUnits] = useState(12);
  const [rentPerUnit, setRentPerUnit] = useState(1800);
  const [vacancy, setVacancy] = useState(0.06);
  const [opexPct, setOpexPct] = useState(0.38);
  const [taxAnnual, setTaxAnnual] = useState(18000);
  const [insAnnual, setInsAnnual] = useState(9000);
  const [capexMonthly, setCapexMonthly] = useState(1500);

  const loanAmount = useMemo(() => purchasePrice * (1 - downPct), [purchasePrice, downPct]);
  const equity = useMemo(() => purchasePrice * downPct, [purchasePrice, downPct]);

  const monthlyRate = rate / 12;
  const nper = amortYears * 12;
  const ds = useMemo(() => Math.max(0, pmt(monthlyRate, Math.max(1, nper), loanAmount)), [monthlyRate, nper, loanAmount]);

  const gmr = useMemo(() => units * rentPerUnit, [units, rentPerUnit]);
  const egi = useMemo(() => gmr * (1 - vacancy), [gmr, vacancy]);
  const opex = useMemo(() => egi * opexPct + taxAnnual / 12 + insAnnual / 12 + capexMonthly, [egi, opexPct, taxAnnual, insAnnual, capexMonthly]);
  const noi = useMemo(() => egi - opex, [egi, opex]);
  const cashFlow = useMemo(() => noi - ds, [noi, ds]);

  const dscr = useMemo(() => (ds === 0 ? 0 : noi / ds), [noi, ds]);
  const capRate = useMemo(() => (purchasePrice === 0 ? 0 : (noi * 12) / purchasePrice), [noi, purchasePrice]);

  const breakEvenRent = useMemo(() => {
    const fixed = taxAnnual / 12 + insAnnual / 12 + capexMonthly;
    const neededEGI = ds + fixed;
    const neededGMR = neededEGI / (1 - vacancy || 1);
    return units === 0 ? 0 : (neededGMR / units) / (1 - opexPct || 1);
  }, [taxAnnual, insAnnual, capexMonthly, ds, vacancy, units, opexPct]);

  const amortSchedule = useMemo(() => {
    const out: any[] = [];
    let bal = loanAmount;
    const payment = ds;
    for (let m = 1; m <= Math.min(360, nper); m++) {
      const interest = bal * monthlyRate;
      const principal = Math.max(0, payment - interest);
      bal = Math.max(0, bal - principal);
      if (m % 3 === 0 || m === 1) out.push({ m, bal: Number(bal.toFixed(2)) });
      if (bal <= 0) break;
    }
    return out;
  }, [loanAmount, ds, monthlyRate, nper]);

  const irrAnnual = useMemo(() => {
    const years = 10;
    const cf: number[] = [];
    cf.push(-equity);
    for (let y = 1; y <= years; y++) cf.push(cashFlow * 12);
    const salePx = purchasePrice;
    cf[years] += salePx;
    const r = irr(cf);
    return r;
  }, [equity, cashFlow, purchasePrice]);

  const sens = useMemo(() => {
    const rentShocks = [-0.1, -0.05, 0, 0.05, 0.1];
    const rateShocks = [-0.01, -0.005, 0, 0.005, 0.01];
    const rows: any[] = [];
    for (const rs of rateShocks) {
      const cols: any[] = [];
      const r2 = Math.max(0, rate + rs);
      const mr2 = r2 / 12;
      const ds2 = Math.max(0, pmt(mr2, Math.max(1, nper), loanAmount));
      for (const d of rentShocks) {
        const gmr2 = units * rentPerUnit * (1 + d);
        const egi2 = gmr2 * (1 - vacancy);
        const opex2 = egi2 * opexPct + taxAnnual / 12 + insAnnual / 12 + capexMonthly;
        const noi2 = egi2 - opex2;
        const cf2 = noi2 - ds2;
        cols.push(cf2);
      }
      rows.push({ r2, cols });
    }
    return { rentShocks, rateShocks, rows };
  }, [rate, nper, loanAmount, units, rentPerUnit, vacancy, opexPct, taxAnnual, insAnnual, capexMonthly]);

  async function runModel() {
    if (!isPaid) {
      const u = await peekUsage("housing");
      if (!u.allowed) {
        setUpgrade(true);
        return;
      }
      await incrementUsage("housing");
      setStatus(`Computed (free). Remaining: ${u.remainingProduct} product, ${u.remainingTotal} global`);
      return;
    }
    setStatus("Computed (paid).");
  }

  async function saveProject() {
    const sess = await supabase.auth.getSession();
    const s = sess.data.session;
    if (!s) return;

    setStatus("Saving…");
    const payload = {
      purchasePrice, downPct, rate, amortYears,
      units, rentPerUnit, vacancy, opexPct, taxAnnual, insAnnual, capexMonthly
    };

    const ins = await supabase.from("projects").insert({
      owner_id: s.user.id,
      product: "housing",
      name: "Housing feasibility",
      payload,
    });

    if (ins.error) {
      setStatus(`Save error: ${ins.error.message}`);
      return;
    }

    setStatus("Saved.");
  }

  return (
    <main className="mx-auto max-w-6xl p-6">
      <UpgradeModal open={upgrade} onClose={() => setUpgrade(false)} />

      <div className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xl font-extrabold tracking-tight">Housing Feasibility</div>
            <div className="mt-1 text-sm text-zinc-600">Pro forma, DSCR, cap rate, amortization, IRR, sensitivity grid</div>
          </div>
          <div className="text-xs text-zinc-600">Tier: <span className="font-semibold text-zinc-900">{ready ? tier : "…"}</span></div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={runModel} className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">Run</button>
          <RequirePaidAction onPaidClick={saveProject}>
            <span className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">Save project</span>
          </RequirePaidAction>
          {status ? <div className="self-center text-xs text-zinc-600">{status}</div> : null}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm md:col-span-1">
          <div className="text-sm font-semibold text-zinc-900">Inputs</div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-600">Purchase price<Tip text="Total acquisition price." /><input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={purchasePrice} onChange={(e) => setPurchasePrice(n(e.target.value))} /></label>
            <label className="text-xs text-zinc-600">Down %<Tip text="Equity as a fraction of purchase price." /><input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={downPct} onChange={(e) => setDownPct(Math.min(1, Math.max(0, n(e.target.value))))} /></label>
            <label className="text-xs text-zinc-600">Rate (APR)<Tip text="Nominal annual interest rate." /><input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={rate} onChange={(e) => setRate(Math.max(0, n(e.target.value)))} /></label>
            <label className="text-xs text-zinc-600">Amort (years)<Tip text="Loan term for payment calculation." /><input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={amortYears} onChange={(e) => setAmortYears(Math.max(1, Math.floor(n(e.target.value))))} /></label>
            <label className="text-xs text-zinc-600">Units<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={units} onChange={(e) => setUnits(Math.max(0, Math.floor(n(e.target.value))))} /></label>
            <label className="text-xs text-zinc-600">Rent/unit<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={rentPerUnit} onChange={(e) => setRentPerUnit(n(e.target.value))} /></label>
            <label className="text-xs text-zinc-600">Vacancy<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={vacancy} onChange={(e) => setVacancy(Math.min(1, Math.max(0, n(e.target.value))))} /></label>
            <label className="text-xs text-zinc-600">Opex % EGI<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={opexPct} onChange={(e) => setOpexPct(Math.min(1, Math.max(0, n(e.target.value))))} /></label>
            <label className="text-xs text-zinc-600">Taxes/yr<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={taxAnnual} onChange={(e) => setTaxAnnual(n(e.target.value))} /></label>
            <label className="text-xs text-zinc-600">Insurance/yr<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={insAnnual} onChange={(e) => setInsAnnual(n(e.target.value))} /></label>
            <label className="text-xs text-zinc-600">Capex/mo<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={capexMonthly} onChange={(e) => setCapexMonthly(n(e.target.value))} /></label>
            <div />
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm md:col-span-2">
          <div className="text-sm font-semibold text-zinc-900">Outputs</div>

          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3"><div className="text-xs text-zinc-500">Loan</div><div className="mt-1 text-sm font-semibold">{money(loanAmount)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3"><div className="text-xs text-zinc-500">Equity</div><div className="mt-1 text-sm font-semibold">{money(equity)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">Debt service/mo</div><div className="mt-1 text-sm font-semibold">{money2(ds)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">NOI/mo</div><div className="mt-1 text-sm font-semibold">{money2(noi)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">Cash flow/mo</div><div className="mt-1 text-sm font-semibold">{money2(cashFlow)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">DSCR</div><div className="mt-1 text-sm font-semibold">{dscr.toFixed(2)}x</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">Cap rate</div><div className="mt-1 text-sm font-semibold">{pct(capRate, 2)}</div></div>
            <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-xs text-zinc-500">IRR (rough)</div><div className="mt-1 text-sm font-semibold">{pct(irrAnnual, 2)}</div></div>
          </div>

          <div className="mt-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
            <div className="text-sm font-semibold text-zinc-900">
              Break-even rent / unit
              <Tip text="Approximate rent needed per unit to cover debt service plus fixed expenses and opex %." />
            </div>
            <div className="mt-2 text-sm font-semibold">{money2(breakEvenRent)}</div>
          </div>

          <div className="mt-4 h-64">
            <div className="mb-2 text-sm font-semibold text-zinc-900">Amortization balance</div>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={amortSchedule}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="m" />
                <YAxis tickFormatter={(v) => String(Math.round(Number(v) / 1000)) + "k"} />
                <RTooltip formatter={(v: any) => money2(Number(v))} labelFormatter={(l: any) => `Month ${l}`} />
                <Line type="monotone" dataKey="bal" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-6">
            <div className="text-sm font-semibold text-zinc-900">
              Sensitivity (Cash flow/mo)
              <Tip text="Rows vary rate, columns vary rent. Values are monthly cash flow after opex and debt service." />
            </div>
            <div className="mt-3 overflow-auto rounded-xl border border-zinc-200">
              <table className="w-full text-sm">
                <thead className="bg-zinc-50 text-xs text-zinc-600">
                  <tr>
                    <th className="px-3 py-2 text-left">Rate</th>
                    {sens.rentShocks.map((d: any, i: number) => (
                      <th key={i} className="px-3 py-2 text-right">{pct(d, 0)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 bg-white">
                  {sens.rows.map((r: any, i: number) => (
                    <tr key={i}>
                      <td className="px-3 py-2">{pct(r.r2, 2)}</td>
                      {r.cols.map((c: any, j: number) => (
                        <td key={j} className="px-3 py-2 text-right">{money2(Number(c))}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      </div>
    </main>
  );
}

export default function HousingPage() {
  return (
    <RequireAuth>
      <HousingInner />
    </RequireAuth>
  );
}
