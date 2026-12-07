"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

const WINTER_ART_URL = `url("/winter-night.png")`;

export default function WinterExperience() {
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--winter-art", WINTER_ART_URL);
    const onWinterChange = (event: Event) => {
      const next = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof next !== "boolean") return;
      setEnabled(next);
      root.dataset.winter = next ? "on" : "off";
    };
    root.dataset.winter = enabled ? "on" : "off";
    window.addEventListener("outbox:winter-change", onWinterChange);
    return () => {
      window.removeEventListener("outbox:winter-change", onWinterChange);
    };
  }, [enabled]);

  useEffect(() => {
    let active = true;
    fetch("/api/settings/winter-animation", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!active || typeof data?.enabled !== "boolean") return;
        setEnabled(data.enabled);
        document.documentElement.dataset.winter = data.enabled ? "on" : "off";
      })
      .catch(() => { });
    return () => { active = false; };
  }, [pathname]);

  return null;
}
