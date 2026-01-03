import Link from "next/link";

function Card({ title, price, items, cta }: { title: string; price: string; items: string[]; cta: string }) {
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
      <div className="text-sm font-semibold text-zinc-900">{title}</div>
      <div className="mt-3 text-3xl font-extrabold tracking-tight">{price}</div>
      <div className="mt-4 space-y-2 text-sm text-zinc-700">
        {items.map((t) => (
          <div key={t} className="flex gap-2">
            <span className="mt-[2px] inline-block h-2 w-2 rounded-full bg-zinc-900" />
            <span>{t}</span>
          </div>
        ))}
      </div>
      <Link href={cta} className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800">
        Continue
      </Link>
    </div>
  );
}

export default function PricingPage() {
  return (
    <main className="mx-auto max-w-6xl p-6">
      <div className="rounded-3xl border border-zinc-200 bg-white p-8 shadow-sm">
        <div className="text-2xl font-extrabold tracking-tight">Pricing</div>
        <div className="mt-2 max-w-3xl text-sm text-zinc-600">
          Everyone can see the tools. Logged-in users can run them for free with limits. Paid plans unlock unlimited usage and all advanced features:
          saving projects, exporting CSV/PDF, and scenario creation.
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card
          title="Auster Pro"
          price="$19.00 / month"
          items={[
            "Unlimited runs across all products",
            "Save projects & progress",
            "Export CSV/PDF",
            "Scenario grids & snapshots",
          ]}
          cta="/login?next=/"
        />
        <Card
          title="Auster Advanced"
          price="$39.00 / month"
          items={[
            "Everything in Pro",
            "More scenario presets & sensitivity grids",
            "Extra metrics panels & analytics views",
            "Priority UI features (future)",
          ]}
          cta="/login?next=/"
        />
        <Card
          title="Auster Unlimited"
          price="$250.00 lifetime"
          items={[
            "Lifetime unlimited runs",
            "Everything in Advanced",
            "Best value for power users",
            "No recurring billing",
          ]}
          cta="/login?next=/"
        />
      </div>

      <div className="mt-8 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="text-sm font-semibold text-zinc-900">Billing note</div>
        <div className="mt-2 text-sm text-zinc-600">
          Stripe checkout can be connected later. For now, you can manually upgrade a user by setting their tier in Supabase:
          <span className="ml-2 rounded-lg bg-zinc-100 px-2 py-1 font-mono text-[12px] text-zinc-800">user_entitlements.tier</span>.
        </div>
      </div>
    </main>
  );
}
