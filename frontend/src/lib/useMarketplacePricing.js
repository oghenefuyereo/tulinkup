"use client";
import { useEffect, useState } from "react";
import { normalizeMarketplacePricing } from "./marketplacePricing.mjs";

// No stale default is used for pricing-dependent writes.
export function useMarketplacePricing(enabled = true) {
  const [rules, setRules] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch("/api/pricing", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        const next = response.ok && data.success === true && normalizeMarketplacePricing(data.pricing);
        if (!next) throw new Error("Unavailable");
        if (!controller.signal.aborted) setRules(next);
      })
      .catch(() => { if (!controller.signal.aborted) { setRules(null); setError(true); } });
    return () => controller.abort();
  }, [enabled]);
  return { rules, error };
}
