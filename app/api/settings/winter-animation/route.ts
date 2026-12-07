import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getWinterAnimationEnabled } from "@/lib/winter-preferences";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const enabled = await getWinterAnimationEnabled(supabase, user.id);
  return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "Choose whether winter animation is on or off." }, { status: 400 });

  const { error } = await supabase.from("winter_animation_preferences").upsert({
    user_id: user.id,
    enabled: body.enabled,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) {
    console.error("Could not save winter animation preference:", error);
    return NextResponse.json({ error: "Could not save the winter animation setting." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
