import { sendArrivalReminders } from "@/lib/arrival-reminders";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getPool, getBooking, bookingColumns, releaseExpiredNights, transaction, type Booking } from "@/lib/booking-db";
import { reconcilePayment } from "@/lib/reservation-service";
import { sendConfirmation } from "@/lib/booking-email";
import { closeInactivePaymentLink } from "@/lib/tilopay";
import { logServerError } from "@/lib/safe-log";
import { missingEmailConfig } from "@/lib/gmail-config.mjs";
import { IDLE_RECONCILIATION_MS, reconciliationActivityKey, reconciliationActivityStore } from "@/lib/reconciliation-activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Keep fast retries while an open link or an authenticated payment attempt
// still needs attention. A closed link with no known attempt gets one check
// after closure/expiry and then hourly reviews within the same seven days.
// Align routine checks to UTC hour boundaries so links closed at different
// minutes share one database wake-up. The first follow-up can be earlier.
const paymentQueue = `WITH candidates AS (
  SELECT id, status, created_at, payment_checked_at, payment_link_checked_at,
    GREATEST(payment_link_closed_at, cancelled_at, CASE WHEN status = 'expired' AND expires_at <= now()
      THEN expires_at END) AS last_transition,
    (payment_link_id IS NOT NULL AND payment_link_closed_at IS NULL AND payment_link_consumed_at IS NULL) AS open_link,
    COALESCE(payment_link_expires_at, expires_at) AS link_deadline,
    COALESCE(payment_issue IS NULL AND created_at > now() - interval '7 days'
      AND (status = 'expired' OR cancelled_from_status IN ('pending','expired')), false) AS verify_late
  FROM reservations
  WHERE payment_provider = 'tilopay' AND payment_environment = $1
    AND status IN ('pending','expired','cancelled')
), priorities AS (
  SELECT *, (status = 'pending' OR verify_late) AS verify_payment,
    (payment_checked_at IS NULL OR payment_checked_at < last_transition) AS first_review,
    (status = 'pending' OR open_link OR (verify_late AND EXISTS (
      SELECT 1 FROM reservation_payment_attempts AS attempt WHERE attempt.reservation_id = candidates.id
    ))) AS urgent,
    (open_link AND (status <> 'pending' OR link_deadline <= now())
      AND (payment_link_checked_at IS NULL OR payment_link_checked_at < now() - interval '2 minutes')) AS close_link
  FROM candidates
  WHERE status = 'pending' OR open_link OR verify_late
), queue AS (
  SELECT *, CASE
    WHEN close_link OR (verify_payment AND (urgent OR first_review)) THEN now()
    WHEN verify_payment THEN date_trunc('hour', payment_checked_at, 'UTC') + interval '1 hour'
  END AS due_at
  FROM priorities
)`;

const unsentEmail = `kind = 'booking' AND status = 'confirmed' AND payment_environment = $1 AND
  (confirmation_email_sent_at IS NULL OR (owner_notification_required AND owner_notification_sent_at IS NULL))`;

