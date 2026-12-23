import type { NextRequest } from "next/server";
import { updatePrinterSchema, validatePrinterAddressForLink } from "@/lib/validators/kitchen";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { deletePrinter, getPrinterById, updatePrinter } from "@/server/services/kitchen";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");

    const { id } = await ctx.params;
    const input = await parseJson(req, updatePrinterSchema);
    const existing = getPrinterById(db, auth.branchId, id);
    const nextLink = input.linkType ?? existing.linkType;
    const nextAddress = input.address ?? existing.address;
    const addrError = validatePrinterAddressForLink(nextLink, nextAddress);
    if (addrError) {
      throw new ApiError(400, "VALIDATION_ERROR", addrError);
    }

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
