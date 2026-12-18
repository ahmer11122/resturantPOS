import type { NextRequest } from "next/server";
import { printTicketSchema } from "@/lib/validators/kitchen";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { getKitchenTicketById } from "@/server/services/kitchen";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;

    const rawText = await req.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
      }
    }
    const input = printTicketSchema.parse(rawBody);

    // Enforces auth, branch scope, and kds_station policy for role === "kitchen"
    const ticket = getKitchenTicketById(db, auth, id);

    // Run ESC/POS socket print outside any DB transaction
    const outcome = await printTicketsForBranch(db, auth.branchId, [ticket], {
      force: true,
      printerId: input.printerId,
    });

    return ok(
      {
        ok: outcome.ok,
        error: outcome.error,
        ticket,
        results: outcome.results,
        warnings: outcome.warnings,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
