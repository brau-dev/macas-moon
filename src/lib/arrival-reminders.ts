import "server-only";
import { arrivalKey, readArrivalDetails } from "@/lib/arrival-settings";
import { getPool, transaction, type Booking } from "@/lib/booking-db";
import { sendBookingMail } from "@/lib/booking-email";
import { arrivalEmail } from "@/lib/booking-email-content";
import { logServerError } from "@/lib/safe-log";

// Check-in is at 15:00 local time. Include late confirmations through arrival day.
const today = "(now() AT TIME ZONE 'America/Costa_Rica')::date";
const dueAt = "((check_in - 1 + time '15:00') AT TIME ZONE 'America/Costa_Rica')";
const eligible = `kind = 'booking' AND status = 'confirmed' AND payment_provider = 'tilopay'
  AND payment_environment = 'Production' AND arrival_email_sent_at IS NULL
  AND check_in BETWEEN ${today} AND ${today} + 1`;

type Arrival = Pick<Booking, "id" | "dome" | "guest_name" | "guest_email" | "check_in" | "check_out">;

async function deliver(id: string, key: Buffer) {
  return transaction(async client => {
    // Recheck cancellation and delivery under the same lock used by confirmation.
    const { rows: [booking] } = await client.query<Arrival>(`SELECT id, dome, guest_name, guest_email,
      check_in::text, check_out::text FROM reservations
      WHERE id = $1 AND ${eligible} AND ${dueAt} <= now() FOR UPDATE`, [id]);
    if (!booking) return false;
    const { rows: [settings] } = await client.query(
      "SELECT encrypted_details FROM dome_arrival_settings WHERE dome = $1 FOR SHARE", [booking.dome]);
    if (!settings) throw new Error("Missing arrival settings");
    const details = readArrivalDetails(key, booking.dome, settings.encrypted_details);
    await sendBookingMail(booking, "arrival", arrivalEmail(booking, details));
    await client.query("UPDATE reservations SET arrival_email_sent_at = now() WHERE id = $1", [id]);
    return true;
  });
}

export async function sendArrivalReminders(deadline: number) {
  const result = { sent: 0, failures: 0, next: Infinity };
  const key = arrivalKey();
  if (!key || process.env.TILOPAY_EXPECTED_ENVIRONMENT !== "Production" ||
    process.env.NEXT_PUBLIC_BOOKING_TEST_MODE === "true") return result;
  try {
    const { rows } = await getPool().query<{ id: string; due_at: Date; due: boolean }>(
      `SELECT id, ${dueAt} AS due_at, ${dueAt} <= now() AS due FROM reservations
       WHERE ${eligible} ORDER BY check_in, id LIMIT 10`);
    for (const row of rows) {
      if (!row.due) {
        result.next = row.due_at.getTime();
        break;
      }
      if (Date.now() > deadline) break;
      try {
        if (await deliver(row.id, key)) result.sent++;
      } catch (error) {
        result.failures++;
        logServerError("Arrival reminder pending", error);
      }
    }
  } catch (error) {
    result.failures++;
    logServerError("Arrival reminder lookup failed", error);
  }
  return result;
}
