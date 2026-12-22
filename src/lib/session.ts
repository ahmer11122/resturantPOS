"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { KdsStation, Perm, RoleId } from "@/lib/permissions";
import type { TeamId } from "@/lib/staff-data";

export interface SessionMember {
  id: string;
  branchId: string;
  empId: string;
  name: string;
  title: string;
  photoUrl: string;
  role: RoleId;
  workplaceStation: string;
  kdsStation: KdsStation | null;
  team: TeamId;
  pinLength: number;
  active: boolean;
}

/**
 * Authoritative server-backed till session (HTTP-only `pos_session` cookie).
 * Keeps `{ memberId, locked }` backward-compatible with every existing consumer.
 */
export interface Session {
  memberId: string;
  locked: boolean;
  branchId?: string;
  expiresAt?: number;
  member?: SessionMember;
  perms?: Perm[];
}

interface AuthMePayload {
  ok: true;
  data: {
    session: { memberId: string; branchId: string; locked: boolean; expiresAt: number };
    member: SessionMember;
    perms: Perm[];
  };
}

interface ApiFailurePayload {
  ok: false;
  error?: { code?: string; message?: string; details?: { retryAfterSec?: number } };
}

const listeners = new Set<() => void>();
let cache: Session | null | undefined = undefined;
let inflight: Promise<Session | null> | null = null;
let initialized = false;

function setSession(next: Session | null): void {
  cache = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function toSession(payload: AuthMePayload["data"]): Session {
  return {
    memberId: payload.session.memberId,
    branchId: payload.session.branchId,
    locked: payload.session.locked,
    expiresAt: payload.session.expiresAt,
    member: payload.member,
    perms: payload.perms,
  };
}

const AUTH_TIMEOUT_MS = 8_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = AUTH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "AbortError"));
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches the authoritative session from `GET /api/auth/me` (deduplicated across mounted hooks). */
export async function refreshSession(): Promise<Session | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetchWithTimeout("/api/auth/me", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        setSession(null);
        return null;
      }
      const json = (await res.json()) as AuthMePayload;
      if (json.ok && json.data?.session) {
        const next = toSession(json.data);
        setSession(next);
        return next;
      }
      setSession(null);
      return null;
    } catch {
      setSession(null);
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * `undefined` on the server and while checking `/api/auth/me`, `null` when nobody is signed in,
 * or the active server-verified `Session` (locked or unlocked).
 */
export function useSession(): Session | null | undefined {
  const session = useSyncExternalStore(
    subscribe,
    () => cache,
    () => undefined,
  );

  useEffect(() => {
    if (initialized) return;
    initialized = true;
    void refreshSession();
  }, []);

  return session;
}

export function useHasPerm(perm: Perm): boolean {
  const session = useSession();
  if (!session || session.locked || !session.perms) return false;
  return session.perms.includes(perm);
}

export type LoginResult =
  | { ok: true; session: Session }
  | { ok: false; code: string; message: string; retryAfterSec?: number };

/** Authenticates against `POST /api/auth/login` and sets the HTTP-only session cookie. */
export async function loginWithPin(input: {
  pin: string;
  memberId?: string;
  preferredMemberId?: string;
  deviceLabel?: string;
}): Promise<LoginResult> {
  try {
    const res = await fetchWithTimeout("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const json = (await res.json()) as AuthMePayload | ApiFailurePayload;
    if (!res.ok || !json.ok) {
      const err = !json.ok ? json.error : undefined;
      return {
        ok: false,
        code: err?.code ?? "LOGIN_FAILED",
        message: err?.message ?? "That PIN isn't right. Try again.",
        retryAfterSec: err?.details?.retryAfterSec,
      };
    }
    initialized = true;
    const next = toSession(json.data);
    setSession(next);
    return { ok: true, session: next };
  } catch {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: "Cannot reach the POS server. Check your LAN connection.",
    };
  }
}

/** Backward-compatible local setter; prefer `loginWithPin()` for real PIN authentication. */
export const signIn = (memberId: string) => {
  initialized = true;
  setSession({ ...(cache ?? {}), memberId, locked: false });
};

/** Ends the server session (`POST /api/auth/logout`) and clears client session state. */
export async function signOut(): Promise<void> {
  initialized = true;
  setSession(null);
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
  } catch {
    // Local session is already cleared; cookie expires or fails next auth check
  }
}

/** Locks the current server session (`POST /api/auth/lock`) so PIN re-entry is required. */
export async function lockSession(): Promise<void> {
  if (!cache || cache.locked) return;
  setSession({ ...cache, locked: true });
  try {
    await fetch("/api/auth/lock", {
      method: "POST",
      credentials: "same-origin",
    });
  } catch {
    // Session remains locked in UI; next auth call re-syncs with server
  }
}
