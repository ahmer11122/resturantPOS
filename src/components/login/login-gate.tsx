"use client";

import { useEffect, useState } from "react";
import { OpenShiftDialog, useCurrentShiftQuery } from "@/components/shifts/shift-dialogs";
import { lockSession, useSession } from "@/lib/session";
import { useSettings } from "@/lib/use-settings";
import { LoginScreen } from "./login-screen";

function shiftPromptStorageKey(memberId: string, branchId?: string): string {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `pos:shift-prompt-dismissed:${branchId ?? "default"}:${memberId}:${day}`;
}

function PostLoginShiftPrompt({ memberId, branchId }: { memberId: string; branchId?: string }) {
  const shiftQuery = useCurrentShiftQuery();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const key = shiftPromptStorageKey(memberId, branchId);

  let storedDismissed = false;
  if (typeof window !== "undefined") {
    try {
      storedDismissed = window.sessionStorage.getItem(key) === "1";
    } catch {
      storedDismissed = false;
    }
  }

  const shouldPrompt =
    shiftQuery.isSuccess &&
    !shiftQuery.data.shift &&
    dismissedKey !== key &&
    !storedDismissed;

  const dismiss = () => {
    setDismissedKey(key);
    try {
      window.sessionStorage.setItem(key, "1");
    } catch {
      // sessionStorage unavailable; in-memory dismissal still prevents re-opening
    }
  };

  if (!shouldPrompt) return null;

  return (
    <OpenShiftDialog
      open
      allowSkip
      onSkip={dismiss}
      onOpened={dismiss}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    />
  );
}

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
  if (!open) {
    return session ? (
      <PostLoginShiftPrompt memberId={session.memberId} branchId={session.branchId} />
    ) : null;
  }

  return (
    <LoginScreen
      key={session?.memberId ?? "nobody"}
      remembered={session?.locked ? session.memberId : undefined}
      rememberedMember={session?.locked ? session.member : undefined}
    />
  );
}
