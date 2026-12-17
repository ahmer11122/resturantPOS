import { and, eq, isNotNull, isNull, lt } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { approveBodySchema } from "@/lib/validators/auth";
import { requireAuth } from "@/server/auth/guard";
import { generateOpaqueToken, verifyPin } from "@/server/auth/password";
import {
  checkPinRateLimit,
  clearMemberPinFailures,
  getClientIp,
  recordPinFailure,
} from "@/server/auth/rate-limit";
import { getDb } from "@/server/db";
import { approvalTokens, staffMembers } from "@/server/db/schema";
import { ApiError, canonicalJson, ok, parseJson, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

const APPROVAL_TTL_MS = 60_000; // 60 seconds per Contract #6

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const body = await parseJson(req, approveBodySchema);
  const ip = getClientIp(req);
  const limiterKey = `approve:${auth.member.id}`;

  checkPinRateLimit({ memberId: limiterKey, ip });

  const managers = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      pinHash: staffMembers.pinHash,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, auth.branchId),
        eq(staffMembers.role, "manager"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
        isNotNull(staffMembers.pinHash),
      ),
    )
    .all();

  const matches = await Promise.all(
    managers.map(async (m) => ({
      manager: m,
      valid: await verifyPin(body.pin, m.pinHash),
    })),
  );

  const approver = matches.find((m) => m.valid)?.manager ?? null;
  if (!approver) {
    recordPinFailure({ memberId: limiterKey, ip });
    throw new ApiError(403, "MANAGER_PIN_INVALID", "That PIN does not belong to an active manager");
  }

  clearMemberPinFailures(limiterKey);

  const now = Date.now();
  const expiresAt = now + APPROVAL_TTL_MS;
  const { token, tokenHash } = generateOpaqueToken();
  const approvedParamsJson = canonicalJson(body.params ?? {});

  db.transaction((tx) => {
    tx.delete(approvalTokens).where(lt(approvalTokens.expiresAt, now)).run();
    tx.insert(approvalTokens)
      .values({
        tokenHash,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        approvedById: approver.id,
        action: body.action,
        entityId: body.entityId ?? null,
        maxAmount: body.maxAmount ?? null,
        approvedParamsJson,
        expiresAt,
        createdAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById: approver.id,
      kind: "approval_granted",
      entityType: "approval_token",
      entityId: body.entityId ?? null,
      amount: body.maxAmount ?? null,
      summary: `${approver.name} approved ${body.action} for ${auth.member.name}`,
      meta: { action: body.action, params: body.params ?? {} },
    });
  });

  return ok(
    {
      approvalToken: token,
      approvedBy: {
        id: approver.id,
        empId: approver.empId,
        name: approver.name,
      },
      action: body.action,
      expiresAt,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
