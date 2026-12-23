import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { orders } from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { assertKitchenAccess, claimKitchenTicket } from "@/server/services/kitchen";

const claimTicketSchema = z.object({
  release: z.boolean().optional(),
});

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    assertKitchenAccess(auth);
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
    const input = claimTicketSchema.parse(rawBody);

    const ticket = claimKitchenTicket(db, {
      auth,
      ticketId: id,
      release: input.release,
    });

    const orderRow = db
      .select({ tableNo: orders.tableNo })
      .from(orders)
      .where(eq(orders.id, ticket.orderId))
      .get();

    publishPosEvent(
      auth.branchId,
      "kitchen.ticket.updated",
      {
        ticketId: ticket.id,
        orderId: ticket.orderId,
        ticketNo: ticket.ticketNo,
        kind: ticket.kind,
        station: ticket.station,
        status: ticket.status,
        tableNo: orderRow?.tableNo ?? null,
        claimedById: ticket.claimedById,
        claimedByName: ticket.claimedByName,
        claimedAt: ticket.claimedAt,
      },
      { station: ticket.station },
    );

    return ok({ ticket }, { headers: { "Cache-Control": "no-store" } });
  },
);
