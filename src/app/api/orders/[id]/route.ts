import type { NextRequest } from "next/server";
import { updateOrderSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateOpenOrder } from "@/server/services/orders";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, updateOrderSchema);
    const result = updateOpenOrder(db, { auth, orderId: id, input });

    publishPosEvent(auth.branchId, "order.updated", {
      orderId: result.order.id,
      billNo: result.order.billNo,
      tableId: result.order.tableId,
    });

    for (const tk of result.ticketsUpdated) {
      publishPosEvent(
        auth.branchId,
        "kitchen.ticket.updated",
        {
          ticketId: tk.id,
          orderId: result.order.id,
          station: tk.station,
        },
        { station: tk.station },
      );
    }

    for (const tableId of result.affectedTableIds) {
      publishPosEvent(auth.branchId, "table.updated", {
        tableId,
      });
    }

    return ok(
      { order: result.order },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
