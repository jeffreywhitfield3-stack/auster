"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import RequireAuth from "@/components/RequireAuth";
import { useEntitlement } from "@/hooks/useEntitlement";
import { incrementUsage, peekUsage } from "@/lib/usage-client";
import { Badge, Button, Card, Container } from "@/components/ui";

// ---------- Types ----------
type Quote = {
  symbol: string;
  close: number;
  open?: number;
  high?: number;
  low?: number;
  date?: string;
  source?: string;
};

type OptionRow = {
  contractSymbol?: string;
  strike: number;
  bid?: number;
  ask?: number;
  lastPrice?: number;
  impliedVolatility?: number; // decimal, e.g. 0.25
  openInterest?: number;
  volume?: number;
  inTheMoney?: boolean;
};

type OptionsPayload = {
  symbol: string;
  expirations: string[];
  expiration: string;
  options: { calls: OptionRow[]; puts: OptionRow[] };
  spot?: number;
  cached?: boolean;
  stale?: boolean;
  source?: string;
};

type Leg = {
  id: string;
  side: "LONG" | "SHORT";
  type: "CALL" | "PUT";
  strike: number;
  premium: number; // per share
  qty: number; // contracts
  expiry?: string;
};

// ---------- Utils ----------
function uid() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}
function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
function safeNum(x: unknown): number | undefined {
  const n = typeof x === "number" ? x : typeof x === "string" ? Number(x) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
function fmtPx(n: number) {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(2);
}
function fmtMoney(n: number) {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
  return `$${n.toFixed(2)}`;
}
function fmtPct(n?: number, digits = 1) {
  if (n === undefined || !Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}
function isoTodayLocal(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
function parseISOToDate(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map((x) => Number(x));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return new Date(y, m - 1, d);
}
function daysToExpiry(iso: string): number | null {
  const dt = parseISOToDate(iso);
  if (!dt) return null;
  const now = new Date();
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const b = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}
function nearestStrike(strikes: number[], spot: number) {
  if (!strikes.length) return Math.round(spot);
  let best = strikes[0];
  let bestD = Math.abs(best - spot);
  for (const s of strikes) {
    const d = Math.abs(s - spot);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
function midPrice(row: OptionRow): number {
  const bid = safeNum(row.bid);
  const ask = safeNum(row.ask);
  if (bid !== undefined && ask !== undefined) return (bid + ask) / 2;
  const lp = safeNum(row.lastPrice);
  return lp ?? 0;
}
function spreadPct(row: OptionRow): number | null {
  const bid = safeNum(row.bid);
  const ask = safeNum(row.ask);
  if (bid === undefined || ask === undefined) return null;
  const mid = (bid + ask) / 2;
  if (!Number.isFinite(mid) || mid <= 0) return null;
  return (ask - bid) / mid;
}

// ---------- Payoff ----------
function legPayoffAtExpiry(spot: number, leg: Leg) {
  const dir = leg.side === "LONG" ? 1 : -1;
  const intrinsic =
    leg.type === "CALL" ? Math.max(0, spot - leg.strike) : Math.max(0, leg.strike - spot);
  const intrinsicDollars = intrinsic * 100 * leg.qty;
  const premiumDollars = leg.premium * 100 * leg.qty;
  return dir * (intrinsicDollars - premiumDollars);
}
function totalPayoffAtExpiry(spot: number, legs: Leg[]) {
  return legs.reduce((s, l) => s + legPayoffAtExpiry(spot, l), 0);
}
function computeBreakEvens(points: { spot: number; payoff: number }[]) {
  const bes: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!Number.isFinite(a.payoff) || !Number.isFinite(b.payoff)) continue;
    if (a.payoff === 0) bes.push(a.spot);
    if (b.payoff === 0) bes.push(b.spot);
    if ((a.payoff > 0 && b.payoff < 0) || (a.payoff < 0 && b.payoff > 0)) {
      const t = a.payoff / (a.payoff - b.payoff);
      bes.push(a.spot + t * (b.spot - a.spot));
    }
  }
  bes.sort((x, y) => x - y);
  const out: number[] = [];
  for (const x of bes) {
    if (!out.length || Math.abs(out[out.length - 1] - x) > 0.01) out.push(x);
  }
  return out;
}

// ---------- Real tooltip (click popover) ----------
function Tip({
  title,
  meaning,
  doWithIt,
}: {
  title: string;
  meaning: string;
  doWithIt: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (!open) return;
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex align-middle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-zinc-300 bg-white text-[10px] font-bold text-zinc-700"
        aria-label={`Help: ${title}`}
      >
        ?
      </button>

      {open ? (
        <div className="absolute left-0 top-6 z-50 w-80 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg">
          <div className="text-xs font-semibold text-zinc-900">{title}</div>
          <div className="mt-2 text-xs text-zinc-700 leading-5">
            <div className="font-semibold text-zinc-800">What it means</div>
            <div className="mt-1">{meaning}</div>

            <div className="mt-2 font-semibold text-zinc-800">What you can do with it</div>
            <div className="mt-1">{doWithIt}</div>
          </div>
        </div>
      ) : null}
    </span>
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-semibold text-zinc-800">
      {children}
    </span>
  );
}

function PayoffChart({
  points,
  spot,
  hasRun,
}: {
  points: { spot: number; payoff: number }[];
  spot: number;
  hasRun: boolean;
}) {
  const w = 860;
  const h = 260;
  const pad = 34;

  if (!hasRun || !points.length) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
        Run scenario to reveal payoff chart.
      </div>
    );
  }

  const xs = points.map((p) => p.spot);
  const ys = points.map((p) => p.payoff);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);

  const yPad = (yMax - yMin) * 0.1 || 1;
  const Ymin = yMin - yPad;
  const Ymax = yMax + yPad;

  const sx = (x: number) => pad + ((x - xMin) / (xMax - xMin || 1)) * (w - pad * 2);
  const sy = (y: number) => h - pad - ((y - Ymin) / (Ymax - Ymin || 1)) * (h - pad * 2);

  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.spot).toFixed(2)} ${sy(p.payoff).toFixed(2)}`)
    .join(" ");

  const bes = computeBreakEvens(points);
  const spotX = sx(spot);
  const zeroY = sy(0);

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-3">
        <div className="text-sm font-semibold text-zinc-900">
          Payoff at Expiration
          <Tip
            title="Payoff chart"
            meaning="This shows what your strategy would be worth at expiration at different stock prices. It ignores what happens before expiration (theta/IV changes)."
            doWithIt="Use it to compare downside risk, max profit, and break-even levels. For near-dated trades, keep an eye on wide spreads and low OI."
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Pill>Spot: {fmtPx(spot)}</Pill>
          {bes.length ? <Pill>Break-evens: {bes.slice(0, 3).map(fmtPx).join(", ")}{bes.length > 3 ? "…" : ""}</Pill> : <Pill>No break-even in range</Pill>}
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="block w-full">
        <line x1={pad} y1={zeroY} x2={w - pad} y2={zeroY} stroke="#e4e4e7" strokeWidth={1} />
        <line x1={spotX} y1={pad} x2={spotX} y2={h - pad} stroke="#e4e4e7" strokeWidth={1} />
        <path d={d} fill="none" stroke="#18181b" strokeWidth={2} />
        {bes.map((x, i) => (
          <circle key={i} cx={sx(x)} cy={sy(0)} r={4} fill="#18181b" />
        ))}
      </svg>

      <div className="px-5 pb-4 text-xs text-zinc-500">
        Break-evens are approximate (grid-based). Add/remove legs to see the curve update.
      </div>
    </div>
  );
}

// ---------- Main ----------
export default function DerivativesPage() {
  const { tier } = useEntitlement();

  const [ticker, setTicker] = useState("AAPL");
  const [status, setStatus] = useState<string | null>(null);
  const [hasRun, setHasRun] = useState(false);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);

  const [chain, setChain] = useState<OptionsPayload | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [loadingChain, setLoadingChain] = useState(false);

  // Expirations: fixed with placeholder option + validity enforcement
  const [selectedExpiry, setSelectedExpiry] = useState<string>("");
  const [expSort, setExpSort] = useState<"asc" | "desc">("asc");

  // Options UI: strike search + paging + OTM toggles
  const [strikeSearch, setStrikeSearch] = useState("");
  const [otmOnly, setOtmOnly] = useState(false);

  const [callsPage, setCallsPage] = useState(1);
  const [putsPage, setPutsPage] = useState(1);
  const PAGE_SIZE = 25;

  // Strategy legs
  const [legs, setLegs] = useState<Leg[]>([
    { id: uid(), side: "LONG", type: "CALL", strike: 100, premium: 2.5, qty: 1 },
  ]);

  // Payoff chart controls
  const [rangePct, setRangePct] = useState(0.25);
  const [steps, setSteps] = useState(101);

  const spot = useMemo(() => {
    if (quote?.close && Number.isFinite(quote.close)) return quote.close;
    if (chain?.spot && Number.isFinite(chain.spot)) return chain.spot;
    return 100;
  }, [quote, chain]);

  const expirations = useMemo(() => {
    const xs = chain?.expirations ?? [];
    const sorted = [...xs].sort((a, b) => a.localeCompare(b));
    return expSort === "asc" ? sorted : sorted.reverse();
  }, [chain, expSort]);

  // Ensure selectedExpiry is valid
  useEffect(() => {
    if (!chain?.expirations?.length) return;

    if (!selectedExpiry || !chain.expirations.includes(selectedExpiry)) {
      const fallback = chain.expiration || chain.expirations[0];
      if (fallback) setSelectedExpiry(fallback);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain]);

  // Keep default first leg near spot if still default-ish
  useEffect(() => {
    setLegs((prev) => {
      if (!prev.length) return prev;
      const first = prev[0];
      const nearDefault = Math.abs(first.strike - 100) < 0.0001;
      if (!nearDefault) return prev;
      return [{ ...first, strike: Math.round(spot) }, ...prev.slice(1)];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot]);

  async function fetchQuote(sym: string) {
    const s = sym.trim();
    if (!s) return;

    setLoadingQuote(true);
    setQuoteError(null);

    try {
      const r = await fetch(`/api/market/quote?symbol=${encodeURIComponent(s)}`, { cache: "no-store" });
      const text = await r.text();
      if (!r.ok) {
        setQuote(null);
        setQuoteError(`quote_failed (${r.status})`);
        return;
      }
      const data = JSON.parse(text) as Quote;
      const close = safeNum((data as any)?.close);
      if (close === undefined) {
        setQuote(null);
        setQuoteError("parse_failed");
        return;
      }
      setQuote({
        symbol: (data as any).symbol ?? s.toUpperCase(),
        close,
        open: safeNum((data as any).open),
        high: safeNum((data as any).high),
        low: safeNum((data as any).low),
        date: (data as any).date,
        source: (data as any).source,
      });
    } catch {
      setQuote(null);
      setQuoteError("quote_error");
    } finally {
      setLoadingQuote(false);
    }
  }

  async function fetchOptions(sym: string, expiry?: string) {
    const s = sym.trim();
    if (!s) return;

    setLoadingChain(true);
    setChainError(null);

    try {
      const url =
        `/api/market/options?symbol=${encodeURIComponent(s)}` +
        (expiry ? `&expiration=${encodeURIComponent(expiry)}` : "");

      const r = await fetch(url, { cache: "no-store" });
      const text = await r.text();

      if (!r.ok) {
        setChain(null);
        setChainError(`options_failed (${r.status})`);
        return;
      }

      const data = JSON.parse(text) as OptionsPayload;

      if (!data?.options?.calls || !data?.options?.puts || !Array.isArray(data.expirations)) {
        setChain(null);
        setChainError("parse_failed");
        return;
      }

      setChain(data);

      // If API chose an expiration, sync UI
      const chosen = data.expiration || data.expirations[0] || "";
      if (chosen) setSelectedExpiry(chosen);

      // reset paging when chain changes
      setCallsPage(1);
      setPutsPage(1);
    } catch {
      setChain(null);
      setChainError("options_error");
    } finally {
      setLoadingChain(false);
    }
  }

  // First load
  useEffect(() => {
    fetchQuote(ticker);
    fetchOptions(ticker, undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshMarketData() {
    const sym = ticker.trim().toUpperCase();
    setTicker(sym);
    setHasRun(false);
    setStatus(null);
    // do NOT clear selectedExpiry to "" (that breaks controlled select patterns)
    await Promise.all([fetchQuote(sym), fetchOptions(sym, selectedExpiry || undefined)]);
  }

  async function onChangeExpiry(next: string) {
    setSelectedExpiry(next);
    setHasRun(false);
    setStatus(null);
    await fetchOptions(ticker, next);
  }

  function updateLeg(id: string, patch: Partial<Leg>) {
    setLegs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    setHasRun(false);
  }
  function removeLeg(id: string) {
    setLegs((prev) => prev.filter((l) => l.id !== id));
    setHasRun(false);
  }
  function clearLegs() {
    setLegs([]);
    setHasRun(false);
  }
  function addBlankLeg() {
    const strikes =
      (chain?.options?.calls ?? []).map((x) => x.strike).filter((x) => Number.isFinite(x)) as number[];
    const strike = strikes.length ? nearestStrike(strikes, spot) : Math.round(spot);
    setLegs((prev) => [
      ...prev,
      { id: uid(), side: "LONG", type: "CALL", strike: Number(strike), premium: 0, qty: 1, expiry: selectedExpiry },
    ]);
    setHasRun(false);
  }
  function addLegFromChain(type: "CALL" | "PUT", row: OptionRow, side: "LONG" | "SHORT" = "LONG") {
    const prem = midPrice(row);
    setLegs((prev) => [
      ...prev,
      {
        id: uid(),
        side,
        type,
        strike: Number(row.strike),
        premium: Number(prem || 0),
        qty: 1,
        expiry: selectedExpiry || chain?.expiration,
      },
    ]);
    setHasRun(false);
  }

  // Payoff points
  const payoffPoints = useMemo(() => {
    const n = clamp(Math.round(steps), 51, 201);
    const r = clamp(rangePct, 0.05, 0.9);
    const start = spot * (1 - r);
    const end = spot * (1 + r);

    const pts: { spot: number; payoff: number }[] = [];
    for (let i = 0; i < n; i++) {
      const s = start + ((end - start) * i) / (n - 1);
      pts.push({ spot: s, payoff: totalPayoffAtExpiry(s, legs) });
    }
    return pts;
  }, [spot, rangePct, steps, legs]);

  const breakEvens = useMemo(() => computeBreakEvens(payoffPoints), [payoffPoints]);

  // Metrics
  const chainCalls = chain?.options?.calls ?? [];
  const chainPuts = chain?.options?.puts ?? [];

  const putCallOIRatio = useMemo(() => {
    const sum = (xs: OptionRow[]) => xs.reduce((s, x) => s + (Number(x.openInterest) || 0), 0);
    const pc = sum(chainPuts);
    const cc = sum(chainCalls);
    if (cc <= 0) return null;
    return pc / cc;
  }, [chainCalls, chainPuts]);

  const atmIV = useMemo(() => {
    if (!chainCalls.length && !chainPuts.length) return undefined;
    const strikes = [...chainCalls, ...chainPuts].map((x) => x.strike).filter(Number.isFinite) as number[];
    const atmK = nearestStrike(strikes, spot);

    const c = chainCalls.find((x) => Math.abs(x.strike - atmK) < 1e-9);
    const p = chainPuts.find((x) => Math.abs(x.strike - atmK) < 1e-9);

    const civ = safeNum(c?.impliedVolatility);
    const piv = safeNum(p?.impliedVolatility);
    if (civ !== undefined && piv !== undefined) return (civ + piv) / 2;
    return civ ?? piv;
  }, [chainCalls, chainPuts, spot]);

  const impliedMove = useMemo(() => {
    const exp = selectedExpiry || chain?.expiration;
    if (!exp || atmIV === undefined) return null;
    const d = daysToExpiry(exp);
    if (d === null) return null;
    const T = Math.max(1, d) / 365;
    const move = spot * atmIV * Math.sqrt(T);
    return { dollars: move, pct: move / spot, days: d };
  }, [selectedExpiry, chain, atmIV, spot]);

  // Filters for calls/puts
  const strikeQuery = strikeSearch.trim() ? Number(strikeSearch.trim()) : NaN;

  const filteredCalls = useMemo(() => {
    let xs = chainCalls.slice();
    if (Number.isFinite(strikeQuery)) xs = xs.filter((x) => Math.abs(x.strike - strikeQuery) < 1e-9);
    if (otmOnly) xs = xs.filter((x) => x.strike >= spot);
    xs.sort((a, b) => a.strike - b.strike);
    return xs;
  }, [chainCalls, strikeQuery, otmOnly, spot]);

  const filteredPuts = useMemo(() => {
    let xs = chainPuts.slice();
    if (Number.isFinite(strikeQuery)) xs = xs.filter((x) => Math.abs(x.strike - strikeQuery) < 1e-9);
    if (otmOnly) xs = xs.filter((x) => x.strike <= spot);
    xs.sort((a, b) => b.strike - a.strike);
    return xs;
  }, [chainPuts, strikeQuery, otmOnly, spot]);

  const callsTotalPages = Math.max(1, Math.ceil(filteredCalls.length / PAGE_SIZE));
  const putsTotalPages = Math.max(1, Math.ceil(filteredPuts.length / PAGE_SIZE));

  const callsPageRows = useMemo(() => {
    const p = clamp(callsPage, 1, callsTotalPages);
    const start = (p - 1) * PAGE_SIZE;
    return filteredCalls.slice(start, start + PAGE_SIZE);
  }, [filteredCalls, callsPage, callsTotalPages]);

  const putsPageRows = useMemo(() => {
    const p = clamp(putsPage, 1, putsTotalPages);
    const start = (p - 1) * PAGE_SIZE;
    return filteredPuts.slice(start, start + PAGE_SIZE);
  }, [filteredPuts, putsPage, putsTotalPages]);

  // 0DTE screener visibility
  const todayISO = isoTodayLocal();
  const isSPY = ticker.trim().toUpperCase() === "SPY";
  const selectedIsToday = (selectedExpiry || chain?.expiration) === todayISO;

  const coveredCallRows = useMemo(() => {
    if (!isSPY || !selectedIsToday) return [];
    return chainCalls
      .map((c) => {
        const mid = midPrice(c);
        const oi = Number(c.openInterest) || 0;
        const otm = (c.strike - spot) / spot;
        const premYield = mid / spot;
        return { c, mid, oi, otm, premYield };
      })
      .filter((x) => x.otm > 0)
      .sort((a, b) => b.premYield - a.premYield)
      .slice(0, 20);
  }, [isSPY, selectedIsToday, chainCalls, spot]);

  async function runScenario() {
    setStatus(null);

    const u = await peekUsage("derivatives");
    if (!u.allowed) {
      setHasRun(false);
      setStatus("Limit reached. Upgrade to continue.");
      return;
    }

    await incrementUsage("derivatives");
    setHasRun(true);

    if (tier === "free") {
      setStatus(`Computed (free). Remaining: ${u.remainingProduct} product, ${u.remainingTotal} total`);
    } else {
      setStatus("Computed (paid).");
    }
  }

  function liquidityLabel(row: OptionRow) {
    const sp = spreadPct(row);
    if (sp === null) return <span className="text-xs text-zinc-500">—</span>;
    if (sp > 0.5) return <span className="text-xs font-semibold text-red-700">Wide</span>;
    if (sp > 0.25) return <span className="text-xs font-semibold text-amber-700">Medium</span>;
    return <span className="text-xs font-semibold text-emerald-700">Tight</span>;
  }

  function pickTodayExpiryIfAvailable() {
    if (!expirations.length) return;
    const hasToday = expirations.includes(todayISO);
    if (hasToday) onChangeExpiry(todayISO);
  }

  return (
    <RequireAuth>
      <main className="pb-20 pt-10">
        <Container>
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-semibold text-zinc-900">Derivatives Lab</h1>
                <Badge>Options Studio</Badge>
              </div>
              <p className="mt-1 text-sm text-zinc-600">
                Build strategies with real chain data, then visualize payoff like a trading platform.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={refreshMarketData} disabled={loadingQuote || loadingChain}>
                {loadingQuote || loadingChain ? "Refreshing…" : "Refresh data"}
              </Button>
              <Button variant="primary" onClick={runScenario}>
                Run scenario
              </Button>
            </div>
          </div>

          {status ? (
            <div className="mb-6 rounded-xl border border-zinc-200 bg-white p-3 text-sm text-zinc-800">{status}</div>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Market */}
            <div className="lg:col-span-5">
              <Card className="p-6">
                <div className="text-base font-semibold text-zinc-900">Market</div>
                <div className="mt-1 text-sm text-zinc-600">Quote + options chain.</div>

                <div className="mt-4 grid gap-4">
                  <div className="grid gap-2">
                    <label className="text-sm font-semibold text-zinc-900">Ticker</label>
                    <div className="flex gap-2">
                      <input
                        value={ticker}
                        onChange={(e) => setTicker(e.target.value.toUpperCase())}
                        className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm outline-none focus:border-zinc-400"
                        placeholder="AAPL"
                      />
                      <Button variant="secondary" onClick={refreshMarketData}>
                        Load
                      </Button>
                    </div>
                    <div className="text-xs text-zinc-500">
                      Load pulls quote + chain. Usage counts only when you click <span className="font-semibold">Run scenario</span>.
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-zinc-500">Spot</div>
                      <div className="text-xs text-zinc-500">{quote?.date ? quote.date : ""}</div>
                    </div>
                    <div className="mt-1 text-3xl font-semibold text-zinc-900">{fmtPx(spot)}</div>
                    <div className="mt-2 text-xs text-zinc-600">
                      {quoteError ? (
                        <span className="font-semibold text-red-600">Quote error: {quoteError}</span>
                      ) : loadingQuote ? (
                        "Loading quote…"
                      ) : quote ? (
                        <>Source: {quote.source ?? "/api/market/quote"}</>
                      ) : (
                        "No quote yet."
                      )}
                    </div>
                  </div>

                  <div className="grid gap-2 rounded-2xl border border-zinc-200 bg-white p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-xs font-semibold text-zinc-700">
                        Selected expiry
                        <Tip
                          title="Expiration date"
                          meaning="This is the date the option contract stops existing. At expiration, options settle/exercise based on intrinsic value."
                          doWithIt="Choose shorter expirations for higher gamma/decay (more sensitive), longer expirations for more time value and slower decay."
                        />
                      </div>
                      {selectedExpiry ? <Pill>{selectedExpiry}</Pill> : <Pill>—</Pill>}
                      {chain?.cached ? <Pill>Cached</Pill> : null}
                      {chain?.stale ? <Pill>Stale fallback</Pill> : null}
                    </div>

                    <div className="mt-3 grid gap-2 text-xs text-zinc-700">
                      <div className="flex justify-between">
                        <span>
                          ATM IV
                          <Tip
                            title="ATM IV (At-the-money implied volatility)"
                            meaning="This is the market's priced-in yearly volatility near the current stock price. Higher IV usually means options are more expensive."
                            doWithIt="Use it to sanity-check premium levels. If IV is very high vs normal, selling premium may pay more but carries larger implied moves."
                          />
                        </span>
                        <span className="font-semibold">{fmtPct(atmIV, 1)}</span>
                      </div>

                      <div className="flex justify-between">
                        <span>
                          Implied move
                          <Tip
                            title="Implied move"
                            meaning="A rough estimate of how much the market expects the stock could move by expiration: spot × IV × √T."
                            doWithIt="Use it to pick strikes: selling a call beyond implied move usually reduces assignment probability; buying inside implied move is cheaper but needs direction."
                          />
                        </span>
                        <span className="font-semibold">
                          {impliedMove ? `±${fmtPx(impliedMove.dollars)} (${fmtPct(impliedMove.pct, 1)})` : "—"}
                        </span>
                      </div>

                      <div className="flex justify-between">
                        <span>
                          Put/Call OI ratio
                          <Tip
                            title="Put/Call Open Interest ratio"
                            meaning="Total put open interest divided by total call open interest for this expiry. It reflects positioning/hedging preferences, not a guaranteed signal."
                            doWithIt="High ratios can indicate heavier put activity. Combine it with price trend and IV to avoid over-interpreting it."
                          />
                        </span>
                        <span className="font-semibold">{putCallOIRatio === null ? "—" : putCallOIRatio.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>

                  {isSPY ? (
                    <div className="rounded-2xl border border-zinc-200 bg-white p-4">
                      <div className="text-sm font-semibold text-zinc-900">
                        0-DTE Covered Call Screener (SPY)
                        <Tip
                          title="0-DTE covered call screener"
                          meaning="Shows SPY calls expiring today (0DTE) ranked by premium yield. This is educational—NOT trade advice."
                          doWithIt="Use it to quickly find OTM strikes with decent premium and open interest. Prefer tight spreads and higher OI for execution quality."
                        />
                      </div>

                      {!selectedIsToday ? (
                        <div className="mt-2 text-sm text-zinc-700">
                          Select expiry <span className="font-semibold">{todayISO}</span> to show 0-DTE rows.
                          <div className="mt-2">
                            <Button variant="secondary" onClick={pickTodayExpiryIfAvailable} disabled={!expirations.includes(todayISO)}>
                              {expirations.includes(todayISO) ? "Set expiry to today" : "Today expiry not available"}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200">
                          <div className="grid grid-cols-5 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700">
                            <div>Strike</div>
                            <div className="text-right">Mid</div>
                            <div className="text-right">Yield</div>
                            <div className="text-right">OI</div>
                            <div className="text-right">Add</div>
                          </div>
                          <div className="divide-y divide-zinc-200 bg-white">
                            {coveredCallRows.length ? (
                              coveredCallRows.map((r) => (
                                <div key={r.c.strike} className="grid grid-cols-5 items-center px-3 py-2 text-sm text-zinc-800">
                                  <div className="font-medium">{fmtPx(r.c.strike)}</div>
                                  <div className="text-right">{fmtPx(r.mid)}</div>
                                  <div className="text-right font-semibold">{fmtPct(r.mid / spot, 2)}</div>
                                  <div className="text-right">{r.oi}</div>
                                  <div className="text-right">
                                    <button
                                      onClick={() => addLegFromChain("CALL", r.c, "SHORT")}
                                      className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50"
                                    >
                                      + Short Call
                                    </button>
                                  </div>
                                </div>
                              ))
                            ) : (
                              <div className="px-3 py-4 text-sm text-zinc-600">No 0-DTE calls returned.</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              </Card>
            </div>

            {/* Strategy */}
            <div className="lg:col-span-7">
              <Card className="p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-base font-semibold text-zinc-900">Strategy Builder</div>
                    <div className="mt-1 text-sm text-zinc-600">Add legs manually or from the chain.</div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={addBlankLeg}>
                      Add leg
                    </Button>
                    <Button variant="secondary" onClick={clearLegs}>
                      Clear
                    </Button>
                  </div>
                </div>

                <div className="mt-4 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                  <div className="grid grid-cols-12 gap-2 bg-zinc-50 px-4 py-3 text-xs font-semibold text-zinc-700">
                    <div className="col-span-2">Side</div>
                    <div className="col-span-2">Type</div>
                    <div className="col-span-2 text-right">Strike</div>
                    <div className="col-span-2 text-right">Premium</div>
                    <div className="col-span-2 text-right">Qty</div>
                    <div className="col-span-2 text-right">Action</div>
                  </div>

                  <div className="divide-y divide-zinc-200">
                    {legs.length ? (
                      legs.map((l) => (
                        <div key={l.id} className="grid grid-cols-12 items-center gap-2 px-4 py-3 text-sm text-zinc-800">
                          <div className="col-span-2">
                            <select
                              value={l.side}
                              onChange={(e) => updateLeg(l.id, { side: e.target.value as any })}
                              className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm outline-none focus:border-zinc-400"
                            >
                              <option value="LONG">Long</option>
                              <option value="SHORT">Short</option>
                            </select>
                          </div>

                          <div className="col-span-2">
                            <select
                              value={l.type}
                              onChange={(e) => updateLeg(l.id, { type: e.target.value as any })}
                              className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm outline-none focus:border-zinc-400"
                            >
                              <option value="CALL">Call</option>
                              <option value="PUT">Put</option>
                            </select>
                          </div>

                          <div className="col-span-2 text-right">
                            <input
                              type="number"
                              value={l.strike}
                              onChange={(e) => updateLeg(l.id, { strike: Number(e.target.value) })}
                              className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm text-right outline-none focus:border-zinc-400"
                            />
                          </div>

                          <div className="col-span-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={l.premium}
                              onChange={(e) => updateLeg(l.id, { premium: Number(e.target.value) })}
                              className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm text-right outline-none focus:border-zinc-400"
                            />
                          </div>

                          <div className="col-span-2 text-right">
                            <input
                              type="number"
                              min={1}
                              value={l.qty}
                              onChange={(e) => updateLeg(l.id, { qty: Math.max(1, Number(e.target.value)) })}
                              className="w-full rounded-xl border border-zinc-200 bg-white px-2 py-2 text-sm text-right outline-none focus:border-zinc-400"
                            />
                          </div>

                          <div className="col-span-2 flex justify-end">
                            <button
                              onClick={() => removeLeg(l.id)}
                              className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="px-4 py-6 text-sm text-zinc-600">
                        No legs yet. Add one or click from the chain.
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                    <div className="text-xs font-semibold text-zinc-500">
                      Payoff @ Spot
                      <Tip
                        title="Payoff @ Spot"
                        meaning="Your strategy payoff at expiration if the stock ended at the current spot price."
                        doWithIt="Quick sanity check: if you’re selling premium, make sure the payoff isn’t accidentally very negative at spot (unless intentional)."
                      />
                    </div>
                    <div className="mt-2 text-2xl font-semibold text-zinc-900">
                      {hasRun ? fmtMoney(totalPayoffAtExpiry(spot, legs)) : "—"}
                    </div>
                    <div className="mt-2 text-xs text-zinc-600">Expiration payoff.</div>
                  </div>

                  <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                    <div className="text-xs font-semibold text-zinc-500">
                      Break-evens
                      <Tip
                        title="Break-evens"
                        meaning="Prices where payoff crosses $0. Between break-evens, your payoff may be negative; outside, positive (depends on strategy)."
                        doWithIt="Use break-evens to understand what price movement you need. Compare them to implied move to judge realism."
                      />
                    </div>
                    <div className="mt-2 text-sm text-zinc-800">
                      {hasRun ? (breakEvens.length ? breakEvens.slice(0, 4).map(fmtPx).join(", ") : "None in range") : "—"}
                    </div>
                    <div className="mt-2 text-xs text-zinc-600">Approximate.</div>
                  </div>

                  <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
                    <div className="text-xs font-semibold text-zinc-500">Chart range</div>
                    <div className="mt-2 grid gap-2">
                      <input
                        type="number"
                        step="0.05"
                        value={rangePct}
                        onChange={(e) => setRangePct(Number(e.target.value))}
                        className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-400"
                      />
                      <input
                        type="number"
                        min={51}
                        max={201}
                        value={steps}
                        onChange={(e) => setSteps(Number(e.target.value))}
                        className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-400"
                      />
                    </div>
                    <div className="mt-2 text-xs text-zinc-600">Higher points = smoother line.</div>
                  </div>
                </div>

                <div className="mt-4">
                  <PayoffChart points={payoffPoints} spot={spot} hasRun={hasRun} />
                </div>
              </Card>
            </div>
          </div>

          {/* Options Chain */}
          <div className="mt-6">
            <Card className="p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-base font-semibold text-zinc-900">Options Chain</div>
                  <div className="mt-1 text-sm text-zinc-600">Strike search + paging + OTM toggle.</div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" onClick={() => setExpSort((s) => (s === "asc" ? "desc" : "asc"))}>
                    Sort expiry: {expSort === "asc" ? "Soonest" : "Latest"}
                  </Button>

                  <div className="text-xs text-zinc-500">Expiry</div>
                  <select
                    value={selectedExpiry}
                    onChange={(e) => onChangeExpiry(e.target.value)}
                    className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-400"
                    disabled={!expirations.length}
                  >
                    {!expirations.length ? <option value="">No expirations</option> : null}
                    {expirations.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>

                  <Button
                    variant="secondary"
                    onClick={() => fetchOptions(ticker, selectedExpiry || undefined)}
                    disabled={loadingChain}
                  >
                    Reload chain
                  </Button>
                </div>
              </div>

              {chainError ? (
                <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  Options error: {chainError}
                </div>
              ) : loadingChain ? (
                <div className="mt-4 rounded-xl border border-zinc-200 bg-white p-3 text-sm text-zinc-700">
                  Loading options chain…
                </div>
              ) : null}

              {/* Filters */}
              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="text-xs font-semibold text-zinc-700">Filters</div>
                <input
                  value={strikeSearch}
                  onChange={(e) => {
                    setStrikeSearch(e.target.value);
                    setCallsPage(1);
                    setPutsPage(1);
                  }}
                  placeholder="Strike search (e.g. 500)"
                  className="w-56 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-400"
                />
                <label className="flex items-center gap-2 text-xs text-zinc-700">
                  <input
                    type="checkbox"
                    checked={otmOnly}
                    onChange={(e) => {
                      setOtmOnly(e.target.checked);
                      setCallsPage(1);
                      setPutsPage(1);
                    }}
                  />
                  OTM only
                  <Tip
                    title="OTM only"
                    meaning="Filters to out-of-the-money options: Calls with strike ≥ spot, Puts with strike ≤ spot."
                    doWithIt="Use this to quickly scan the strikes that are commonly used for covered calls (OTM calls) or cash-secured puts (OTM puts)."
                  />
                </label>

                <div className="ml-auto text-xs text-zinc-500">
                  Showing Calls: {filteredCalls.length} • Puts: {filteredPuts.length}
                </div>
              </div>

              <div className="mt-5 grid gap-6 lg:grid-cols-2">
                {/* Calls */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-semibold text-zinc-800">Calls</div>
                    <div className="text-xs text-zinc-500">
                      Page {callsPage} / {callsTotalPages}
                    </div>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                    <div className="grid grid-cols-8 bg-zinc-50 px-4 py-3 text-xs font-semibold text-zinc-700">
                      <div>Strike</div>
                      <div className="text-right">Bid</div>
                      <div className="text-right">Ask</div>
                      <div className="text-right">Mid</div>
                      <div className="text-right">
                        IV
                        <Tip
                          title="Implied Volatility (IV)"
                          meaning="IV is the volatility implied by option prices. Higher IV usually means higher premium."
                          doWithIt="Use IV to compare whether options look 'expensive' or 'cheap' relative to other expirations/strikes."
                        />
                      </div>
                      <div className="text-right">
                        OI
                        <Tip
                          title="Open Interest (OI)"
                          meaning="Number of option contracts currently open (not closed/exercised yet). Higher OI often means better liquidity."
                          doWithIt="Prefer higher OI when you care about entering/exiting smoothly, especially for 0DTE trades."
                        />
                      </div>
                      <div className="text-right">Liq</div>
                      <div className="text-right">Add</div>
                    </div>

                    <div className="divide-y divide-zinc-200">
                      {callsPageRows.map((c) => {
                        const bid = safeNum(c.bid);
                        const ask = safeNum(c.ask);
                        const mid = midPrice(c);
                        const wide = (() => {
                          const sp = spreadPct(c);
                          return sp !== null && sp > 0.35;
                        })();

                        return (
                          <div key={`${c.contractSymbol ?? "C"}-${c.strike}`} className="grid grid-cols-8 items-center px-4 py-3 text-sm text-zinc-800">
                            <div className="font-medium">{fmtPx(Number(c.strike))}</div>
                            <div className="text-right">{bid !== undefined ? fmtPx(bid) : "—"}</div>
                            <div className="text-right">{ask !== undefined ? fmtPx(ask) : "—"}</div>
                            <div className="text-right">{Number.isFinite(mid) ? fmtPx(mid) : "—"}</div>
                            <div className="text-right">{fmtPct(safeNum(c.impliedVolatility), 1)}</div>
                            <div className="text-right">{c.openInterest ?? "—"}</div>
                            <div className="text-right">{liquidityLabel(c)}</div>
                            <div className="text-right">
                              <div className="flex justify-end gap-2">
                                <button
                                  onClick={() => addLegFromChain("CALL", c, "LONG")}
                                  className="rounded-xl border border-zinc-200 bg-white px-2 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50"
                                >
                                  + Long
                                </button>
                                <button
                                  onClick={() => addLegFromChain("CALL", c, "SHORT")}
                                  className="rounded-xl border border-zinc-200 bg-white px-2 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50"
                                >
                                  + Short
                                </button>
                              </div>
                              {wide ? <div className="mt-1 text-[11px] font-semibold text-red-600 text-right">Wide spread</div> : null}
                            </div>
                          </div>
                        );
                      })}
                      {!callsPageRows.length ? (
                        <div className="px-4 py-6 text-sm text-zinc-600">No calls match your filters.</div>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <Button variant="secondary" onClick={() => setCallsPage((p) => Math.max(1, p - 1))} disabled={callsPage <= 1}>
                      Prev
                    </Button>
                    <Button variant="secondary" onClick={() => setCallsPage((p) => Math.min(callsTotalPages, p + 1))} disabled={callsPage >= callsTotalPages}>
                      Next
                    </Button>
                  </div>
                </div>

                {/* Puts */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-semibold text-zinc-800">Puts</div>
                    <div className="text-xs text-zinc-500">
                      Page {putsPage} / {putsTotalPages}
                    </div>
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
                    <div className="grid grid-cols-8 bg-zinc-50 px-4 py-3 text-xs font-semibold text-zinc-700">
                      <div>Strike</div>
                      <div className="text-right">Bid</div>
                      <div className="text-right">Ask</div>
                      <div className="text-right">Mid</div>
                      <div className="text-right">IV</div>
                      <div className="text-right">OI</div>
                      <div className="text-right">Liq</div>
                      <div className="text-right">Add</div>
                    </div>

                    <div className="divide-y divide-zinc-200">
                      {putsPageRows.map((p) => {
                        const bid = safeNum(p.bid);
                        const ask = safeNum(p.ask);
                        const mid = midPrice(p);
                        const wide = (() => {
                          const sp = spreadPct(p);
                          return sp !== null && sp > 0.35;
                        })();

                        return (
                          <div key={`${p.contractSymbol ?? "P"}-${p.strike}`} className="grid grid-cols-8 items-center px-4 py-3 text-sm text-zinc-800">
                            <div className="font-medium">{fmtPx(Number(p.strike))}</div>
                            <div className="text-right">{bid !== undefined ? fmtPx(bid) : "—"}</div>
                            <div className="text-right">{ask !== undefined ? fmtPx(ask) : "—"}</div>
                            <div className="text-right">{Number.isFinite(mid) ? fmtPx(mid) : "—"}</div>
                            <div className="text-right">{fmtPct(safeNum(p.impliedVolatility), 1)}</div>
                            <div className="text-right">{p.openInterest ?? "—"}</div>
                            <div className="text-right">{liquidityLabel(p)}</div>
                            <div className="text-right">
                              <div className="flex justify-end gap-2">
                                <button
                                  onClick={() => addLegFromChain("PUT", p, "LONG")}
                                  className="rounded-xl border border-zinc-200 bg-white px-2 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50"
                                >
                                  + Long
                                </button>
                                <button
                                  onClick={() => addLegFromChain("PUT", p, "SHORT")}
                                  className="rounded-xl border border-zinc-200 bg-white px-2 py-2 text-xs font-semibold text-zinc-900 hover:bg-zinc-50"
                                >
                                  + Short
                                </button>
                              </div>
                              {wide ? <div className="mt-1 text-[11px] font-semibold text-red-600 text-right">Wide spread</div> : null}
                            </div>
                          </div>
                        );
                      })}
                      {!putsPageRows.length ? (
                        <div className="px-4 py-6 text-sm text-zinc-600">No puts match your filters.</div>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <Button variant="secondary" onClick={() => setPutsPage((p) => Math.max(1, p - 1))} disabled={putsPage <= 1}>
                      Prev
                    </Button>
                    <Button variant="secondary" onClick={() => setPutsPage((p) => Math.min(putsTotalPages, p + 1))} disabled={putsPage >= putsTotalPages}>
                      Next
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </Container>
      </main>
    </RequireAuth>
  );
}