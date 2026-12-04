import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { AccountAuthError, accountErrorInfo, getValidAccessToken, markNeedsReconnect } from "@/lib/accounts";
import { GoogleScopeError, sendGmail } from "@/lib/google";
import { sendOutlookMail } from "@/lib/microsoft";
import { sendSmtpMail } from "@/lib/smtp";
import { logEmailAttempt } from "@/lib/email-logs";
import { prepareEmailTracking, setEmailTrackingStatus } from "@/lib/email-tracking";
import { getEmailTrackingPreferences } from "@/lib/email-tracking-preferences";
import { isAdminUser } from "@/lib/admin";

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function readableSendError(error: unknown) {
  if (!(error instanceof Error)) return "The email could not be sent. Please try again.";
  const raw = error.message;
  if (/^Gmail send failed:\s*/i.test(raw)) {
    const detail = raw.replace(/^Gmail send failed:\s*/i, "");
    try {
      const parsed = JSON.parse(detail) as { error?: { message?: string } };
      if (parsed.error?.message) return `Gmail could not send this email: ${parsed.error.message}`;
    } catch {
      // Gmail sometimes returns a plain text error instead of JSON.
    }
    return detail.slice(0, 400) || "Gmail could not send this email. Check the account and recipient, then try again.";
  }
  if (/Email tracking needs a database update/i.test(raw) || /Email tracking is not set up yet/i.test(raw)) return raw;
  if (/SMTP|authentication|connection|timed out|ECONN|TLS|certificate/i.test(raw)) return raw.slice(0, 400);
  return raw.slice(0, 400) || "The email could not be sent. Please try again.";
}

