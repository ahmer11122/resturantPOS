"use client";

import { useEffect } from "react";
import { lockSession, useSession } from "@/lib/session";
import { useSettings } from "@/lib/use-settings";
import { LoginScreen } from "./login-screen";

/**
 * Keeps the till behind the sign-in screen based strictly on the server-verified `/api/auth/me` session:
 * - while checking auth (`session === undefined`), covers the till with no flash;
 * - when unauthenticated (`session === null`) or locked (`session.locked`), renders `<LoginScreen />`;
 * - automatically locks the session after Settings › Security › "Lock the till after" minutes of inactivity.
 */
export function LoginGate() {
  const session = useSession();
  const s = useSettings();
  const minutes = s.autoLock === "off" ? 0 : Number(s.autoLock);
  const open = session === null || !!session?.locked;

  useEffect(() => {
    if (!minutes || !session || session.locked) return;
    let timer = window.setTimeout(() => void lockSession(), minutes * 60_000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void lockSession(), minutes * 60_000);
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, session]);

  // prevent scrolling the screen behind the sign-in overlay
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [open]);

  if (session === undefined) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-[#1f150f] text-white"
      >
        <span className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-[#e2541b]" />
        <p className="text-[14px] font-medium text-white/80">Connecting to POS server…</p>
      </div>
    );
  }
  if (!open) return null;

  return (
    <LoginScreen
      key={session?.memberId ?? "nobody"}
      remembered={session?.locked ? session.memberId : undefined}
      rememberedMember={session?.locked ? session.member : undefined}
    />
  );
}