export async function POST(request: Request) {
  if (process.env.BOOKING_RECONCILE_ENABLED !== "true") return new Response(null, { status: 204 });
  const expected = process.env.BOOKING_RECONCILE_SECRET;
  const received = request.headers.get("x-reconcile-secret") ?? "";
  if (!expected || expected.length < 32 || Buffer.byteLength(received) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(received), Buffer.from(expected))) {
    return new Response(null, { status: 404 });
  }

  const activityKey = reconciliationActivityKey();
  let activity: ReturnType<typeof reconciliationActivityStore> = null;
  let activityEtag: string | null = null;
  try {
    const store = reconciliationActivityStore();
    if (store) {
      const snapshot = await store.getWithMetadata(activityKey, { type: "json" });
      const idleUntil = snapshot?.data?.idleUntil;
      const now = Date.now();
      // A malformed hint must never suppress the recovery sweep.
      if (typeof idleUntil === "number" && idleUntil > now && idleUntil <= now + IDLE_RECONCILIATION_MS) {
        return new Response(null, { status: 204 });
      }
      activity = store;
      activityEtag = snapshot?.etag ?? null;
    }
  } catch {
    console.warn("Reconciliation activity read failed");
  }

  try {
    // Tilopay may no longer return detail after a link is deleted. Expiration
    // must not depend on that API succeeding, or pending rows would live forever.
    // Only elapsed holds are released, under the same locks as new allocations.
    await transaction(releaseExpiredNights);
    const environment = process.env.TILOPAY_EXPECTED_ENVIRONMENT;
    const pending = await getPool().query<{ id: string; verify_payment: boolean; close_link: boolean }>(
      `${paymentQueue}
       SELECT id, verify_payment, close_link FROM queue WHERE due_at <= now()
       ORDER BY CASE WHEN status = 'pending' THEN 0 WHEN urgent THEN 1 WHEN first_review THEN 2 ELSE 3 END,
         CASE WHEN verify_payment THEN payment_checked_at ELSE payment_link_checked_at END ASC NULLS FIRST,
         created_at, id LIMIT 20`, [environment]);
    const emailConfigured = missingEmailConfig(process.env).length === 0;
    const deadline = Date.now() + 18_000;
    const [payments, emails, arrivals] = await Promise.all([
      reconcilePayments(pending.rows, deadline),
      emailConfigured ? retryEmails(deadline, environment) : { checked: 0, failures: 0 },
      emailConfigured ? sendArrivalReminders(deadline) : { sent: 0, failures: 0, next: Infinity },
    ]);
    // Read the remaining work, including work created by this cycle or by a
    // concurrent webhook, before allowing the database to go idle.
    const { rows: [remaining] } = await getPool().query<{
      urgent_payment: boolean; next_review_at: Date | null; recent_email: boolean;
    }>(`${paymentQueue}
      SELECT COALESCE(bool_or(urgent), false) AS urgent_payment,
        min(due_at) FILTER (WHERE NOT urgent) AS next_review_at,
        ($2::boolean AND EXISTS (
          SELECT 1 FROM reservations WHERE ${unsentEmail} AND confirmed_at > now() - interval '15 minutes'
        )) AS recent_email
      FROM queue`, [environment, emailConfigured]);
    const now = Date.now();
    const idleUntil = Math.min(now + IDLE_RECONCILIATION_MS, arrivals.next, remaining.next_review_at?.getTime() ?? Infinity);
    const idle = !remaining.urgent_payment && !remaining.recent_email && idleUntil > now;
    const failures = payments.failures + emails.failures + arrivals.failures;
    if (activity && idle) {
      try {
        // A booking signal can arrive while the database is being checked.
        await activity.setJSON(activityKey, { idleUntil },
          activityEtag === null ? { onlyIfNew: true } : { onlyIfMatch: activityEtag });
      } catch {
        console.warn("Reconciliation activity write failed");
      }
    }
    const report = {
      checked: payments.checked,
      emailRetries: emails.checked,
      failures,
      idle,
    };
    console.info("Reservation reconciliation database cycle", {
      ...report, arrivalsSent: arrivals.sent, arrivalFailures: arrivals.failures, urgentPayment: remaining.urgent_payment, recentEmail: remaining.recent_email,
    });
    return NextResponse.json(report);
  } catch (error) {
    logServerError("Scheduled reconciliation failed", error);
    return NextResponse.json({ error: "Reconciliation failed" }, { status: 503 });
  }
}

async function reconcilePayments(rows: { id: string; verify_payment: boolean; close_link: boolean }[], deadline: number) {
  let checked = 0;
  let failures = 0;
  for (const row of rows) {
    if (Date.now() > deadline) break;
    checked++;
    // A recorded late-payment incident requires human action, not repeated
    // consultations of the same approved charge. It remains visible in admin.
    try { if (row.verify_payment) await reconcilePayment(row.id); }
    catch (error) { failures++; logServerError("Payment reconciliation failed", error); }
    // Link cleanup is independent of payment-check failures and of the hold:
    // at its own deadline close the pending link without releasing nights.
    // Retry failed closures, including older links and late-payment incidents.
    if (!row.close_link) continue;
    try {
      const current = await getBooking(row.id);
      if (current) await closeInactivePaymentLink(current);
    }
    catch (error) { failures++; logServerError("Expired payment link cleanup failed", error); }
  }
  return { checked, failures };
}

// Run mail independently so slow provider queries cannot consume its whole budget.
async function retryEmails(deadline: number, environment: string | undefined) {
  let checked = 0;
  let failures = 0;
  const unsent = await getPool().query<Booking>(`SELECT ${bookingColumns}
    FROM reservations WHERE ${unsentEmail}
    ORDER BY (confirmed_at > now() - interval '15 minutes') DESC NULLS LAST, confirmed_at LIMIT 50`, [environment]);
  for (const row of unsent.rows) {
    if (Date.now() > deadline) break;
    checked++;
    try { await sendConfirmation(row); }
    catch (error) { failures++; logServerError("Confirmation email retry failed", error); }
  }
  return { checked, failures };
}
