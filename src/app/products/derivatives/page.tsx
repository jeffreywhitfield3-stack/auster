"use client";

import RequireAuth from "@/components/RequireAuth";
import { useMemo, useState } from "react";
import { Tip } from "@/components/Tip";
import { UpgradeModal } from "@/components/UpgradeModal";
import { useEntitlement } from "@/hooks/useEntitlement";
import { incrementUsage } from "@/lib/usage-client";
import { RequirePaidAction } from "@/components/RequirePaidAction";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid } from "recharts";

function n(x: any) {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
}

function fmtMoney(v: number) {
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

function fmtPct(v: number) {
  if (!Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(2)}%`;
}

function erf(x: number) {
  const sign = x >= 0 ? 1 : -1;
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * Math.abs(x));
  const y = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-x * x);
  return sign * y;
}

function normCdf(x: number) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

function normPdf(x: number) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function bsPrice(S: number, K: number, r: number, t: number, sigma: number, call: boolean) {
  if (t <= 0 || sigma <= 0 || S <= 0 || K <= 0) return 0;
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * t) / (sigma * Math.sqrt(t));
  const d2 = d1 - sigma * Math.sqrt(t);
  if (call) return S * normCdf(d1) - K * Math.exp(-r * t) * normCdf(d2);
  return K * Math.exp(-r * t) * normCdf(-d2) - S * normCdf(-d1);
}

function bsGreeks(S: number, K: number, r: number, t: number, sigma: number, call: boolean) {
  if (t <= 0 || sigma <= 0 || S <= 0 || K <= 0) return { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0 };
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * t) / (sigma * Math.sqrt(t));
  const d2 = d1 - sigma * Math.sqrt(t);
  const delta = call ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = normPdf(d1) / (S * sigma * Math.sqrt(t));
  const vega = (S * normPdf(d1) * Math.sqrt(t)) / 100;
  const theta = call
    ? (-(S * normPdf(d1) * sigma) / (2 * Math.sqrt(t)) - r * K * Math.exp(-r * t) * normCdf(d2)) / 365
    : (-(S * normPdf(d1) * sigma) / (2 * Math.sqrt(t)) + r * K * Math.exp(-r * t) * normCdf(-d2)) / 365;
  const rho = call ? (K * t * Math.exp(-r * t) * normCdf(d2)) / 100 : (-K * t * Math.exp(-r * t) * normCdf(-d2)) / 100;
  return { delta, gamma, vega, theta, rho };
}

function payoffAtExpiry(spot: number, legs: any[]) {
  let pnl = 0;
  for (const L of legs) {
    const qty = n(L.qty);
    const entry = n(L.entry);
    const K = n(L.strike);
    const type = L.type;
    const side = L.side;
    let intrinsic = 0;
    if (type === "call") intrinsic = Math.max(0, spot - K);
    if (type === "put") intrinsic = Math.max(0, K - spot);
    const unit = intrinsic - entry;
    pnl += (side === "long" ? 1 : -1) * qty * unit * 100;
  }
  return pnl;
}

function DerivativesInner() {
  const { isPaid, tier, ready } = useEntitlement();
  const supabase = useMemo(() => supabaseBrowser(), []);

  const [symbol, setSymbol] = useState("AAPL");
  const [spot, setSpot] = useState(190);
  const [rf, setRf] = useState(0.045);
  const [iv, setIv] = useState(0.35);
  const [days, setDays] = useState(30);

  const [status, setStatus] = useState("");
  const [upgrade, setUpgrade] = useState(false);

  const [legs, setLegs] = useState<any[]>([
    { type: "call", side: "long", qty: 1, strike: 200, entry: 6.5 },
    { type: "call", side: "short", qty: 1, strike: 210, entry: 3.2 },
  ]);

  const t = days / 365;
  const midK = n(legs[0]?.strike || spot);
  const callMid = bsPrice(spot, midK, rf, t, iv, true);
  const putMid = bsPrice(spot, midK, rf, t, iv, false);
  const g = bsGreeks(spot, midK, rf, t, iv, true);

  const moneyness = spot / midK;
  const breakevenApprox = midK + callMid;
  const ivDaily = iv / Math.sqrt(252);
  const expectedMove1s = spot * iv * Math.sqrt(t);

  const chartData = useMemo(() => {
    const lo = Math.max(1, spot * 0.6);
    const hi = spot * 1.4;
    const pts = 60;
    const out: any[] = [];
    for (let i = 0; i <= pts; i++) {
      const x = lo + ((hi - lo) * i) / pts;
      out.push({ x: Number(x.toFixed(2)), pnl: Number(payoffAtExpiry(x, legs).toFixed(2)) });
    }
    return out;
  }, [spot, legs]);

  const scenarioGrid = useMemo(() => {
    const spots = [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].map((d) => spot * (1 + d));
    const ivs = [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].map((d) => Math.max(0.01, iv * (1 + d)));
    const rows: any[] = [];
    for (const s of spots) {
      const cols: any[] = [];
      for (const v of ivs) cols.push(bsPrice(s, midK, rf, t, v, true));
      rows.push({ spot: s, cols });
    }
    return { ivs, rows };
  }, [spot, iv, midK, rf, t]);

  async function refreshQuote() {
    setStatus("Loading quote…");
    const r = await fetch(`/api/market/quote?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
    const j = await r.json();
    if (j.error) {
      setStatus(`Quote error: ${j.error}`);
      return;
    }
    setSpot(n(j.close));
    setStatus(`Quote: ${j.symbol} close ${j.close}`);
  }

  async function runScenario() {
    if (!isPaid) {
      const u = await incrementUsage("derivatives");
      if (!u.allowed) {
        setUpgrade(true);
        return;
      }
      setStatus(`Computed (free). Remaining: ${u.remainingProduct} product, ${u.remainingGlobal} global`);
      return;
    }
    setStatus("Computed (paid).");
  }

  async function saveProject() {
    const sess = await supabase.auth.getSession();
    const s = sess.data.session;
    if (!s) return;

    setStatus("Saving…");
    const payload = { symbol, spot, rf, iv, days, legs };

    const ins = await supabase.from("projects").insert({
      owner_id: s.user.id,
      product: "derivatives",
      name: `${symbol} scenario`,
      payload,
    });

    if (ins.error) {
      setStatus(`Save error: ${ins.error.message}`);
      return;
    }

    setStatus("Saved.");
  }

  const suggestion = useMemo(() => {
    let bias = "Neutral";
    if (moneyness < 0.95) bias = "Bullish rebound setups tend to price favorably";
    if (moneyness > 1.05) bias = "Consider defined-risk bearish or covered structures";
    let volNote = "IV moderate";
    if (iv > 0.6) volNote = "IV high: premium-selling spreads often favored";
    if (iv < 0.25) volNote = "IV low: premium-buying may be cheaper";
    return { bias, volNote };
  }, [moneyness, iv]);

  return (
    <main className="mx-auto max-w-6xl p-6">
      <UpgradeModal open={upgrade} onClose={() => setUpgrade(false)} />

      <div className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xl font-extrabold tracking-tight">Derivatives Lab</div>
            <div className="mt-1 text-sm text-zinc-600">Spreads, payoff, scenario grid, pricing and Greeks</div>
          </div>
          <div className="text-xs text-zinc-600">
            Tier: <span className="font-semibold text-zinc-900">{ready ? tier : "…"}</span>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-sm font-semibold text-zinc-900">
              Market
              <Tip text="Symbol and underlying price. Quote is a convenience input to the analytics below." />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <input className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} />
              <button onClick={refreshQuote} className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">Refresh quote</button>

              <label className="col-span-2 text-xs text-zinc-600">
                Spot
                <Tip text="Underlying price. Drives intrinsic, moneyness and sensitivity." />
                <input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={spot} onChange={(e) => setSpot(n(e.target.value))} />
              </label>

              <div className="col-span-2 grid grid-cols-2 gap-2">
                <label className="text-xs text-zinc-600">
                  Risk-free rate
                  <Tip text="Rate used in Black–Scholes discounting." />
                  <input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={rf} onChange={(e) => setRf(n(e.target.value))} />
                </label>
                <label className="text-xs text-zinc-600">
                  IV (annual)
                  <Tip text="Implied volatility. Higher IV increases premium and vega exposure." />
                  <input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={iv} onChange={(e) => setIv(n(e.target.value))} />
                </label>
              </div>

              <label className="col-span-2 text-xs text-zinc-600">
                Days to expiry
                <Tip text="Time to expiration." />
                <input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={days} onChange={(e) => setDays(Math.max(1, Math.floor(n(e.target.value))))} />
              </label>

              <button onClick={runScenario} className="col-span-2 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">
                Run
              </button>

              <RequirePaidAction onPaidClick={saveProject}>
                <span className="col-span-2 rounded-xl bg-zinc-900 px-3 py-2 text-center text-sm font-semibold text-white hover:bg-zinc-800">Save project</span>
              </RequirePaidAction>

              {status ? <div className="col-span-2 text-xs text-zinc-600">{status}</div> : null}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-sm font-semibold text-zinc-900">
              Core metrics
              <Tip text="Key pricing outputs and risk measures derived from Black–Scholes and volatility scaling." />
            </div>
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex items-center justify-between"><span className="text-zinc-600">Moneyness</span><span className="font-semibold">{moneyness.toFixed(3)}x</span></div>
              <div className="flex items-center justify-between"><span className="text-zinc-600">ATM call</span><span className="font-semibold">{fmtMoney(callMid)}</span></div>
              <div className="flex items-center justify-between"><span className="text-zinc-600">ATM put</span><span className="font-semibold">{fmtMoney(putMid)}</span></div>
              <div className="flex items-center justify-between"><span className="text-zinc-600">Expected move (1σ)</span><span className="font-semibold">{fmtMoney(expectedMove1s)}</span></div>
              <div className="flex items-center justify-between"><span className="text-zinc-600">Break-even approx</span><span className="font-semibold">{fmtMoney(breakevenApprox)}</span></div>

              <div className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
                <div className="font-semibold text-zinc-900">Entry/Exit heuristic</div>
                <div className="mt-1">{suggestion.bias}</div>
                <div className="mt-1">{suggestion.volNote}</div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-zinc-500">Delta</div><div className="mt-1 text-sm font-semibold">{g.delta.toFixed(3)}</div></div>
                <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-zinc-500">Gamma</div><div className="mt-1 text-sm font-semibold">{g.gamma.toFixed(5)}</div></div>
                <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-zinc-500">Vega</div><div className="mt-1 text-sm font-semibold">{g.vega.toFixed(3)}</div></div>
                <div className="rounded-xl border border-zinc-200 bg-white p-3"><div className="text-zinc-500">Theta/day</div><div className="mt-1 text-sm font-semibold">{g.theta.toFixed(4)}</div></div>
              </div>

              <div className="text-xs text-zinc-600">IV daily ≈ {fmtPct(ivDaily)}</div>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-sm font-semibold text-zinc-900">
              Strategy legs
              <Tip text="Define your spread legs. Payoff chart uses intrinsic at expiry minus entry premiums." />
            </div>

            <div className="mt-3 space-y-2">
              {legs.map((L, idx) => (
                <div key={idx} className="grid grid-cols-5 gap-2">
                  <select className="rounded-xl border border-zinc-300 bg-white px-2 py-2 text-sm" value={L.type} onChange={(e) => setLegs((a) => a.map((x, i) => (i === idx ? { ...x, type: e.target.value } : x)))}>
                    <option value="call">Call</option>
                    <option value="put">Put</option>
                  </select>
                  <select className="rounded-xl border border-zinc-300 bg-white px-2 py-2 text-sm" value={L.side} onChange={(e) => setLegs((a) => a.map((x, i) => (i === idx ? { ...x, side: e.target.value } : x)))}>
                    <option value="long">Long</option>
                    <option value="short">Short</option>
                  </select>
                  <input className="rounded-xl border border-zinc-300 bg-white px-2 py-2 text-sm" value={L.qty} onChange={(e) => setLegs((a) => a.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Math.floor(n(e.target.value))) } : x)))} />
                  <input className="rounded-xl border border-zinc-300 bg-white px-2 py-2 text-sm" value={L.strike} onChange={(e) => setLegs((a) => a.map((x, i) => (i === idx ? { ...x, strike: n(e.target.value) } : x)))} />
                  <input className="rounded-xl border border-zinc-300 bg-white px-2 py-2 text-sm" value={L.entry} onChange={(e) => setLegs((a) => a.map((x, i) => (i === idx ? { ...x, entry: n(e.target.value) } : x)))} />
                </div>
              ))}

              <div className="mt-2 grid grid-cols-2 gap-2">
                <button onClick={() => setLegs((a) => [...a, { type: "call", side: "long", qty: 1, strike: spot, entry: 1 }])} className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-50">
                  Add leg
                </button>
                <button onClick={() => setLegs((a) => (a.length > 1 ? a.slice(0, -1) : a))} className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-50">
                  Remove leg
                </button>
              </div>

              <div className="mt-3 text-xs text-zinc-500 grid grid-cols-5 gap-2">
                <div>Type</div><div>Side</div><div>Qty</div><div>Strike</div><div>Entry</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">
            Payoff at expiry
            <Tip text="Profit/loss at expiration across a range of underlying prices." />
          </div>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="x" tickFormatter={(v) => String(Number(v).toFixed(0))} />
                <YAxis tickFormatter={(v) => String(Number(v).toFixed(0))} />
                <RTooltip formatter={(v: any) => fmtMoney(Number(v))} labelFormatter={(l: any) => `Spot ${Number(l).toFixed(2)}`} />
                <Line type="monotone" dataKey="pnl" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 text-xs text-zinc-600">Assumes 100 multiplier. Entry premiums are per-share.</div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">
            Scenario grid (Spot × IV)
            <Tip text="Call price sensitivity under spot and IV shocks." />
          </div>

          <div className="mt-3 overflow-auto rounded-xl border border-zinc-200">
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-xs text-zinc-600">
                <tr>
                  <th className="px-3 py-2 text-left">Spot</th>
                  {scenarioGrid.ivs.map((v, i) => (
                    <th key={i} className="px-3 py-2 text-right">{fmtPct(v)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 bg-white">
                {scenarioGrid.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2">{fmtMoney(r.spot)}</td>
                    {r.cols.map((c: any, j: number) => (
                      <td key={j} className="px-3 py-2 text-right">{fmtMoney(Number(c))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 text-xs text-zinc-600">Prices shown for a single call at strike {midK}.</div>
        </div>
      </div>
    </main>
  );
}

export default function DerivativesPage() {
  return (
    <RequireAuth>
      <DerivativesInner />
    </RequireAuth>
  );
}
