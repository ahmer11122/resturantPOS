import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { branches } from "@/server/db/schema";
import { ApiError, ok, withHandler } from "@/server/http";
import { encodeTestPageEscPos, sendRawToPrinter } from "@/server/print/escpos";
import { getPrinterById } from "@/server/services/kitchen";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("staff") && !auth.perms.has("dayClose")) {
      throw new ApiError(403, "FORBIDDEN", 'Permission "staff" or "dayClose" is required');
    }

    const { id } = await ctx.params;
    const printer = getPrinterById(db, auth.branchId, id);
    const branch = db.select().from(branches).where(eq(branches.id, auth.branchId)).get();

    const paperWidth = printer.paperWidth === 58 ? 58 : 80;
    const bytes = encodeTestPageEscPos(printer.name, paperWidth, branch?.name ?? auth.branchId);
    const result = await sendRawToPrinter(printer, bytes);

    return ok(
      {
        ok: result.ok,
        error: result.error,
        printerId: printer.id,
        printerName: printer.name,
        paperWidth,
        bytesSent: result.bytesSent,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
