import { NextResponse } from "next/server";
import { getActiveDomeSlugs } from "@/lib/active-domes";
import { configuredBaseNightPrice } from "@/lib/nightly-pricing-db";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  const unavailable = () => NextResponse.json({ error: "Tarifas no configuradas" }, { status: 503, headers });
  const currency = process.env.BOOKING_CURRENCY;
  if (process.env.BOOKING_ENABLED !== "true" || !currency || !/^[A-Z]{3}$/.test(currency)) {
    return unavailable();
  }

  const perNight: Record<string, number> = {};
  for (const dome of getActiveDomeSlugs()) {
    const price = configuredBaseNightPrice(dome);
    if (price !== undefined) perNight[dome] = price;
  }
  if (Object.keys(perNight).length === 0) return unavailable();
  return NextResponse.json({ currency, perNight }, { headers });
}
