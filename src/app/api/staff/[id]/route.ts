import type { NextRequest } from "next/server";
import { updateStaffSchema } from "@/lib/validators/staff";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  deleteStaffMember,
  getBranchStaffMember,
  updateStaffMember,
} from "@/server/services/staff";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;

    const data = getBranchStaffMember(db, { auth, memberId: id });
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");
    const { id } = await ctx.params;
    const input = await parseJson(req, updateStaffSchema);

    const data = updateStaffMember(db, { auth, memberId: id, input });
    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: id,
      action: input.active === false ? "deactivated" : "updated",
    });

    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");
    const { id } = await ctx.params;

    const data = deleteStaffMember(db, { auth, memberId: id });
    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: id,
      action: "deleted",
    });

    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);
