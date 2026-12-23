import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { updateTicketSchema } from "@/lib/validators/kitchen";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { orders } from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateKitchenTicketStatusWithEvents } from "@/server/services/kitchen";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, updateTicketSchema);

    const { ticket, notificationCreated, notificationResolved } =
      updateKitchenTicketStatusWithEvents(db, { auth, ticketId: id, input });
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

    if (notificationCreated) {
      publishPosEvent(auth.branchId, "notification.created", {
        kind: "ticket_ready",
        entityId: ticket.id,
        ticketNo: ticket.ticketNo,
        station: ticket.station,
        tableNo: orderRow?.tableNo ?? null,
      });
    } else if (notificationResolved) {
      publishPosEvent(auth.branchId, "notification.updated", {
        kind: "ticket_ready",
        entityId: ticket.id,
        resolved: true,
      });
    }

    return ok({ ticket }, { headers: { "Cache-Control": "no-store" } });
  },
);
