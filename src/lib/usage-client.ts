"use client";

import { supabaseBrowser } from "@/lib/supabase-browser";

export async function incrementUsage(product: "derivatives" | "econ" | "housing") {
  const supabase = supabaseBrowser();
  const sess = await supabase.auth.getSession();
  const s = sess.data.session;
  if (!s) return { allowed: false, reason: "not_authed" as const };

  const uid = s.user.id;
  const periodStart = new Date().toISOString().slice(0, 10);
  const productScope = `product:${product}`;
  const globalScope = "global";
  const maxProduct = 5;
  const maxGlobal = 15;

  const getOrCreate = async (scope: string) => {
    const row = await supabase
      .from("usage_counters")
      .upsert({ user_id: uid, scope, period_start: periodStart, count: 0 }, { onConflict: "user_id,scope,period_start" })
      .select("count")
      .maybeSingle();
    return Number(row.data?.count ?? 0);
  };

  const gCount = await getOrCreate(globalScope);
  const pCount = await getOrCreate(productScope);

  if (gCount >= maxGlobal) return { allowed: false, reason: "global_limit" as const };
  if (pCount >= maxProduct) return { allowed: false, reason: "product_limit" as const };

  const bump = async (scope: string) => {
    const cur = await supabase
      .from("usage_counters")
      .select("count")
      .eq("user_id", uid)
      .eq("scope", scope)
      .eq("period_start", periodStart)
      .maybeSingle();

    const next = Number(cur.data?.count ?? 0) + 1;
    await supabase
      .from("usage_counters")
      .update({ count: next, updated_at: new Date().toISOString() })
      .eq("user_id", uid)
      .eq("scope", scope)
      .eq("period_start", periodStart);

    return next;
  };

  const gNext = await bump(globalScope);
  const pNext = await bump(productScope);

  return {
    allowed: true,
    reason: "ok" as const,
    remainingProduct: maxProduct - pNext,
    remainingGlobal: maxGlobal - gNext,
  };
}
