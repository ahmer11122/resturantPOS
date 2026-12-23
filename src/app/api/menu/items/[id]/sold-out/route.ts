import type { NextRequest } from "next/server";
import { soldOutBodySchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { setMenuItemSoldOut } from "@/server/services/menu";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");
    const { id } = await ctx.params;

    let soldOut: boolean | undefined;
    const rawText = await req.text();
    if (rawText.trim()) {
      let raw: unknown;
      try {
        raw = JSON.parse(rawText);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
      }
      const parsed = soldOutBodySchema.parse(raw);
      soldOut = parsed.soldOut;
    }

    const data = setMenuItemSoldOut(db, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      id,
      soldOut,
    });
    publishPosEvent(auth.branchId, "menu.updated", {
      action: "item_sold_out",
      itemId: data.id,
      soldOut: data.soldOut,
    });
    return ok(data);
  },
);
