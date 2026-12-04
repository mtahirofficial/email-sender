import type { SupabaseClient } from "@supabase/supabase-js";

export type EmailTrackingPreferences = {
  track_new_emails: boolean;
  track_replies: boolean;
  track_followups: boolean;
};

export const DEFAULT_EMAIL_TRACKING_PREFERENCES: EmailTrackingPreferences = {
  track_new_emails: true,
  track_replies: true,
  track_followups: true,
};

export async function getEmailTrackingPreferences(supabase: SupabaseClient, userId: string): Promise<EmailTrackingPreferences> {
  const { data, error } = await supabase
    .from("email_tracking_preferences")
    .select("track_new_emails, track_replies, track_followups")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("Could not load email tracking preferences:", error);
    return DEFAULT_EMAIL_TRACKING_PREFERENCES;
  }
  return data ? {
    track_new_emails: data.track_new_emails !== false,
    track_replies: data.track_replies !== false,
    track_followups: data.track_followups !== false,
  } : DEFAULT_EMAIL_TRACKING_PREFERENCES;
}
