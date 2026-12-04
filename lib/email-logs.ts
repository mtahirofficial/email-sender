import type { SupabaseClient } from "@supabase/supabase-js";

export type EmailLog = {
  id: string;
  from_email: string;
  to_email: string;
  subject: string;
  status: "sent" | "failed";
  error: string | null;
  sent_at: string;
  open_count: number;
};

export async function logEmailAttempt(
  supabase: SupabaseClient,
  params: {
    userId: string;
    accountId: string;
    fromEmail: string;
    toEmail: string;
    subject: string;
    status: "sent" | "failed";
    error?: string;
    trackingId?: string;
  }
) {
  // Logging failures should never break the request/response flow, so
  // errors here are swallowed after being reported to the server console.
  const { error } = await supabase.from("email_logs").insert({
    user_id: params.userId,
    account_id: params.accountId,
    from_email: params.fromEmail,
    to_email: params.toEmail,
    subject: params.subject,
    status: params.status,
    error: params.error ?? null,
    tracking_id: params.trackingId ?? null,
  });
  if (error) console.error("Failed to write email log:", error);
}

export async function listEmailLogs(
  supabase: SupabaseClient,
  userId: string,
  limit = 25
): Promise<EmailLog[]> {
  const { data, error } = await supabase
    .from("email_logs")
    .select("id, from_email, to_email, subject, status, error, sent_at, tracking_id")
    .eq("user_id", userId)
    .order("sent_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  const rows = data ?? [];
  const trackingIds = [...new Set(rows.map((row) => row.tracking_id).filter((id): id is string => Boolean(id)))];
  const opens = new Map<string, number>();
  if (trackingIds.length > 0) {
    const { data: tracked, error: trackingError } = await supabase
      .from("email_message_tracking")
      .select("id, open_count")
      .in("id", trackingIds);
    if (trackingError) console.error("Could not load email open counts:", trackingError);
    for (const row of tracked ?? []) opens.set(row.id as string, Number(row.open_count) || 0);
  }
  return rows.map((row) => ({ ...row, open_count: opens.get(row.tracking_id as string) ?? 0 })) as EmailLog[];
}
