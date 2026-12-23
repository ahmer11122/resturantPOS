import type { NextRequest } from "next/server";
import { updateSectionSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { deleteMenuSection, updateMenuSection } from "@/server/services/menu";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");
    const { id } = await ctx.params;
    const input = await parseJson(req, updateSectionSchema);
    const updated = updateMenuSection(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      id,
      input,
    });
    publishPosEvent(auth.branchId, "menu.updated", {
      action: "section_updated",
      sectionId: updated.id,
    });
    return ok(updated);
  },
);

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");
    const { id } = await ctx.params;
    const data = deleteMenuSection(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      id,
    });
    publishPosEvent(auth.branchId, "menu.updated", {
      action: "section_deleted",
      sectionId: data.id,
    });
    return ok(data);
  },
);
