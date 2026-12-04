import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
const HEADERS = {
  "Content-Type": "image/gif",
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
  "X-Robots-Tag": "noindex, nofollow",
};

export async function GET(_request: NextRequest, props: { params: Promise<{ token: string; kind: string }> }) {
  const { token, kind } = await props.params;
  if ((kind === "img" || kind === "input-image") && /^[A-Za-z0-9_-]{32}$/.test(token)) {
    const admin = createAdminClient();
    const { error } = await admin.rpc("record_email_tracking_signal", { p_token: token });
    if (error) console.error("email open signal could not be recorded:", error);
  }
  return new NextResponse(GIF, { status: 200, headers: HEADERS });
}
