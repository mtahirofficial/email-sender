import type { SupabaseClient } from "@supabase/supabase-js";
import { AccountAuthError, accountErrorInfo, getValidAccessToken, listConnectedAccounts, markNeedsReconnect } from "@/lib/accounts";
import { aiErrorMessage } from "@/lib/ai";
import { addAiUsage, getAiAccess } from "@/lib/ai-usage";
import { logEmailAttempt } from "@/lib/email-logs";
import { GoogleReadScopeError, GoogleScopeError, sendGmail } from "@/lib/google";
import { prepareEmailTracking, setEmailTrackingStatus } from "@/lib/email-tracking";
import { getEmailTrackingPreferences } from "@/lib/email-tracking-preferences";
import {
  addressOf,
  analyzeThread,
  emailAddressesInHeader,
  findOutreachThread,
  getMessageAttachment,
  getThreadFull,
  getThreadMeta,
  listInboxPage,
  listRecentInboundThreadIds,
  markThreadRead,
  setMessageStarred,
  type ThreadMessage,
} from "@/lib/gmail-read";
import { draftFollowUp, draftReply } from "@/lib/inbox-ai";

export class InboxError extends Error {
  constructor(message: string, public status = 400, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export type Conversation = {
  id: string;
  account_id: string;
  to_email: string;
  subject: string;
  sent_at: string;
  thread_id: string | null;
  status: "waiting" | "replied" | "answered" | "bounced" | "closed";
  reply_from: string | null;
  reply_snippet: string | null;
  reply_at: string | null;
  follow_up_count: number;
  last_follow_up_at: string | null;
  ai_intent: string | null;
  ai_summary: string | null;
  last_checked_at: string | null;
  /** a new reply arrived on a conversation marked done and has not been opened yet */
  reply_unseen?: boolean;
};

export type InboxSettings = { follow_up_after_days: number; max_follow_ups: number; instructions: string; last_sync_at: string | null };
const DEFAULTS: InboxSettings = { follow_up_after_days: 4, max_follow_ups: 2, instructions: "", last_sync_at: null };

const DAY = 86_400_000;
const WINDOW_DAYS = 45; // conversations older than this are not tracked

/** Updates a conversation. If the optional reply_unseen column does not exist yet, the rest is still saved. */
async function updateConversation(supabase: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from("conversations").update(patch).eq("id", id);
  if (error && /reply_unseen|auto_follow_up_claimed_at|auto_follow_up_sending_at/i.test(error.message ?? "")) {
    const { reply_unseen: _replyIgnored, auto_follow_up_claimed_at: _claimIgnored, auto_follow_up_sending_at: _sendingIgnored, ...rest } = patch;
    void _replyIgnored; void _claimIgnored; void _sendingIgnored;
    await supabase.from("conversations").update(rest).eq("id", id);
  }
}

// ---- settings --------------------------------------------------------------

export async function getInboxSettings(supabase: SupabaseClient, userId: string): Promise<InboxSettings> {
  const { data } = await supabase.from("inbox_settings").select("follow_up_after_days, max_follow_ups, instructions, last_sync_at").eq("user_id", userId).maybeSingle();
  return { ...DEFAULTS, ...(data ?? {}) } as InboxSettings;
}

export function isFollowUpDue(
  conversation: { status: string; follow_up_count: number; sent_at: string; last_follow_up_at?: string | null },
  settings: Pick<InboxSettings, "follow_up_after_days" | "max_follow_ups">,
  now = Date.now()
) {
  return conversation.status === "waiting" && conversation.follow_up_count < settings.max_follow_ups &&
    now - Date.parse(conversation.last_follow_up_at ?? conversation.sent_at) >= settings.follow_up_after_days * DAY;
}

export async function saveInboxSettings(supabase: SupabaseClient, userId: string, input: Partial<InboxSettings>) {
  const clamp = (v: unknown, min: number, max: number, fallback: number) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : fallback);
  const { error } = await supabase.from("inbox_settings").upsert(
    {
      user_id: userId,
      follow_up_after_days: clamp(input.follow_up_after_days, 1, 30, DEFAULTS.follow_up_after_days),
      max_follow_ups: clamp(input.max_follow_ups, 0, 5, DEFAULTS.max_follow_ups),
      instructions: typeof input.instructions === "string" ? input.instructions.slice(0, 2000) : "",
    },
    { onConflict: "user_id" }
  );
  if (error) throw error;
}

// ---- listing ---------------------------------------------------------------

export async function listInbox(supabase: SupabaseClient, userId: string) {
  const settings = await getInboxSettings(supabase, userId);
  const accounts = (await listConnectedAccounts(supabase, userId)).map((a) => ({
    id: a.id,
    email: a.email,
    provider: a.provider,
    inbox_enabled: Boolean(a.inbox_enabled),
    sheets_enabled: Boolean(a.sheets_enabled),
  }));
  const columns = "id, account_id, to_email, subject, sent_at, status, reply_from, reply_snippet, reply_at, follow_up_count, last_follow_up_at, ai_intent, ai_summary, auto_follow_up_claimed_at, auto_follow_up_sending_at";
  const query = (cols: string) => supabase.from("conversations").select(cols).eq("user_id", userId).order("sent_at", { ascending: false }).limit(1000);
  let result = await query(`${columns}, reply_unseen`);
  if (result.error && /reply_unseen|auto_follow_up_claimed_at|auto_follow_up_sending_at/i.test(result.error.message ?? "")) {
    result = await query(columns.replace(", auto_follow_up_claimed_at, auto_follow_up_sending_at", ""));
    if (result.error && /reply_unseen/i.test(result.error.message ?? "")) result = await query(columns.replace(", ai_summary, auto_follow_up_claimed_at, auto_follow_up_sending_at", ", ai_summary"));
  }
  if (result.error) throw result.error;
  const data = (result.data ?? []) as unknown as Record<string, any>[];

  const now = Date.now();
  const items = data.map((c) => ({
    ...c,
    reply_unseen: Boolean(c.reply_unseen),
    followUpSending: Boolean(c.auto_follow_up_sending_at && Date.now() - Date.parse(c.auto_follow_up_sending_at) >= 0 && Date.now() - Date.parse(c.auto_follow_up_sending_at) < 10 * 60_000),
    followUpScheduledAt: c.auto_follow_up_claimed_at && Date.parse(c.auto_follow_up_claimed_at) > now
      ? String(c.auto_follow_up_claimed_at)
      : null,
    followUpDue: isFollowUpDue({
      status: c.status,
      follow_up_count: Number(c.follow_up_count ?? 0),
      sent_at: String(c.sent_at),
      last_follow_up_at: c.last_follow_up_at as string | null,
    }, settings, now),
  }));
  return { settings, accounts, items };
}

// ---- syncing with Gmail ----------------------------------------------------

async function mapLimit<T>(list: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) await fn(list[next++]);
    })
  );
}

