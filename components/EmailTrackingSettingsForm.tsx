"use client";

import { useState } from "react";
import { AlertIcon, CheckIcon, SpinnerIcon } from "@/components/icons";
import type { EmailTrackingPreferences } from "@/lib/email-tracking-preferences";

export default function EmailTrackingSettingsForm({ settings }: { settings: EmailTrackingPreferences }) {
  const [trackNewEmails, setTrackNewEmails] = useState(settings.track_new_emails);
  const [trackReplies, setTrackReplies] = useState(settings.track_replies);
  const [trackFollowups, setTrackFollowups] = useState(settings.track_followups);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/settings/tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track_new_emails: trackNewEmails, track_replies: trackReplies, track_followups: trackFollowups }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Could not save tracking settings.");
      setNotice({ ok: true, text: "Tracking settings saved." });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Could not save tracking settings." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="tracking" className="card scroll-mt-24 p-5 sm:p-7">
      <h2 className="font-serif text-xl text-ink">Email tracking</h2>
      <p className="mb-5 mt-1 text-sm leading-relaxed text-ink-soft">Choose which messages include open and link tracking. Counts appear in Sent history.</p>
      <div className="space-y-3">
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-paper p-4">
          <input type="checkbox" checked={trackNewEmails} onChange={(event) => setTrackNewEmails(event.target.checked)} className="mt-1 h-4 w-4 accent-accent" />
          <span><span className="block text-sm font-semibold text-ink">Track new emails</span><span className="mt-1 block text-xs leading-relaxed text-ink-soft">Add tracking to first sends, including scheduled and sheet-based emails.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-paper p-4">
          <input type="checkbox" checked={trackReplies} onChange={(event) => setTrackReplies(event.target.checked)} className="mt-1 h-4 w-4 accent-accent" />
          <span><span className="block text-sm font-semibold text-ink">Track replies</span><span className="mt-1 block text-xs leading-relaxed text-ink-soft">Add tracking to replies sent from Inbox.</span></span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-paper p-4">
          <input type="checkbox" checked={trackFollowups} onChange={(event) => setTrackFollowups(event.target.checked)} className="mt-1 h-4 w-4 accent-accent" />
          <span><span className="block text-sm font-semibold text-ink">Track follow-ups</span><span className="mt-1 block text-xs leading-relaxed text-ink-soft">Add tracking to Inbox follow-ups and automated follow-up messages.</span></span>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={saving} className="btn-primary min-h-10 px-4 text-sm">{saving && <SpinnerIcon />} Save tracking settings</button>
        {notice && <p aria-live="polite" className={`flex items-center gap-2 text-sm ${notice.ok ? "text-accent-deep" : "text-red-700"}`}>{notice.ok ? <CheckIcon className="h-4 w-4" /> : <AlertIcon className="h-4 w-4" />}{notice.text}</p>}
      </div>
    </section>
  );
}
