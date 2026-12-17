import type { NextRequest } from "next/server";
import { patchBranchSchema } from "@/lib/validators/settings";
import { assertBranchScope, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { patchBranch } from "@/server/services/settings";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    assertBranchScope(auth, id);
    requirePerm(auth, "staff");

    const patch = await parseJson(req, patchBranchSchema);
    const branch = patchBranch(db, {
      branchId: id,
      actorId: auth.member.id,
      patch,
    });
    return ok(branch, { headers: { "Cache-Control": "no-store" } });
  },
);