type SyncAccount = { email: string; newReplies: number; error?: string; needsPermission?: boolean };

async function syncAccount(supabase: SupabaseClient, userId: string, account: { id: string; email: string }, ownEmails: Set<string>): Promise<SyncAccount> {
  try {
    const { accessToken: token } = await getValidAccessToken(supabase, userId, account.id);
    const since = new Date(Date.now() - WINDOW_DAYS * DAY).toISOString();

    // 1) every person this account emailed lately gets one conversation (the first email to them)
    const { data: logs } = await supabase
      .from("email_logs")
      .select("to_email, subject, sent_at")
      .eq("user_id", userId)
      .eq("account_id", account.id)
      .eq("status", "sent")
      .gte("sent_at", since)
      .order("sent_at", { ascending: true })
      .limit(2000);
    const first = new Map<string, { subject: string; sent_at: string }>();
    for (const l of logs ?? []) {
      const to = String(l.to_email).trim().toLowerCase();
      if (!to || ownEmails.has(to) || first.has(to)) continue;
      first.set(to, { subject: l.subject as string, sent_at: l.sent_at as string });
    }
    const seeds = Array.from(first, ([to, v]) => ({ user_id: userId, account_id: account.id, to_email: to, subject: v.subject, sent_at: v.sent_at }));
    for (let i = 0; i < seeds.length; i += 500) {
      await supabase.from("conversations").upsert(seeds.slice(i, i + 500), { onConflict: "user_id,account_id,to_email", ignoreDuplicates: true });
    }

    // 2) find the Gmail conversation of each one that does not have it yet (a few per run)
    const { data: rows, error } = await supabase.from("conversations").select("*").eq("user_id", userId).eq("account_id", account.id).gte("sent_at", since).limit(1000);
    if (error) throw error;
    const active = (rows ?? []) as Conversation[];
    const now = new Date().toISOString();
    await mapLimit(active.filter((c) => !c.thread_id && c.status !== "closed").slice(0, 40), 4, async (c) => {
      const id = await findOutreachThread(token, c.to_email, Date.parse(c.sent_at));
      c.thread_id = id;
      await supabase.from("conversations").update({ ...(id ? { thread_id: id } : {}), last_checked_at: now }).eq("id", c.id);
    });

    // 3) only the conversations that received mail lately need a closer look
    const inbound = await listRecentInboundThreadIds(token, 30);
    const toCheck = active
      .filter((c) => c.thread_id && inbound.has(c.thread_id))
      .sort((a, b) => (a.last_checked_at ?? "").localeCompare(b.last_checked_at ?? ""))
      .slice(0, 60);

    let newReplies = 0;
    await mapLimit(toCheck, 4, async (c) => {
      const t = analyzeThread(await getThreadMeta(token, c.thread_id!), account.email);
      const lastReplyAt = t.lastInbound ? new Date(t.lastInbound.at).toISOString() : null;
      const isNewReply = Boolean(lastReplyAt && (!c.reply_at || Date.parse(lastReplyAt) > Date.parse(c.reply_at)));

      if (c.status === "closed") {
        // Marked done: it stays in Done, but a reply that arrives later is highlighted there until it is opened.
        if (!isNewReply || !t.lastInbound) {
          await updateConversation(supabase, c.id, { last_checked_at: now }); // so it is not looked at again before the others
          return;
        }
        newReplies++;
        await updateConversation(supabase, c.id, {
          last_checked_at: now,
          reply_from: t.lastInbound.from.slice(0, 200),
          reply_snippet: t.lastInbound.snippet.slice(0, 300),
          reply_at: lastReplyAt,
          ai_intent: null,
          ai_summary: null,
          reply_unseen: true,
        });
        return;
      }

      const patch: Record<string, unknown> = { last_checked_at: now, status: t.state };
      if (t.lastInbound) {
        const at = new Date(t.lastInbound.at).toISOString();
        patch.reply_from = t.lastInbound.from.slice(0, 200);
        patch.reply_snippet = t.lastInbound.snippet.slice(0, 300);
        patch.reply_at = at;
        if (c.reply_at !== at) {
          patch.ai_intent = null; // a newer reply: the old summary no longer applies
          patch.ai_summary = null;
        }
      }
      if (t.state === "waiting") patch.follow_up_count = Math.max(c.follow_up_count, t.followUps);
      if (t.state === "replied" && c.status !== "replied") newReplies++;
      await updateConversation(supabase, c.id, patch);
    });
    return { email: account.email, newReplies };
  } catch (err) {
    if (err instanceof GoogleReadScopeError) {
      await supabase.from("connected_accounts").update({ inbox_enabled: false }).eq("id", account.id);
      return { email: account.email, newReplies: 0, needsPermission: true, error: "Outbox is no longer allowed to read this mailbox. Allow it again to see replies." };
    }
    if (err instanceof AccountAuthError) return { email: account.email, newReplies: 0, error: accountErrorInfo(err).message };
    console.error("inbox: sync failed", err);
    return { email: account.email, newReplies: 0, error: "Could not read this mailbox right now. Please try again in a minute." };
  }
}

