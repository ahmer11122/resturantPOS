"use client";

import { useEffect, useRef } from "react";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { toast } from "@/lib/toast";
import { notifiesInApp, useSettings } from "@/lib/use-settings";

/**
 * Settings that act on the whole app rather than one screen, mounted once in the shell:
 * the page language, the restaurant name in the browser tab, and the in-app "order running late" alert.
 */
export function SettingsEffects() {
  const s = useSettings();
  const { lateTickets } = useKitchen();

  // Settings › General › language
  useEffect(() => {
    document.documentElement.lang = s.language === "ur" ? "ur" : "en";
  }, [s.language]);

  // Settings › Restaurant profile › name, in the browser tab ("Reports · Spice Route")
  useEffect(() => {
    const fix = () => {
      const [screen] = document.title.split(" · ");
      const want = `${screen} · ${s.name}`;
      if (screen && document.title !== want) document.title = want;
    };
    fix();
    const obs = new MutationObserver(fix);
    const title = document.querySelector("title");
    if (title) obs.observe(title, { childList: true });
    return () => obs.disconnect();
  }, [s.name]);

  // Settings › Notifications › order running late → In the app: say so once per ticket
  const told = useRef<Set<string> | null>(null);
  useEffect(() => {
    // tickets already late when the app opens are on the screen already: only announce new ones
    if (!told.current) {
      told.current = new Set(lateTickets.map((t) => t.id));
      return;
    }
    for (const t of lateTickets) {
      if (told.current.has(t.id)) continue;
      told.current.add(t.id);
      if (notifiesInApp("late", s)) toast.warning(`${t.id} is running late`, { description: `${t.source} · over the ${s.kdsTarget}-minute kitchen target` });
    }
  }, [lateTickets, s]);

  return null;
}
