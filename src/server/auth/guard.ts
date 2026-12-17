import { and, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import type { ApprovalAction, Perm } from "@/lib/permissions";
import { getDb, type PosDb, type PosDbOrTx } from "@/server/db";
import { approvalTokens } from "@/server/db/schema";
import { ApiError, canonicalJson } from "@/server/http";
import { hashToken } from "./password";
import { readSessionToken, resolveSession, type AuthContext } from "./session";

export type { AuthContext, SafeStaffMember } from "./session";

export const APPROVAL_HEADER = "x-approval-token";

export function getApprovalTokenHeader(req: Request): string | null {
  const val = req.headers.get(APPROVAL_HEADER)?.trim();
  return val || null;
}

/**
 * Verifies the request's HTTP-only session cookie against SQLite.
 * By default rejects locked sessions (`401 SESSION_LOCKED`) unless `allowLocked: true`.
 */
export function requireAuth(
  req: NextRequest | Request,
  db: PosDb = getDb(),
  opts: { allowLocked?: boolean } = {},
): AuthContext {
  const token = readSessionToken(req);
  const auth = resolveSession(db, token);
  if (!auth) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
  }
  if (auth.locked && !opts.allowLocked) {
    throw new ApiError(401, "SESSION_LOCKED", "Till is locked; unlock with your PIN");
  }
  return auth;
}

export function requirePerm(auth: AuthContext, perm: Perm): void {
  if (!auth.perms.has(perm)) {
    throw new ApiError(403, "FORBIDDEN", `Permission "${perm}" is required`);
  }
}

export function assertBranchScope(auth: AuthContext, branchId: string): void {
  if (branchId !== auth.branchId) {
    throw new ApiError(403, "BRANCH_MISMATCH", "Resource does not belong to your active branch");
  }
}

export interface ConsumeApprovalOptions {
  token: string | null | undefined;
  branchId: string;
  requestedById: string;
  action: ApprovalAction;
  entityId?: string | null;
  amount?: number;
  params?: Record<string, unknown>;
}

export interface ConsumedApproval {
  tokenHash: string;
  approvedById: string;
  action: ApprovalAction;
}

/**
 * Synchronously validates and atomically consumes a single-use scoped manager approval token.
 * Must run inside a synchronous `better-sqlite3` transaction alongside the protected mutation.
 */
export function consumeApprovalToken(
  tx: PosDbOrTx,
  opts: ConsumeApprovalOptions,
): ConsumedApproval {
  const rawToken = opts.token?.trim();
  if (!rawToken) {
    throw new ApiError(403, "APPROVAL_REQUIRED", "Manager approval token is required");
  }

  const now = Date.now();
  const tokenHash = hashToken(rawToken);
  const row = tx
    .select()
    .from(approvalTokens)
    .where(eq(approvalTokens.tokenHash, tokenHash))
    .get();

  if (!row) {
    throw new ApiError(403, "APPROVAL_INVALID", "Invalid manager approval token");
  }
  if (row.usedAt !== null) {
    throw new ApiError(403, "APPROVAL_ALREADY_USED", "Manager approval token has already been used");
  }
  if (row.expiresAt <= now) {
    throw new ApiError(403, "APPROVAL_EXPIRED", "Manager approval token has expired");
  }
  if (row.branchId !== opts.branchId || row.requestedById !== opts.requestedById || row.action !== opts.action) {
    throw new ApiError(403, "APPROVAL_SCOPE_MISMATCH", "Approval token does not match this action or actor");
  }

  const expectedEntity = opts.entityId ?? null;
  if ((row.entityId ?? null) !== expectedEntity) {
    throw new ApiError(403, "APPROVAL_SCOPE_MISMATCH", "Approval token is bound to a different record");
  }

  if (opts.amount !== undefined) {
    if (row.maxAmount === null || opts.amount > row.maxAmount) {
      throw new ApiError(403, "APPROVAL_AMOUNT_EXCEEDED", "Requested amount exceeds manager-approved limit");
    }
  } else if (row.maxAmount !== null) {
    throw new ApiError(403, "APPROVAL_SCOPE_MISMATCH", "Approval token requires an amount check");
  }

  const expectedParams = canonicalJson(opts.params ?? {});
  if (row.approvedParamsJson !== expectedParams) {
    throw new ApiError(403, "APPROVAL_PARAMS_MISMATCH", "Approval token parameters do not match request");
  }

  const updated = tx
    .update(approvalTokens)
    .set({ usedAt: now })
    .where(and(eq(approvalTokens.tokenHash, tokenHash), isNull(approvalTokens.usedAt)))
    .run();

  if (updated.changes !== 1) {
    throw new ApiError(403, "APPROVAL_ALREADY_USED", "Manager approval token has already been used");
  }

  return {
    tokenHash,
    approvedById: row.approvedById,
    action: row.action,
  };
}