export async function syncInbox(supabase: SupabaseClient, userId: string, force = false) {
  const settings = await getInboxSettings(supabase, userId);
  if (!force && settings.last_sync_at && Date.now() - Date.parse(settings.last_sync_at) < 60_000) return { skipped: true, accounts: [] as SyncAccount[] };
  await supabase.from("inbox_settings").upsert({ user_id: userId, last_sync_at: new Date().toISOString() }, { onConflict: "user_id" });

  const all = await listConnectedAccounts(supabase, userId);
  const ownEmails = new Set(all.map((a) => a.email.toLowerCase()));
  const accounts: SyncAccount[] = [];
  for (const account of all.filter((a) => a.provider === "google" && a.inbox_enabled)) accounts.push(await syncAccount(supabase, userId, account, ownEmails));
  return { skipped: false, accounts };
}

// ---- one conversation ------------------------------------------------------

async function loadConversation(supabase: SupabaseClient, userId: string, id: string): Promise<Conversation> {
  const { data } = await supabase.from("conversations").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!data) throw new InboxError("This conversation was not found.", 404);
  return data as Conversation;
}

/** Which Gmail conversation to work on: one Outbox tracks (by id), or any message of the inbox (account + thread). */
export type TargetInput = { id?: string; account?: string; thread?: string };
type Target = { conv: Conversation | null; accountId: string; threadId: string };

