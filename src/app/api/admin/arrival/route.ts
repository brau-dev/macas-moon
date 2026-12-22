import { NextResponse } from "next/server";
import { requireAdmin, requireSameOrigin } from "@/lib/admin-auth";
import { adminError, privateHeaders, readAdminJson } from "@/lib/admin-http";
import { saveArrivalDetails } from "@/lib/arrival-settings";
import { sendArrivalTest } from "@/lib/arrival-reminders";
import { BookingError } from "@/lib/booking-error";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    await requireAdmin();
    const body = await readAdminJson(request);
    if ("action" in body) {
      if (body.action !== "send-test" || Object.keys(body).length !== 2) {
        throw new BookingError("Solicitud de prueba inválida.", 400);
      }
      await sendArrivalTest(body.dome);
      return NextResponse.json({ sent: true }, { headers: privateHeaders });
    }
    const status = await saveArrivalDetails(body);
    return NextResponse.json(status, { headers: privateHeaders });
  } catch (error) { return adminError(error); }
}
