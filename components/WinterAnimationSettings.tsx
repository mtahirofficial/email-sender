"use client";

import { useState } from "react";
import { useToast } from "@/components/Toaster";

export default function WinterAnimationSettings({ initialEnabled }: { initialEnabled: boolean }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, setSaving] = useState(false);

  async function toggle() {
    if (saving) return;
    const next = !enabled;
    setEnabled(next);
    document.documentElement.dataset.winter = next ? "on" : "off";
    window.dispatchEvent(new CustomEvent("outbox:winter-change", { detail: { enabled: next } }));
    setSaving(true);
    try {
      const response = await fetch("/api/settings/winter-animation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Could not save the setting.");
    } catch (error) {
      setEnabled(!next);
      document.documentElement.dataset.winter = !next ? "on" : "off";
      window.dispatchEvent(new CustomEvent("outbox:winter-change", { detail: { enabled: !next } }));
      toast.error(error instanceof Error ? error.message : "Could not save the setting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl text-ink">Winter Animation</h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">A light seasonal snowfall that adapts to your theme.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Winter Animation"
          disabled={saving}
          onClick={() => void toggle()}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-70 ${enabled ? "border-accent bg-accent" : "border-line bg-mist"}`}
        >
          <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${enabled ? "translate-x-6" : "translate-x-1"}`} />
        </button>
      </div>
      <p className="mt-3 text-xs font-medium text-ink-soft">{saving ? "Saving…" : enabled ? "On" : "Off"}</p>
    </section>
  );
}