async function resolveTarget(supabase: SupabaseClient, userId: string, input: TargetInput): Promise<Target> {
  if (input.id) {
    const conv = await loadConversation(supabase, userId, input.id);
    if (!conv.thread_id) throw new InboxError("This conversation is not in Gmail yet. Press Refresh and try again.", 409);
    return { conv, accountId: conv.account_id, threadId: conv.thread_id };
  }
  const account = input.account ?? "";
  const thread = input.thread ?? "";
  if (!/^[0-9a-fA-F-]{36}$/.test(account) || !/^[A-Za-z0-9_-]{6,64}$/.test(thread)) throw new InboxError("Choose a message first.", 400);
  // If Outbox tracks this conversation too (it was one of its emails), keep its status up to date.
  const { data } = await supabase.from("conversations").select("*").eq("user_id", userId).eq("account_id", account).eq("thread_id", thread).maybeSingle();
  return { conv: (data as Conversation | null) ?? null, accountId: account, threadId: thread };
}

const connect = (supabase: SupabaseClient, userId: string, target: Target) => getValidAccessToken(supabase, userId, target.accountId);

const isMine = (m: ThreadMessage, email: string) => m.labelIds.includes("SENT") || addressOf(m.from) === email.toLowerCase();

function replyAllRecipients(message: ThreadMessage, ownEmails: Set<string>) {
  const to = Array.from(new Set([
    ...emailAddressesInHeader(message.replyTo || message.from),
    ...emailAddressesInHeader(message.to),
  ])).filter((email) => !ownEmails.has(email));
  const cc = emailAddressesInHeader(message.cc).filter((email) => !ownEmails.has(email) && !to.includes(email));
  return { to, cc };
}

/** One page (50) of the inbox of a connected Gmail account. Read from Gmail now, not stored. */
export async function listMailPage(supabase: SupabaseClient, userId: string, accountId: string, opts: { pageToken?: string; q?: string; repliesOnly?: boolean; folder?: "INBOX" | "SENT" }) {
  const accounts = await listConnectedAccounts(supabase, userId);
  const account = accounts.find((a) => a.id === accountId);
  if (!account || account.provider !== "google") throw new InboxError("Choose a Gmail account.", 400);
  if (!account.inbox_enabled) throw new InboxError("Allow Outbox to manage this Gmail inbox first.", 409, { needsPermission: true });
  const { accessToken } = await getValidAccessToken(supabase, userId, accountId);
  const result = await listInboxPage(accessToken, opts);
  if (opts.folder !== "SENT" || result.items.length === 0) return result;
  const messageIds = result.items.map((item) => item.id);
  const { data: trackingRows, error } = await supabase
    .from("email_message_tracking")
    .select("gmail_message_id, open_count")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .in("gmail_message_id", messageIds);
  if (error) console.error("Could not load sent message open counts:", error);
  const counts = new Map((trackingRows ?? []).map((row) => [row.gmail_message_id as string, row.open_count as number]));
  return { ...result, items: result.items.map((item) => ({ ...item, openCount: counts.get(item.id) ?? null })) };
}

export async function getMessageOpenCounts(supabase: SupabaseClient, userId: string, accountId: string, messageIds: string[]) {
  const ids = [...new Set(messageIds)].filter((id) => /^[A-Za-z0-9_-]{6,64}$/.test(id)).slice(0, 100);
  if (ids.length === 0) return { counts: {} as Record<string, number | null> };
  const { data, error } = await supabase
    .from("email_message_tracking")
    .select("gmail_message_id, open_count")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .in("gmail_message_id", ids);
  if (error) throw new InboxError("Could not load tracking counts for this conversation.", 500);
  const tracked = new Map((data ?? []).map((row) => [row.gmail_message_id as string, row.open_count as number]));
  return { counts: Object.fromEntries(ids.map((id) => [id, tracked.get(id) ?? null])) as Record<string, number | null> };
}