/** Splits a free-typed recipients field on commas, semicolons and newlines. */
function parseRecipients(raw: string): string[] {
  const parts = raw
    .split(/[\n,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  return Array.from(new Set(parts)); // de-duplicate
}

// Recipients are sent one after another, so large batches need more time
// than the default serverless limit.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const accountId = body?.accountId as string | undefined;
  const rawTo = body?.to as string | string[] | undefined;
  const subject = (body?.subject as string | undefined)?.trim();
  const message = body?.body as string | undefined;

  // Optional { "<recipient email>": "<subject>" } map. When present, a
  // recipient listed in it gets that subject; everyone else gets `subject`.
  const rawSubjects =
    body?.subjects && typeof body.subjects === "object" && !Array.isArray(body.subjects)
      ? (body.subjects as Record<string, unknown>)
      : null;

  // Optional { "<recipient email>": "<message>" } map, same idea as `subjects`.
  const rawBodies =
    body?.bodies && typeof body.bodies === "object" && !Array.isArray(body.bodies)
      ? (body.bodies as Record<string, unknown>)
      : null;

  function bodyFor(to: string): string {
    if (rawBodies && Object.prototype.hasOwnProperty.call(rawBodies, to)) {
      const specific = rawBodies[to];
      return typeof specific === "string" ? specific.trim() : "";
    }
    return message?.trim() ?? "";
  }

  function subjectFor(to: string): string {
    if (rawSubjects && Object.prototype.hasOwnProperty.call(rawSubjects, to)) {
      const specific = rawSubjects[to];
      return typeof specific === "string" ? specific.trim() : "";
    }
    return subject ?? "";
  }

  const recipients = Array.isArray(rawTo)
    ? rawTo.map((r) => r.trim()).filter(Boolean)
    : parseRecipients(rawTo ?? "");

  if (!accountId || recipients.length === 0) {
    return NextResponse.json(
      { error: "accountId, at least one recipient, subject and body are all required." },
      { status: 400 }
    );
  }

  const invalid = recipients.filter((r) => !isValidEmail(r));
  if (invalid.length > 0) {
    return NextResponse.json(
      { error: `These addresses don't look valid: ${invalid.join(", ")}` },
      { status: 400 }
    );
  }

  const missingBody = recipients.filter((r) => !bodyFor(r));
  if (missingBody.length > 0) {
    return NextResponse.json(
      { error: `Every recipient needs a message. Missing for: ${missingBody.join(", ")}` },
      { status: 400 }
    );
  }

  const missingSubject = recipients.filter((r) => !subjectFor(r));
  if (missingSubject.length > 0) {
    return NextResponse.json(
      { error: `Every recipient needs a subject. Missing for: ${missingSubject.join(", ")}` },
      { status: 400 }
    );
  }

  let provider: "google" | "microsoft" | "smtp";
  let fromEmail: string;
  let accessToken: string;
  let smtp: { host: string; port: number; secure: boolean; username: string; password: string } | undefined;
  try {
    const account = await getValidAccessToken(supabase, user.id, accountId);
    provider = account.provider;
    fromEmail = account.email;
    accessToken = account.accessToken;
    smtp = account.smtp;
  } catch (err) {
    console.error("send-email: connected account unusable", err);
    const info = accountErrorInfo(err);
    return NextResponse.json({ error: info.message, reconnect: info.reconnect }, { status: 502 });
  }

  // Every recipient gets their own, separate email — never combined via
  // To/Cc/Bcc — so each send is independent and logged on its own.
  const results: { to: string; ok: boolean; error?: string }[] = [];
  const trackingAdminAllowed = isAdminUser(user);
  const trackingDefault = trackingAdminAllowed && (await getEmailTrackingPreferences(supabase, user.id)).track_new_emails;
  const trackingEnabled = trackingAdminAllowed && (typeof body?.trackThisBatch === "boolean" ? body.trackThisBatch : trackingDefault);

  for (const to of recipients) {
    const recipientSubject = subjectFor(to);
    const messageBody = bodyFor(to);
    let trackingId: string | undefined;
    try {
      const tracking = trackingEnabled ? await prepareEmailTracking(supabase, user.id, accountId, messageBody) : null;
      trackingId = tracking?.id;
      if (provider === "google") {
        const sentMessage = await sendGmail(accessToken, { fromEmail, to, subject: recipientSubject, body: tracking?.html ?? messageBody, ...(tracking ? { textBody: messageBody, isHtml: true } : {}) });
        if (tracking) await setEmailTrackingStatus(supabase, tracking.id, "sent", { messageId: sentMessage.id, threadId: sentMessage.threadId });
      } else if (provider === "microsoft") {
        await sendOutlookMail(accessToken, { to, subject: recipientSubject, body: tracking?.html ?? messageBody, ...(tracking ? { isHtml: true } : {}) });
      } else if (smtp) {
        await sendSmtpMail(smtp, { fromEmail, to, subject: recipientSubject, body: tracking?.html ?? messageBody, ...(tracking ? { textBody: messageBody, isHtml: true } : {}) });
      } else {
        throw new Error("This SMTP account is missing its server details. Disconnect and reconnect it.");
      }

      if (tracking && provider !== "google") await setEmailTrackingStatus(supabase, tracking.id, "sent");

      await logEmailAttempt(supabase, {
        userId: user.id,
        accountId,
        fromEmail,
        toEmail: to,
        subject: recipientSubject,
        status: "sent",
        trackingId,
      });

      results.push({ to, ok: true });
    } catch (err) {
      console.error(err);
      if (trackingId) await setEmailTrackingStatus(supabase, trackingId, "failed");
      const errorMessage = err instanceof Error ? err.message : "Unknown error";

      await logEmailAttempt(supabase, {
        userId: user.id,
        accountId,
        fromEmail,
        toEmail: to,
        subject: recipientSubject,
        status: "failed",
        error: errorMessage.slice(0, 500),
        trackingId,
      });

      // No "send email" permission: every other recipient would fail the same way, so stop and offer Reconnect.
      if (err instanceof GoogleScopeError) {
        await markNeedsReconnect(supabase, accountId, true);
        const info = accountErrorInfo(new AccountAuthError("scope", "google", fromEmail, errorMessage));
        return NextResponse.json({ error: info.message, reconnect: info.reconnect }, { status: 502 });
      }

      results.push({ to, ok: false, error: readableSendError(err) });
    }
  }

  const sentCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - sentCount;

  return NextResponse.json({
    ok: failedCount === 0,
    from: fromEmail,
    sentCount,
    failedCount,
    results,
  });
}
