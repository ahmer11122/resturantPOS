import { and, eq, lt } from "drizzle-orm";
import type { NextRequest, NextResponse } from "next/server";
import {
  effectivePerms,
  parsePermList,
  parseRolePerms,
  type KdsStation,
  type Perm,
  type RoleId,
} from "@/lib/permissions";
import type { TeamId } from "@/lib/staff-data";
import type { PosDb, PosDbOrTx } from "@/server/db";
import { sessions, settings, staffMembers } from "@/server/db/schema";
import { generateOpaqueToken, hashToken } from "./password";

export const SESSION_COOKIE_NAME = "pos_session";
export const SESSION_TTL_SEC = 12 * 60 * 60; // 43200s (12 hours)
const LAST_SEEN_TOUCH_MS = 60_000; // Throttle last_seen_at writes to 1/min under synchronous=FULL

export interface SafeStaffMember {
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

export interface AuthContext {
  tokenHash: string;
  branchId: string;
  locked: boolean;
  expiresAt: number;
  member: SafeStaffMember;
  perms: Set<Perm>;
}

export function sessionCookieOptions(maxAge = SESSION_TTL_SEC) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
    secure: process.env.USE_HTTPS === "true",
  };
}

export function attachSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions());
  return res;
}

export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(0));
  return res;
}

export function readSessionToken(req: NextRequest | Request): string | null {
  if ("cookies" in req && typeof req.cookies?.get === "function") {
    const val = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (val) return val;
  }
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      const raw = part.slice(idx + 1).trim();
      return raw ? decodeURIComponent(raw) : null;
    }
  }
  return null;
}

/** Creates a new persisted session synchronously and returns the opaque cookie token. */
export function createSession(
  db: PosDb,
  opts: { memberId: string; branchId: string; deviceLabel?: string },
): { token: string; tokenHash: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_SEC * 1000;
  const { token, tokenHash } = generateOpaqueToken();

  db.transaction((tx) => {
    tx.delete(sessions).where(lt(sessions.expiresAt, now)).run();
    tx.insert(sessions)
      .values({
        tokenHash,
        memberId: opts.memberId,
        branchId: opts.branchId,
        locked: 0,
        deviceLabel: opts.deviceLabel ?? "",
        expiresAt,
        lastSeenAt: now,
        createdAt: now,
      })
      .run();
  });

  return { token, tokenHash, expiresAt };
}

/** Resolves an opaque session token into an authoritative `AuthContext` (never exposing `pinHash`). */
export function resolveSession(db: PosDb, token: string | null | undefined): AuthContext | null {
  if (!token) return null;
  const now = Date.now();
  const tokenHash = hashToken(token);

  const row = db
    .select({
      tokenHash: sessions.tokenHash,
      branchId: sessions.branchId,
      locked: sessions.locked,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      memberId: staffMembers.id,
      memberBranchId: staffMembers.branchId,
      empId: staffMembers.empId,
      name: staffMembers.name,
      title: staffMembers.title,
      photoUrl: staffMembers.photoUrl,
      role: staffMembers.role,
      workplaceStation: staffMembers.workplaceStation,
      kdsStation: staffMembers.kdsStation,
      team: staffMembers.team,
      pinLength: staffMembers.pinLength,
      extraPermsJson: staffMembers.extraPermsJson,
      revokedPermsJson: staffMembers.revokedPermsJson,
      active: staffMembers.active,
      deletedAt: staffMembers.deletedAt,
      securityConfigJson: settings.securityConfigJson,
    })
    .from(sessions)
    .innerJoin(staffMembers, eq(sessions.memberId, staffMembers.id))
    .leftJoin(settings, eq(settings.branchId, sessions.branchId))
    .where(eq(sessions.tokenHash, tokenHash))
    .get();

  if (!row) return null;

  if (row.expiresAt <= now || row.active !== 1 || row.deletedAt !== null) {
    db.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
    return null;
  }

  if (now - row.lastSeenAt >= LAST_SEEN_TOUCH_MS) {
    db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.tokenHash, tokenHash)).run();
  }

  const rolePerms = parseRolePerms(row.securityConfigJson);
  const perms = effectivePerms(
    row.role,
    rolePerms,
    parsePermList(row.extraPermsJson),
    parsePermList(row.revokedPermsJson),
  );

  return {
    tokenHash: row.tokenHash,
    branchId: row.branchId,
    locked: row.locked === 1,
    expiresAt: row.expiresAt,
    member: {
      id: row.memberId,
      branchId: row.memberBranchId,
      empId: row.empId,
      name: row.name,
      title: row.title,
      photoUrl: row.photoUrl,
      role: row.role,
      workplaceStation: row.workplaceStation,
      kdsStation: row.kdsStation,
      team: row.team,
      pinLength: row.pinLength,
      active: row.active === 1,
    },
    perms,
  };
}

export function setSessionLocked(dbOrTx: PosDbOrTx, tokenHash: string, locked: boolean): void {
  dbOrTx
    .update(sessions)
    .set({ locked: locked ? 1 : 0, lastSeenAt: Date.now() })
    .where(eq(sessions.tokenHash, tokenHash))
    .run();
}

export function deleteSession(dbOrTx: PosDbOrTx, tokenHash: string): void {
  dbOrTx.delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
}

/** Immediately revokes every active session for a staff member (used on deactivation / PIN reset). */
export function revokeMemberSessions(dbOrTx: PosDbOrTx, memberId: string): number {
  const res = dbOrTx.delete(sessions).where(eq(sessions.memberId, memberId)).run();
  return res.changes;
}

export function revokeOtherBranchSessions(dbOrTx: PosDbOrTx, memberId: string, branchId: string): number {
  const res = dbOrTx
    .delete(sessions)
    .where(and(eq(sessions.memberId, memberId), eq(sessions.branchId, branchId)))
    .run();
  return res.changes;
}
