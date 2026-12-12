import { NextResponse } from "next/server";
import { requireAdmin, requireSameOrigin } from "@/lib/admin-auth";
import { adminError, privateHeaders, readAdminJson } from "@/lib/admin-http";
import { saveArrivalDetails } from "@/lib/arrival-settings";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    await requireAdmin();
    const updatedAt = await saveArrivalDetails(await readAdminJson(request));
    return NextResponse.json({ updatedAt }, { headers: privateHeaders });
  } catch (error) { return adminError(error); }
}
