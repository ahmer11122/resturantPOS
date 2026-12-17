import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/server/db";
import { branches, staffMembers } from "@/server/db/schema";
import { DEFAULT_BRANCH_ID } from "@/server/db/seed";
import { ok, withHandler } from "@/server/http";

export const GET = withHandler(() => {
  const db = getDb();
  const branch =
    db.select({ id: branches.id }).from(branches).where(eq(branches.id, DEFAULT_BRANCH_ID)).get() ??
    db.select({ id: branches.id }).from(branches).limit(1).get();

  const branchId = branch?.id ?? DEFAULT_BRANCH_ID;
  const rows = db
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
      pinLength: staffMembers.pinLength,
      pinHash: staffMembers.pinHash,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, branchId),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
      ),
    )
    .orderBy(asc(staffMembers.name))
    .all();

  const staff = rows.map(({ pinHash, ...rest }) => ({
    ...rest,
    hasPin: Boolean(pinHash),
  }));

  const maxPinLength = staff.reduce(
    (max, member) => (member.hasPin ? Math.max(max, member.pinLength) : max),
    4,
  );

  return ok(
    { branchId, staff, maxPinLength },
    { headers: { "Cache-Control": "no-store" } },
  );
});
