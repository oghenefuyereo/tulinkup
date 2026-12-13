import { NextResponse } from "next/server";
import { normalizeMarketplacePricing } from "@/lib/marketplacePricing.mjs";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const base = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const response = await fetch(base + "/api/tutors/pricing", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    const pricing = response.ok && data.success === true && normalizeMarketplacePricing(data.pricing);
    if (pricing) return NextResponse.json({ success: true, pricing }, { headers });
  } catch {}
  return NextResponse.json({ success: false, message: "Pricing configuration temporarily unavailable." }, { status: 503, headers });
}
