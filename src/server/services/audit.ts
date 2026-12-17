import { newId } from "@/lib/id";
import type { PosDbOrTx } from "@/server/db";
import { auditLogs } from "@/server/db/schema";

export interface AuditLogInput {
  branchId: string;
  actorId?: string | null;
  approvedById?: string | null;
  kind: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  reason?: string | null;
  amount?: number | null;
  meta?: Record<string, unknown>;
}

/** Appends an immutable audit entry synchronously (safe inside or outside `db.transaction`). */
export function writeAuditLog(dbOrTx: PosDbOrTx, input: AuditLogInput): string {
  const id = newId();
  dbOrTx
    .insert(auditLogs)
    .values({
      id,
      branchId: input.branchId,
      actorId: input.actorId ?? null,
      approvedById: input.approvedById ?? null,
      kind: input.kind,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      summary: input.summary,
      reason: input.reason ?? null,
      amount: input.amount ?? null,
      metaJson: JSON.stringify(input.meta ?? {}),
      createdAt: Date.now(),
    })
    .run();
  return id;
}
