"use client";

import { useEffect } from "react";
import { useStaff } from "@/components/staff/staff-store";
import { lockSession, useSession } from "@/lib/session";
import { useSettings } from "@/lib/use-settings";
import { LoginScreen } from "./login-screen";

/**
 * Keeps the till behind the sign-in screen: when nobody is signed in, when the signed-in person was
 * deactivated or removed, and after Settings › Security › "Lock the till after" minutes with no taps or
 * keys (the timer restarts on every touch, so it never interrupts someone who is working). A locked till
 * opens on the same person, and anyone else can still tap their own name.
 */
export function LoginGate() {
  const session = useSession();
  const s = useSettings();
  const { members } = useStaff();
  const minutes = s.autoLock === "off" ? 0 : Number(s.autoLock);
  const me = session ? members.find((m) => m.id === session.memberId) : undefined;
  // the team is empty for a moment while the page starts: wait for it before judging the session
  const gone = !!session && members.length > 0 && (!me || !me.active);
  const open = session === null || !!session?.locked || gone;

  useEffect(() => {
    if (!minutes || !session || session.locked) return;
    let timer = window.setTimeout(lockSession, minutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockSession, minutes * 60_000);
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, session]);

  // the page under the sign-in does not scroll
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [open]);

  // not known yet (server render, hydration): cover the till rather than flash it
  if (session === undefined) return <div aria-hidden className="fixed inset-0 z-[100] bg-[#1f150f]" />;
  if (!open) return null;
  return <LoginScreen key={session?.memberId ?? "nobody"} remembered={gone ? undefined : session?.memberId} />;
}
