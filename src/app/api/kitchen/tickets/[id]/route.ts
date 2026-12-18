import type { NextRequest } from "next/server";
import { updateTicketSchema } from "@/lib/validators/kitchen";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateKitchenTicketStatus } from "@/server/services/kitchen";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, updateTicketSchema);

    const ticket = updateKitchenTicketStatus(db, { auth, ticketId: id, input });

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
      },
      { station: ticket.station },
    );

    return ok({ ticket }, { headers: { "Cache-Control": "no-store" } });
  },
);
