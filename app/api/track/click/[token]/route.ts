import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("email_tracking_links")
    .select("destination_url, tracking:email_message_tracking(token)")
    .eq("token", token)
    .maybeSingle();

  if (error || !data || !/^https?:\/\//i.test(data.destination_url)) {
    return new NextResponse("Link unavailable", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const related = data.tracking as unknown as { token: string } | { token: string }[] | null;
  const tracking = Array.isArray(related) ? related[0] : related;
  if (tracking?.token) {
    const { error: signalError } = await admin.rpc("record_email_tracking_signal", { p_token: tracking.token });
    if (signalError) console.error("email link signal could not be recorded:", signalError);
  }

  return NextResponse.redirect(new URL(data.destination_url), 302);
}