export async function downloadInboxAttachment(
  supabase: SupabaseClient,
  userId: string,
  accountId: string,
  threadId: string,
  messageId: string,
  attachmentId: string,
  fallback: { filename: string; mimeType: string; size: number }
) {
  const accounts = await listConnectedAccounts(supabase, userId);
  const account = accounts.find((a) => a.id === accountId);
  if (!account || account.provider !== "google") throw new InboxError("Choose a Gmail account.", 400);
  if (!account.inbox_enabled) throw new InboxError("Allow Outbox to manage this Gmail inbox first.", 409, { needsPermission: true });
  const { accessToken } = await getValidAccessToken(supabase, userId, accountId);
  return getMessageAttachment(accessToken, threadId, messageId, attachmentId, fallback);
}

export async function updateInboxMail(supabase: SupabaseClient, userId: string, input: { account: string; threadId: string; messageId?: string; action: "mark-read" | "star" | "unstar" }) {
  if (!/^[0-9a-fA-F-]{36}$/.test(input.account) || !/^[A-Za-z0-9_-]{6,64}$/.test(input.threadId)) throw new InboxError("Choose a message first.", 400);
  if (input.action !== "mark-read" && (!input.messageId || !/^[A-Za-z0-9_-]{6,64}$/.test(input.messageId))) throw new InboxError("Choose a message first.", 400);
  const accounts = await listConnectedAccounts(supabase, userId);
  const account = accounts.find((a) => a.id === input.account);
  if (!account || account.provider !== "google") throw new InboxError("Choose a Gmail account.", 400);
  if (!account.inbox_enabled) throw new InboxError("Allow Outbox to manage this Gmail inbox first.", 409, { needsPermission: true });
  const { accessToken } = await getValidAccessToken(supabase, userId, account.id);
  if (input.action === "mark-read") {
    await markThreadRead(accessToken, input.threadId);
    const { data: conversation } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("account_id", account.id)
      .eq("thread_id", input.threadId)
      .maybeSingle();
    if (conversation) await updateConversation(supabase, String(conversation.id), { reply_unseen: false });
  } else {
    await setMessageStarred(accessToken, input.messageId!, input.action === "star");
  }
  return { ok: true };
}

/** The conversation as readable messages. Read from Gmail now, not stored. */
export async function openThread(supabase: SupabaseClient, userId: string, input: TargetInput, folder: "INBOX" | "SENT" = "INBOX") {
  const target = await resolveTarget(supabase, userId, input);
  const ctx = await connect(supabase, userId, target);
  const messages = await getThreadFull(ctx.accessToken, target.threadId);
  const messageOpenCounts = await getMessageOpenCounts(supabase, userId, target.accountId, messages.filter((message) => isMine(message, ctx.email)).map((message) => message.id));
  const ownEmails = new Set((await listConnectedAccounts(supabase, userId)).map((account) => account.email.toLowerCase()));
  const lastInbound = [...messages].reverse().find((message) => !isMine(message, ctx.email) && !/mailer-daemon|postmaster/i.test(message.from));
  const lastSent = [...messages].reverse().find((message) => isMine(message, ctx.email));
  const replyAll = lastInbound
    ? replyAllRecipients(lastInbound, ownEmails)
    : folder === "SENT"
      ? { to: emailAddressesInHeader(lastSent?.to ?? "").filter((email) => !ownEmails.has(email)), cc: emailAddressesInHeader(lastSent?.cc ?? "").filter((email) => !ownEmails.has(email)) }
      : { to: [], cc: [] };
  const sendToAll = new Set([...replyAll.to, ...replyAll.cc]).size > 1;
  const receivers = sendToAll
    ? { ...replyAll, sendToAll }
    : { to: replyAll.to.slice(0, 1), cc: [] as string[], sendToAll };
  if (receivers.to.length === 0 && target.conv?.to_email) receivers.to = [target.conv.to_email.toLowerCase()];
  return {
    from: ctx.email,
    threadId: target.threadId,
    receivers,
    messages: messages.map((m) => ({ id: m.id, from: m.from, fromMe: isMine(m, ctx.email), at: m.at, text: m.text || m.snippet, html: m.html?.slice(0, 150_000), quotedText: m.quotedText, unread: m.labelIds.includes("UNREAD"), starred: m.labelIds.includes("STARRED"), openCount: messageOpenCounts.counts[m.id] ?? null, attachments: m.attachments ?? [] })),
  };
}

