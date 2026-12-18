import type { NextRequest } from "next/server";
import { updatePrinterSchema } from "@/lib/validators/kitchen";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { deletePrinter, updatePrinter } from "@/server/services/kitchen";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");

    const { id } = await ctx.params;
    const input = await parseJson(req, updatePrinterSchema);
    const printer = updatePrinter(db, auth, id, input);

    publishPosEvent(auth.branchId, "printer.updated", {
      printerId: printer.id,
      action: "updated",
    });

    return ok({ printer }, { headers: { "Cache-Control": "no-store" } });
  },
);

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");

    const { id } = await ctx.params;
    const deleted = deletePrinter(db, auth, id);

    publishPosEvent(auth.branchId, "printer.updated", {
      printerId: deleted.id,
      action: "deleted",
    });

    return ok(deleted, { headers: { "Cache-Control": "no-store" } });
  },
);
