"use client";

import RequireAuth from "@/components/RequireAuth";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";

type ProjectRow = {
  id: string;
  product: "derivatives" | "econ" | "housing";
  name: string;
  created_at: string;
  updated_at: string;
};

function fmtDate(s: string) {
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : "—";
}

function ProjectsInner() {
  const supabase = useMemo(() => supabaseBrowser(), []);
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [status, setStatus] = useState("Loading…");

  useEffect(() => {
    let alive = true;
    (async () => {
      const sess = await supabase.auth.getSession();
      const s = sess.data.session;
      if (!s) return;

      const r = await supabase
        .from("projects")
        .select("id,product,name,created_at,updated_at")
        .eq("owner_id", s.user.id)
        .order("updated_at", { ascending: false });

      if (!alive) return;

      if (r.error) {
        setStatus(r.error.message);
        setRows([]);
        return;
      }

      setRows((r.data ?? []) as any);
      setStatus("");
    })();
    return () => {
      alive = false;
    };
  }, [supabase]);

  return (
    <main className="mx-auto max-w-6xl p-6">
      <div className="rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xl font-extrabold tracking-tight">Projects</div>
            <div className="mt-1 text-sm text-zinc-600">Saved workbooks and scenarios (paid feature)</div>
          </div>
          <Link href="/" className="rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:bg-zinc-50">
            Home
          </Link>
        </div>

        {status ? <div className="mt-4 text-sm text-zinc-600">{status}</div> : null}

        <div className="mt-6 grid grid-cols-1 gap-3">
          {rows.length === 0 && !status ? (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">No saved projects yet.</div>
          ) : null}

          {rows.map((p) => (
            <div key={p.id} className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-zinc-900">{p.name}</div>
                  <div className="mt-1 text-xs text-zinc-600">
                    {p.product} • created {fmtDate(p.created_at)} • updated {fmtDate(p.updated_at)}
                  </div>
                </div>
                <Link
                  href={p.product === "derivatives" ? "/products/derivatives" : p.product === "econ" ? "/products/econ" : "/products/housing"}
                  className="rounded-xl bg-zinc-900 px-3 py-2 text-sm font-semibold text-white hover:bg-zinc-800"
                >
                  Open tool
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}

export default function ProjectsPage() {
  return (
    <RequireAuth>
      <ProjectsInner />
    </RequireAuth>
  );
}
