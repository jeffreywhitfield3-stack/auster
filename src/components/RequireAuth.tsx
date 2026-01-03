"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase-browser";

export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = useMemo(() => supabaseBrowser(), []);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;

    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!alive) return;

      if (!data.session) {
        router.replace(`/login?next=${encodeURIComponent("/")}`);
        return;
      }

      setReady(true);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((_e: any, s: any) => {
      if (!s) router.replace(`/login?next=${encodeURIComponent("/")}`);
    });

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, router, pathname]);

  if (!ready) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">Loading…</div>
          <div className="mt-2 text-sm text-zinc-600">Checking session.</div>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
