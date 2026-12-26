import { getAvailability, mergeRanges } from "@/lib/ical";
import { getLocalBlocked } from "@/lib/booking-db";
import { todayInCostaRica } from "@/lib/date-range";
import type { AvailabilityResponse } from "@/lib/availability-types";

export async function getCombinedAvailability(dome: string, forceRefresh = false): Promise<AvailabilityResponse> {
  const imported = await getAvailability(dome, forceRefresh);
  // Checkout and manual blocks require both feeds. Avoid waking Postgres when
  // availability is already unverifiable and do not present a partial calendar.
  if (imported.status !== "ready") return { ...imported, blocked: [] };
  const local = await getLocalBlocked(dome);
  const today = todayInCostaRica();
  const blocked = mergeRanges([...imported.blocked.filter((range) => range.end > today), ...local]);
  // Adjacent stays may form a single range extending into the past.
  if (blocked[0]?.start < today) blocked[0].start = today;
  return { ...imported, blocked };
}
