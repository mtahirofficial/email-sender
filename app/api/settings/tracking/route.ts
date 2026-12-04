import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isAdminUser } from "@/lib/admin";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!isAdminUser(user)) return NextResponse.json({ error: "Email tracking settings are currently admin-only." }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (typeof body?.track_new_emails !== "boolean" || typeof body?.track_replies !== "boolean" || typeof body?.track_followups !== "boolean") {
    return NextResponse.json({ error: "Choose whether to track new emails, replies, and follow-ups." }, { status: 400 });
  }

  const { error } = await supabase.from("email_tracking_preferences").upsert({
    user_id: user.id,
    track_new_emails: body.track_new_emails,
    track_replies: body.track_replies,
    track_followups: body.track_followups,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });

  if (error) {
    console.error("Could not save email tracking preferences:", error);
    return NextResponse.json({ error: "Could not save tracking settings. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
