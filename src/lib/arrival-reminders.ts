import "server-only";
import { randomUUID } from "node:crypto";
import { getDome } from "@/data/domes";
import { BookingError } from "@/lib/booking-error";
import { addDays, todayInCostaRica } from "@/lib/date-range";
import { missingEmailConfig } from "@/lib/gmail-config.mjs";
import { arrivalKey, readArrivalDetails } from "@/lib/arrival-settings";
import { getPool, transaction, type Booking } from "@/lib/booking-db";
import { sendBookingMail } from "@/lib/booking-email";
import { arrivalEmail } from "@/lib/booking-email-content";
import { logServerError } from "@/lib/safe-log";

// Check-in is at 15:00 local time. Include late confirmations through arrival day.
const today = "(now() AT TIME ZONE 'America/Costa_Rica')::date";
const arrivalLeadDays = 2;
const dueAt = `((check_in - ${arrivalLeadDays} + time '15:00') AT TIME ZONE 'America/Costa_Rica')`;
const eligible = `kind = 'booking' AND status = 'confirmed' AND payment_provider = 'tilopay'
  AND payment_environment = 'Production' AND arrival_email_sent_at IS NULL
  AND check_in BETWEEN ${today} AND ${today} + ${arrivalLeadDays}`;

type Arrival = Pick<Booking, "id" | "dome" | "guest_name" | "guest_email" | "check_in" | "check_out">;

export async function sendArrivalTest(dome: unknown) {
  if (typeof dome !== "string" || !getDome(dome)) throw new BookingError("Domo desconocido.", 400);
  const key = arrivalKey();
  if (!key) throw new BookingError("Falta configurar la clave de cifrado de llegada.", 503);
  if (missingEmailConfig(process.env).length) throw new BookingError("Revisa la configuración de Gmail.", 503);
  const { rows: [settings] } = await getPool().query(
    "SELECT encrypted_details FROM dome_arrival_settings WHERE dome = $1", [dome]);
  if (!settings) throw new BookingError("Guarda primero los datos de llegada de este domo.", 409);
  const details = readArrivalDetails(key, dome, settings.encrypted_details);
  const checkIn = addDays(todayInCostaRica(), arrivalLeadDays);
  const example: Arrival = {
    id: randomUUID(), dome, guest_name: "Administración", guest_email: process.env.SMTP_USER!.trim(),
    check_in: checkIn, check_out: addDays(checkIn, 1),
  };
  const content = arrivalEmail(example, details);
  try {
    await sendBookingMail(example, "arrival", { ...content, subject: `[PRUEBA] ${content.subject}` });
  } catch (error) {
    logServerError("Arrival test email failed", error);
    throw new BookingError("No se pudo confirmar el envío de prueba. Revisa Gmail antes de reintentar.", 502);
  }
}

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
