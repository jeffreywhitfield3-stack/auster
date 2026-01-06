"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase-browser";

type AuthState =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "error"; message: string };

export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const supabase = useMemo(() => {
    try {
      return supabaseBrowser();
    } catch (e: any) {
      // If env vars are missing, supabase client creation can throw.
      return null;
    }
  }, []);

  const [state, setState] = useState<AuthState>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | null = null;

    async function run() {
      try {
        if (!supabase || !(supabase as any)?.auth) {
          throw new Error(
            "Supabase client failed to initialize. Check NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel env vars (Production + Preview)."
          );
        }

        const { data, error } = await supabase.auth.getSession();
        if (!alive) return;

        if (error) {
          throw new Error(error.message || "Failed to get session.");
        }

        if (!data?.session) {
          router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`);
          return;
        }

        setState({ status: "ready" });

        const sub = supabase.auth.onAuthStateChange((_e: any, s: any) => {
          if (!s) router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`);
        });

        unsubscribe = () => {
          try {
            sub?.data?.subscription?.unsubscribe?.();
          } catch {}
        };
      } catch (e: any) {
        if (!alive) return;
        setState({
          status: "error",
          message: e?.message ? String(e.message) : "Unknown auth initialization error.",
        });
      }
    }

    run();

    return () => {
      alive = false;
      if (unsubscribe) unsubscribe();
    };
  }, [supabase, router, pathname]);

  if (state.status === "loading") {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="text-sm font-semibold text-zinc-900">Loading…</div>
          <div className="mt-2 text-sm text-zinc-600">Checking session.</div>
        </div>
      </main>
    );
  }

  if (state.status === "error") {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 shadow-sm">
          <div className="text-sm font-semibold text-red-900">Auth error</div>
          <div className="mt-2 text-sm text-red-800 whitespace-pre-wrap">{state.message}</div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => router.refresh()}
              className="rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-900 hover:bg-red-100"
            >
              Retry
            </button>
            <button
              onClick={() => router.replace(`/login?next=${encodeURIComponent(pathname || "/")}`)}
              className="rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-900 hover:bg-red-100"
            >
              Go to login
            </button>
          </div>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
