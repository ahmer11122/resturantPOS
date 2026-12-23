import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  correctPunch,
  correctPunchSchema,
  listMemberPunches,
  memberPunchesQuerySchema,
} from "@/server/services/staff-ops";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const sp = req.nextUrl.searchParams;
    const query = memberPunchesQuerySchema.parse({
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
    });

    const data = listMemberPunches(db, auth, id, query);
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, correctPunchSchema);

    const result = correctPunch(db, auth, { ...input, memberId: id });

    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: id,
      businessDate: input.businessDate,
      action: "punch_corrected",
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
