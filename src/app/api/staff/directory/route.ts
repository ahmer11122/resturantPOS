import { and, asc, eq, isNull } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { staffMembers } from "@/server/db/schema";
import { ok, withHandler } from "@/server/http";

/** Picker-safe active staff directory for the authenticated branch (no PINs, phone, or hourly rate). */
export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);

  const staff = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      title: staffMembers.title,
      photoUrl: staffMembers.photoUrl,
      role: staffMembers.role,
      workplaceStation: staffMembers.workplaceStation,
      kdsStation: staffMembers.kdsStation,
      team: staffMembers.team,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, auth.branchId),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
      ),
    )
    .orderBy(asc(staffMembers.name))
    .all();

  return ok(
    { branchId: auth.branchId, staff },
    { headers: { "Cache-Control": "no-store" } },
  );
});
