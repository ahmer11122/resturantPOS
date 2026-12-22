import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import {
  effectivePerms,
  parsePermList,
  parseRolePerms,
  ROLE_SENIORITY,
} from "@/lib/permissions";
import { loginBodySchema } from "@/lib/validators/auth";
import { verifyPin } from "@/server/auth/password";
import {
  checkPinRateLimit,
  clearMemberPinFailures,
  getClientIp,
  isMemberRateLimited,
  recordPinFailure,
} from "@/server/auth/rate-limit";
import {
  attachSessionCookie,
  createSession,
  deleteSession,
  readSessionToken,
  type SafeStaffMember,
} from "@/server/auth/session";
import { hashToken } from "@/server/auth/password";
import { getDb } from "@/server/db";
import { settings, staffMembers, type StaffMemberRow } from "@/server/db/schema";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

function toSafeMember(row: StaffMemberRow): SafeStaffMember {
  return {
    id: row.id,
    branchId: row.branchId,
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
  };
}

export const POST = withHandler(async (req: NextRequest) => {
  const body = await parseJson(req, loginBodySchema);
  const ip = getClientIp(req);
  const db = getDb();

  let matched: StaffMemberRow | null = null;

  if (body.memberId) {
    // Strict single-member login with exact per-member + IP rate limiting
    checkPinRateLimit({ memberId: body.memberId, ip });

    const candidate = db
      .select()
      .from(staffMembers)
      .where(
        and(
          eq(staffMembers.id, body.memberId),
          eq(staffMembers.active, 1),
          isNull(staffMembers.deletedAt),
        ),
      )
      .get();

    const valid = candidate?.pinHash ? await verifyPin(body.pin, candidate.pinHash) : false;
    if (!candidate || !valid) {
      recordPinFailure({ memberId: body.memberId, ip });
      throw new ApiError(401, "INVALID_PIN", "That PIN isn't right. Try again.");
    }
    matched = candidate;
  } else {
    // PIN-only login (matches LoginScreen UX; optional preferredMemberId unlocks locked till first)
    checkPinRateLimit({ ip, pinOnly: true });

    const candidates = db
      .select()
      .from(staffMembers)
      .where(
        and(
          eq(staffMembers.active, 1),
          isNull(staffMembers.deletedAt),
          isNotNull(staffMembers.pinHash),
        ),
      )
      .orderBy(asc(staffMembers.name))
      .all();

    candidates.sort((a, b) => {
      if (body.preferredMemberId) {
        if (a.id === body.preferredMemberId && b.id !== body.preferredMemberId) return -1;
        if (b.id === body.preferredMemberId && a.id !== body.preferredMemberId) return 1;
      }
      const rankDiff = ROLE_SENIORITY.indexOf(a.role) - ROLE_SENIORITY.indexOf(b.role);
      return rankDiff !== 0 ? rankDiff : a.name.localeCompare(b.name);
    });

    // Fast path for unlocking a locked till: check preferred member first (1 scrypt call instead of N)
    let hit: StaffMemberRow | null = null;
    let remaining = candidates;
    if (body.preferredMemberId && candidates[0]?.id === body.preferredMemberId) {
      if (await verifyPin(body.pin, candidates[0].pinHash)) {
        hit = candidates[0];
      } else {
        remaining = candidates.slice(1);
      }
    }

    if (!hit && remaining.length > 0) {
      const checks = await Promise.all(
        remaining.map(async (c) => ({
          candidate: c,
          valid: await verifyPin(body.pin, c.pinHash),
        })),
      );
      hit = checks.find((c) => c.valid)?.candidate ?? null;
    }

    if (!hit) {
      recordPinFailure({ memberId: body.preferredMemberId, ip, pinOnly: true });
      throw new ApiError(401, "INVALID_PIN", "That PIN isn't right. Try again.");
    }

    if (isMemberRateLimited(hit.id)) {
      checkPinRateLimit({ memberId: hit.id, ip });
    }
    matched = hit;
  }

  clearMemberPinFailures(matched.id);

  // Replace any prior session cookie cleanly (e.g. switching users from a locked till)
  const previousToken = readSessionToken(req);
  if (previousToken) {
    deleteSession(db, hashToken(previousToken));
  }

  const { token, expiresAt } = createSession(db, {
    memberId: matched.id,
    branchId: matched.branchId,
    deviceLabel: body.deviceLabel,
  });

  const branchSettings = db
    .select({ securityConfigJson: settings.securityConfigJson })
    .from(settings)
    .where(eq(settings.branchId, matched.branchId))
    .get();

  const rolePerms = parseRolePerms(branchSettings?.securityConfigJson);
  const perms = effectivePerms(
    matched.role,
    rolePerms,
    parsePermList(matched.extraPermsJson),
    parsePermList(matched.revokedPermsJson),
  );

  writeAuditLog(db, {
    branchId: matched.branchId,
    actorId: matched.id,
    kind: "auth_login",
    entityType: "session",
    entityId: matched.id,
    summary: `${matched.name} signed in`,
    meta: { ip, deviceLabel: body.deviceLabel ?? "" },
  });

  const res = ok(
    {
      session: {
        memberId: matched.id,
        branchId: matched.branchId,
        locked: false,
        expiresAt,
      },
      member: toSafeMember(matched),
      perms: [...perms],
    },
    { headers: { "Cache-Control": "no-store" } },
  );

  return attachSessionCookie(res, token);
});