/** Writes a draft: a reply to what they said, or a follow-up to silence. Costs one AI draft from the daily allowance. */
export async function draftConversation(supabase: SupabaseClient, userId: string, input: TargetInput, kind: "reply" | "followup", instruction = "", maxFollowUps?: number, notesOverride?: string) {
  const access = await getAiAccess(userId);
  // Mailbox text only goes to Groq (see AiOptions.groqOnly), so Groq must be available.
  if (!access.ownKey && !process.env.GROQ_API_KEY) throw new InboxError("Replies and follow-ups need a Groq key. Add your own free Groq API key in Settings.", 503, { limitReached: true });
  if (access.limit !== null && access.used + 1 > access.limit) {
    throw new InboxError(`Daily free AI limit reached (${access.limit} drafts a day). Add your own free Groq API key in Settings to write more.`, 429, { limitReached: true });
  }

  const target = await resolveTarget(supabase, userId, input);
  if (kind === "followup" && !target.conv) throw new InboxError("A follow-up needs an email Outbox sent.", 400);
  const ctx = await connect(supabase, userId, target);
  const messages = await getThreadFull(ctx.accessToken, target.threadId);
  const settings = await getInboxSettings(supabase, userId);
  const opts = { groqKey: access.ownKey, groqOnly: true };

  try {
    if (kind === "reply") {
      const draft = await draftReply(messages, ctx.email, notesOverride ?? settings.instructions, opts, instruction);
      await addAiUsage(userId, 1, access.used);
      // only the "understand" button saves what the AI concluded; a message written from the person's own prompt does not
      if (target.conv && !instruction.trim()) await supabase.from("conversations").update({ ai_intent: draft.intent, ai_summary: draft.summary }).eq("id", target.conv.id);
      return { kind, ...draft };
    }
    const body = await draftFollowUp(messages, ctx.email, notesOverride ?? settings.instructions, (target.conv?.follow_up_count ?? 0) + 1, Math.max(1, maxFollowUps ?? settings.max_follow_ups), opts, instruction);
    await addAiUsage(userId, 1, access.used);
    return { kind, body, needsReply: true, summary: "", intent: "other" };
  } catch (err) {
    console.error("inbox: draft failed", err);
    throw new InboxError(aiErrorMessage(err, Boolean(access.ownKey)), 502);
  }
}

