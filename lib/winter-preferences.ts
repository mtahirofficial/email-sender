import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function getWinterAnimationEnabled(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from("winter_animation_preferences")
    .select("enabled")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("Could not load winter animation preference:", error);
    return true;
  }
  return data?.enabled !== false;
}
