"use client";

import { useSyncExternalStore } from "react";

/* Who is using the till right now. Kept in sessionStorage, so a reload keeps you signed in but a new tab
   or window starts at the sign-in screen. "locked" keeps the person but asks for a PIN again (auto-lock
   after Settings › Security › "Lock the till after", or Lock from the account menu). */
export interface Session {
  memberId: string;
  locked: boolean;
}

const KEY = "pos-session";
const listeners = new Set<() => void>();
let cache: Session | null | undefined;

function read(): Session | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function write(s: Session | null) {
  try {
    if (s) window.sessionStorage.setItem(KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked: the session still lives in memory for this page
  }
  cache = s;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const snapshot = () => (cache === undefined ? (cache = read()) : cache);

/** `undefined` on the server and while the page hydrates (not known yet), `null` when nobody is signed in. */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore(subscribe, snapshot, () => undefined);
}

export const signIn = (memberId: string) => write({ memberId, locked: false });
export const signOut = () => write(null);
export function lockSession() {
  const s = snapshot();
  if (s && !s.locked) write({ ...s, locked: true });
}
