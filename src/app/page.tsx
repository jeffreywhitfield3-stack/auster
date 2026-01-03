import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl p-6">
      <div className="rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="text-3xl font-extrabold tracking-tight">Auster</div>
        <div className="mt-2 max-w-2xl text-sm text-zinc-600">
          A practical toolkit for derivatives, economics/econometrics, and housing feasibility. Built for students, analysts, and operators.
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/products/derivatives" className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
            Open Derivatives Lab
          </Link>
          <Link href="/products/econ" className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">
            Open Econ & Econometrics
          </Link>
          <Link href="/products/housing" className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">
            Open Housing Feasibility
          </Link>
          <Link href="/pricing" className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">
            Pricing
          </Link>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold">Derivatives Lab</div>
          <div className="mt-2 text-sm text-zinc-600">
            Spreads, Greeks, payoff tables, scenario grids, live quotes, vol stats.
          </div>
          <Link href="/products/derivatives" className="mt-4 inline-flex rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
            Open
          </Link>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold">Econ & Econometrics</div>
          <div className="mt-2 text-sm text-zinc-600">
            Exam-ready calculators: OLS, tests, CI, elasticities, macro indicators.
          </div>
          <Link href="/products/econ" className="mt-4 inline-flex rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
            Open
          </Link>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold">Housing Feasibility</div>
          <div className="mt-2 text-sm text-zinc-600">
            Pro forma, DSCR, cap rate, amortization, IRR, sensitivity grids.
          </div>
          <Link href="/products/housing" className="mt-4 inline-flex rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
            Open
          </Link>
        </div>
      </div>

      <div className="mt-10" id="pricing">
        <div className="text-lg font-semibold">Pricing</div>
        <div className="mt-2 text-sm text-zinc-600">
          Free includes limited runs. Paid unlocks unlimited runs + saving + exporting + scenarios.
        </div>
        <div className="mt-4 flex gap-2">
          <Link href="/pricing" className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
            View plans
          </Link>
        </div>
      </div>
    </main>
  );
}
