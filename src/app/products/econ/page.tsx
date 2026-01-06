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

function fmt(v: number, d = 4) {
  if (!Number.isFinite(v)) return "—";
  return v.toFixed(d);
}

function fmtPct(v: number, d = 2) {
  if (!Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(d)}%`;
}

function mean(a: number[]) {
  if (a.length === 0) return 0;
  return a.reduce((s, x) => s + x, 0) / a.length;
}

function variance(a: number[]) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1);
}

function stddev(a: number[]) {
  return Math.sqrt(Math.max(0, variance(a)));
}

function cov(x: number[], y: number[]) {
  const n0 = Math.min(x.length, y.length);
  if (n0 < 2) return 0;
  const mx = mean(x.slice(0, n0));
  const my = mean(y.slice(0, n0));
  let s = 0;
  for (let i = 0; i < n0; i++) s += (x[i] - mx) * (y[i] - my);
  return s / (n0 - 1);
}

function corr(x: number[], y: number[]) {
  const sx = stddev(x);
  const sy = stddev(y);
  if (sx === 0 || sy === 0) return 0;
  return cov(x, y) / (sx * sy);
}

function ols(x: number[], y: number[]) {
  const n0 = Math.min(x.length, y.length);
  if (n0 < 2) return { b0: 0, b1: 0, r2: 0, seB1: 0, tB1: 0 };
  const xs = x.slice(0, n0);
  const ys = y.slice(0, n0);
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n0; i++) {
    sxx += (xs[i] - mx) * (xs[i] - mx);
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  const b1 = sxx === 0 ? 0 : sxy / sxx;
  const b0 = my - b1 * mx;

  let sse = 0;
  let sst = 0;
  for (let i = 0; i < n0; i++) {
    const yhat = b0 + b1 * xs[i];
    sse += (ys[i] - yhat) * (ys[i] - yhat);
    sst += (ys[i] - my) * (ys[i] - my);
  }
  const r2 = sst === 0 ? 0 : 1 - sse / sst;

  const sigma2 = n0 > 2 ? sse / (n0 - 2) : 0;
  const seB1 = sxx === 0 ? 0 : Math.sqrt(sigma2 / sxx);
  const tB1 = seB1 === 0 ? 0 : b1 / seB1;

  return { b0, b1, r2, seB1, tB1 };
}

function parseList(s: string) {
  return s
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => Number(t))
    .filter((v) => Number.isFinite(v));
}

function EconInner() {
  const { isPaid, tier, ready } = useEntitlement();
  const supabase = useMemo(() => supabaseBrowser(), []);

  const [upgrade, setUpgrade] = useState(false);
  const [status, setStatus] = useState("");

  const [xRaw, setXRaw] = useState("1 2 3 4 5");
  const [yRaw, setYRaw] = useState("2 4 4.5 5 8");

  const [mu0, setMu0] = useState(0);
  const [sigma, setSigma] = useState(1);
  const [nSample, setNSample] = useState(30);
  const [xbar, setXbar] = useState(0.2);

  const [pHat, setPHat] = useState(0.52);
  const [p0, setP0] = useState(0.5);
  const [nProp, setNProp] = useState(200);

  const [cpi0, setCpi0] = useState(300);
  const [cpi1, setCpi1] = useState(312);

  const [gdp0, setGdp0] = useState(21000);
  const [gdp1, setGdp1] = useState(22200);

  const [q0, setQ0] = useState(100);
  const [q1, setQ1] = useState(112);
  const [pDemand0, setPDemand0] = useState(10);
  const [pDemand1, setPDemand1] = useState(12);

  const xs = useMemo(() => parseList(xRaw), [xRaw]);
  const ys = useMemo(() => parseList(yRaw), [yRaw]);

  const statsX = useMemo(() => ({ mean: mean(xs), sd: stddev(xs), var: variance(xs) }), [xs]);
  const statsY = useMemo(() => ({ mean: mean(ys), sd: stddev(ys), var: variance(ys) }), [ys]);

  const reg = useMemo(() => ols(xs, ys), [xs, ys]);
  const rxy = useMemo(() => corr(xs, ys), [xs, ys]);

  const zMean = useMemo(() => {
    const se = sigma / Math.sqrt(Math.max(1, nSample));
    return se === 0 ? 0 : (xbar - mu0) / se;
  }, [sigma, nSample, xbar, mu0]);

  const zProp = useMemo(() => {
    const se = Math.sqrt((p0 * (1 - p0)) / Math.max(1, nProp));
    return se === 0 ? 0 : (pHat - p0) / se;
  }, [pHat, p0, nProp]);

  const inflation = useMemo(() => (cpi0 === 0 ? 0 : (cpi1 - cpi0) / cpi0), [cpi0, cpi1]);
  const gdpGrowth = useMemo(() => (gdp0 === 0 ? 0 : (gdp1 - gdp0) / gdp0), [gdp0, gdp1]);

  const elasticity = useMemo(() => {
    const dq = (q1 - q0) / ((q1 + q0) / 2 || 1);
    const dp = (pDemand1 - pDemand0) / ((pDemand1 + pDemand0) / 2 || 1);
    return dp === 0 ? 0 : dq / dp;
  }, [q0, q1, pDemand0, pDemand1]);

  const seriesData = useMemo(() => {
    const n0 = Math.min(xs.length, ys.length);
    const out: any[] = [];
    for (let i = 0; i < n0; i++) out.push({ i: i + 1, x: xs[i], y: ys[i], yhat: reg.b0 + reg.b1 * xs[i] });
    return out;
  }, [xs, ys, reg.b0, reg.b1]);

  async function runAll() {
    if (!isPaid) {
      const u = await peekUsage("econ");
         if (!u.allowed) {
         await incrementUsage("econ");
        setUpgrade(true);
        return;
      }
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
      dataset: { x: xRaw, y: yRaw },
      tests: { mu0, sigma, nSample, xbar, pHat, p0, nProp },
      macro: { cpi0, cpi1, gdp0, gdp1 },
      elasticity: { q0, q1, pDemand0, pDemand1 },
    };

    const ins = await supabase.from("projects").insert({
      owner_id: s.user.id,
      product: "econ",
      name: "Econ workbook",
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
            <div className="text-xl font-extrabold tracking-tight">Econ & Econometrics</div>
            <div className="mt-1 text-sm text-zinc-600">Manual-entry calculators for exams and professional work</div>
          </div>
          <div className="text-xs text-zinc-600">Tier: <span className="font-semibold text-zinc-900">{ready ? tier : "…"}</span></div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={runAll} className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">Run</button>
          <RequirePaidAction onPaidClick={saveProject}>
            <span className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">Save workbook</span>
          </RequirePaidAction>
          {status ? <div className="self-center text-xs text-zinc-600">{status}</div> : null}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">
            Summary stats (two series)
            <Tip text="Enter two lists. We compute mean, variance, standard deviation, covariance and correlation." />
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3">
            <label className="text-xs text-zinc-600">
              X values (space/comma separated)
              <textarea className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" rows={3} value={xRaw} onChange={(e) => setXRaw(e.target.value)} />
            </label>
            <label className="text-xs text-zinc-600">
              Y values (space/comma separated)
              <textarea className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" rows={3} value={yRaw} onChange={(e) => setYRaw(e.target.value)} />
            </label>

            <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="text-xs text-zinc-500">X mean</div><div className="mt-1 font-semibold">{fmt(statsX.mean, 4)}</div>
                <div className="mt-2 text-xs text-zinc-500">X sd</div><div className="mt-1 font-semibold">{fmt(statsX.sd, 4)}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <div className="text-xs text-zinc-500">Y mean</div><div className="mt-1 font-semibold">{fmt(statsY.mean, 4)}</div>
                <div className="mt-2 text-xs text-zinc-500">Y sd</div><div className="mt-1 font-semibold">{fmt(statsY.sd, 4)}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-3">
                <div className="text-xs text-zinc-500">Corr(X,Y)</div><div className="mt-1 font-semibold">{fmt(rxy, 4)}</div>
                <div className="mt-2 text-xs text-zinc-500">OLS slope β1</div><div className="mt-1 font-semibold">{fmt(reg.b1, 4)}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-3">
                <div className="text-xs text-zinc-500">Intercept β0</div><div className="mt-1 font-semibold">{fmt(reg.b0, 4)}</div>
                <div className="mt-2 text-xs text-zinc-500">R²</div><div className="mt-1 font-semibold">{fmt(reg.r2, 4)}</div>
              </div>
            </div>
          </div>

          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={seriesData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="i" />
                <YAxis />
                <RTooltip />
                <Line type="monotone" dataKey="y" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="yhat" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 text-xs text-zinc-600">Shows Y and fitted Ŷ. Use slope/intercept for prediction.</div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">
            Hypothesis tests
            <Tip text="Core z-tests for means (known σ) and proportions. Useful for exam practice and quick checks." />
          </div>

          <div className="mt-3 grid grid-cols-1 gap-4">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-sm font-semibold text-zinc-900">Mean z-test</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs text-zinc-600">μ0<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={mu0} onChange={(e) => setMu0(n(e.target.value))} /></label>
                <label className="text-xs text-zinc-600">σ<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={sigma} onChange={(e) => setSigma(Math.max(0.000001, n(e.target.value)))} /></label>
                <label className="text-xs text-zinc-600">n<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={nSample} onChange={(e) => setNSample(Math.max(1, Math.floor(n(e.target.value))))} /></label>
                <label className="text-xs text-zinc-600">x̄<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={xbar} onChange={(e) => setXbar(n(e.target.value))} /></label>
              </div>
              <div className="mt-3 text-sm">
                <span className="text-zinc-600">Z = </span>
                <span className="font-semibold">{fmt(zMean, 4)}</span>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="text-sm font-semibold text-zinc-900">Proportion z-test</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs text-zinc-600">p̂<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={pHat} onChange={(e) => setPHat(n(e.target.value))} /></label>
                <label className="text-xs text-zinc-600">p0<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={p0} onChange={(e) => setP0(n(e.target.value))} /></label>
                <label className="text-xs text-zinc-600">n<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={nProp} onChange={(e) => setNProp(Math.max(1, Math.floor(n(e.target.value))))} /></label>
                <div />
              </div>
              <div className="mt-3 text-sm">
                <span className="text-zinc-600">Z = </span>
                <span className="font-semibold">{fmt(zProp, 4)}</span>
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
            <div className="text-sm font-semibold text-zinc-900">Macro quick calcs</div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-xs text-zinc-600">CPI₀<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={cpi0} onChange={(e) => setCpi0(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">CPI₁<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={cpi1} onChange={(e) => setCpi1(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">GDP₀<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={gdp0} onChange={(e) => setGdp0(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">GDP₁<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={gdp1} onChange={(e) => setGdp1(n(e.target.value))} /></label>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-xl border border-zinc-200 bg-white p-3">
                <div className="text-xs text-zinc-500">Inflation</div>
                <div className="mt-1 font-semibold">{fmtPct(inflation, 2)}</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-white p-3">
                <div className="text-xs text-zinc-500">GDP growth</div>
                <div className="mt-1 font-semibold">{fmtPct(gdpGrowth, 2)}</div>
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="text-sm font-semibold text-zinc-900">
              Elasticity (midpoint)
              <Tip text="Price elasticity of demand using midpoint method: (ΔQ/Qavg)/(ΔP/Pavg)." />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-xs text-zinc-600">Q₀<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={q0} onChange={(e) => setQ0(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">Q₁<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={q1} onChange={(e) => setQ1(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">P₀<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={pDemand0} onChange={(e) => setPDemand0(n(e.target.value))} /></label>
              <label className="text-xs text-zinc-600">P₁<input className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm" value={pDemand1} onChange={(e) => setPDemand1(n(e.target.value))} /></label>
            </div>
            <div className="mt-3 text-sm"><span className="text-zinc-600">Elasticity ≈ </span><span className="font-semibold">{fmt(elasticity, 4)}</span></div>
          </div>
        </div>
      </div>
    </main>
  );
}

export default function EconPage() {
  return (
    <RequireAuth>
      <EconInner />
    </RequireAuth>
  );
}