/** Sends the text as a reply inside the same Gmail conversation, so it threads properly for the other person. */
export async function sendConversation(supabase: SupabaseClient, userId: string, input: TargetInput, kind: "reply" | "followup", body: string) {
  const text = body.trim();
  if (!text) throw new InboxError("Write something to send first.", 400);
  if (text.length > 5000) throw new InboxError("That message is too long.", 400);

  const target = await resolveTarget(supabase, userId, input);
  const conv = target.conv;
  if (kind === "followup" && !conv) throw new InboxError("A follow-up needs an email Outbox sent.", 400);
  const ctx = await connect(supabase, userId, target);
  const messages = await getThreadMeta(ctx.accessToken, target.threadId);
  const last = messages[messages.length - 1];
  const inbound = [...messages].reverse().find((m) => !isMine(m, ctx.email) && !/mailer-daemon|postmaster/i.test(m.from));

  const base = (messages[0]?.subject || conv?.subject || "").replace(/^((re|fwd?):\s*)+/i, "").trim() || "(no subject)";
  const subject = `Re: ${base}`;
  const isReply = kind === "reply";
  const ownEmails = new Set((await listConnectedAccounts(supabase, userId)).map((account) => account.email.toLowerCase()));
  const lastSent = [...messages].reverse().find((message) => isMine(message, ctx.email));
  const allRecipients = inbound
    ? replyAllRecipients(inbound, ownEmails)
    : kind === "reply" && lastSent
      ? {
          to: emailAddressesInHeader(lastSent.to).filter((email) => !ownEmails.has(email)),
          cc: emailAddressesInHeader(lastSent.cc).filter((email) => !ownEmails.has(email) && !emailAddressesInHeader(lastSent.to).includes(email)),
        }
      : { to: [], cc: [] };
  const replyTo = allRecipients.to[0] ?? "";
  const sendToAll = kind === "reply" && new Set([...allRecipients.to, ...allRecipients.cc]).size > 1;
  const toRecipients = sendToAll
    ? allRecipients.to
    : kind === "reply" && replyTo && !ownEmails.has(replyTo)
      ? [replyTo]
      : conv?.to_email ? [conv.to_email.toLowerCase()] : [];
  const ccRecipients = sendToAll ? allRecipients.cc : [];
  if (toRecipients.length === 0) throw new InboxError("Could not find who to send this to.", 400);
  const to = toRecipients.join(", ");
  const cc = ccRecipients.length > 0 ? ccRecipients.join(", ") : undefined;
  const loggedRecipients = [...toRecipients, ...ccRecipients];
  const trackingPreferences = await getEmailTrackingPreferences(supabase, userId);
  const trackingEnabled = kind === "followup" ? trackingPreferences.track_followups : trackingPreferences.track_replies;
  const tracking = trackingEnabled ? await prepareEmailTracking(supabase, userId, target.accountId, text) : null;

  try {
    const sentMessage = await sendGmail(ctx.accessToken, {
      fromEmail: ctx.email,
      to,
      cc,
      subject,
      body: tracking?.html ?? text,
      ...(tracking ? { textBody: text, isHtml: true } : {}),
      threadId: target.threadId,
      inReplyTo: last?.messageId,
      references: [last?.references, last?.messageId].filter(Boolean).join(" ").trim() || undefined,
    });
    if (tracking) await setEmailTrackingStatus(supabase, tracking.id, "sent", { messageId: sentMessage.id, threadId: sentMessage.threadId });
  } catch (err) {
    if (tracking) await setEmailTrackingStatus(supabase, tracking.id, "failed");
    if (err instanceof GoogleScopeError) {
      await markNeedsReconnect(supabase, target.accountId, true);
      throw new InboxError(accountErrorInfo(new AccountAuthError("scope", "google", ctx.email, err.message)).message, 409, { reconnect: "google" });
    }
    for (const recipient of loggedRecipients) await logEmailAttempt(supabase, { userId, accountId: target.accountId, fromEmail: ctx.email, toEmail: recipient, subject, status: "failed", error: err instanceof Error ? err.message.slice(0, 500) : "Send failed", trackingId: tracking?.id });
    throw new InboxError("Gmail could not send this message. Please try again.", 502);
  }


  // Sending a reply should clear unread state on the Gmail thread as well as in Outbox.
  // Do this only for replies, and never turn a successful send into a failed request
  // if Gmail's label update happens to fail.
  if (isReply) {
    try {
      await markThreadRead(ctx.accessToken, target.threadId);
    } catch (err) {
      console.warn("inbox: reply was sent but Gmail could not mark the thread as read", err instanceof Error ? err.message : "unknown error");
    }
  }

  for (const recipient of loggedRecipients) await logEmailAttempt(supabase, { userId, accountId: target.accountId, fromEmail: ctx.email, toEmail: recipient, subject, status: "sent", trackingId: tracking?.id });
  if (conv) {
    const patch =
      isReply
        ? { status: "answered", reply_unseen: false, last_checked_at: new Date().toISOString() }
        : { follow_up_count: conv.follow_up_count + 1, last_follow_up_at: new Date().toISOString(), last_checked_at: new Date().toISOString(), auto_follow_up_claimed_at: null, auto_follow_up_sending_at: null };
    await updateConversation(supabase, conv.id, patch);
  }
  return { sentTo: toRecipients, cc: ccRecipients, sentToAll: sendToAll };
}

/** Writes and sends an automation follow-up in its existing Gmail thread. */
export async function sendAutomaticFollowUp(supabase: SupabaseClient, userId: string, conversationId: string, instruction: string, maxFollowUps: number) {
  const input = { id: conversationId };
  const draft = await draftConversation(supabase, userId, input, "followup", "", maxFollowUps, instruction);
  await sendConversation(supabase, userId, input, "followup", draft.body);
}

export async function setConversationStatus(supabase: SupabaseClient, userId: string, id: string, action: "close" | "reopen" | "seen") {
  await loadConversation(supabase, userId, id);
  const patch =
    action === "close" ? { status: "closed", reply_unseen: false } : action === "reopen" ? { status: "waiting", last_checked_at: null, reply_unseen: false } : { reply_unseen: false };
  await updateConversation(supabase, id, patch);
}
