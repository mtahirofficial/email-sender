import "server-only";
import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SITE_URL } from "@/lib/site";

export type PreparedEmailTracking = { id: string; token: string; html: string };
const TRACKING_BASE_URL = (process.env.EMAIL_TRACKING_BASE_URL || SITE_URL).replace(/\/+$/, "");

const escapeHtml = (value: string) => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/\"/g, "&quot;")
  .replace(/'/g, "&#39;");

function trackedUrl(token: string, kind: "img" | "input-image") {
  return `${TRACKING_BASE_URL}/api/track/open/${token}/${kind}`;
}

/** Creates a token per sent message, tracks links, and adds the two open signals. */
export async function prepareEmailTracking(
  supabase: SupabaseClient,
  userId: string,
  accountId: string,
  body: string,
): Promise<PreparedEmailTracking> {
  const token = crypto.randomBytes(24).toString("base64url");
  const { data, error } = await supabase
    .from("email_message_tracking")
    .insert({ user_id: userId, account_id: accountId, token })
    .select("id")
    .single();
  if (error || !data) {
    console.error("email tracking setup failed:", error);
    if (error?.message && /account_id|gmail_message_id|gmail_thread_id|schema cache/i.test(error.message)) {
      throw new Error("Email tracking needs a database update. Run supabase/migrations_add_gmail_sent_tracking_ids.sql in the Supabase SQL Editor, or turn off Track this batch and try again.");
    }
    throw new Error("Email tracking is not set up yet. Apply the email tracking migration, then try again.");
  }

  const matches = [...body.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>\"']+)/gi)];
  const links: { token: string; url: string }[] = [];
  let html = "";
  let cursor = 0;
  for (const match of matches) {
    const whole = match[0];
    let url = match[2] ?? match[3] ?? whole;
    const label = match[1] ?? url;
    let trailing = "";
    while (/[),.!?;:]$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }
    if (!url) continue;
    html += escapeHtml(body.slice(cursor, match.index));
    const linkToken = crypto.randomBytes(24).toString("base64url");
    links.push({ token: linkToken, url });
    html += `<a href="${TRACKING_BASE_URL}/api/track/click/${linkToken}" rel="nofollow">${escapeHtml(label)}</a>${escapeHtml(trailing)}`;
    cursor = (match.index ?? 0) + whole.length;
  }
  html += escapeHtml(body.slice(cursor));
  html = html.replace(/\r\n?|\n/g, "<br>\n");

  if (links.length > 0) {
    const { error: linksError } = await supabase.from("email_tracking_links").insert(
      links.map((link) => ({ tracking_id: data.id, token: link.token, destination_url: link.url })),
    );
    if (linksError) {
      console.error("email link tracking setup failed:", linksError);
      await supabase.from("email_message_tracking").delete().eq("id", data.id);
      throw new Error("Email link tracking could not be set up. Please try again.");
    }
  }

  html += `<br><img src="${trackedUrl(token, "img")}" alt="" width="1" height="1" style="width:1px;height:1px;border:0;display:inline-block" /><input type="image" src="${trackedUrl(token, "input-image")}" alt="" width="1" height="1" style="width:1px;height:1px;border:0;display:inline-block" />`;
  return { id: data.id as string, token, html: `<!doctype html><html><body>${html}</body></html>` };
}

export async function setEmailTrackingStatus(
  supabase: SupabaseClient,
  trackingId: string,
  status: "sent" | "failed",
  gmail?: { messageId?: string; threadId?: string },
) {
  const { error } = await supabase.from("email_message_tracking").update({
    status,
    ...(gmail?.messageId ? { gmail_message_id: gmail.messageId } : {}),
    ...(gmail?.threadId ? { gmail_thread_id: gmail.threadId } : {}),
  }).eq("id", trackingId);
  if (error) console.error("Could not update email tracking status:", error);
}
