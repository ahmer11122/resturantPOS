import type { NextRequest } from "next/server";
import { createOrderSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { createOrderTx } from "@/server/services/orders";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");

  const input = await parseJson(req, createOrderSchema);
  const key = req.headers.get("idempotency-key") ?? "";
  const requestHash = hashPayload(input);

  const result = withIdempotency(
    db,
    {
      key,
      branchId: auth.branchId,
      route: "POST /api/orders",
      actorId: auth.member.id,
      requestHash,
      successStatus: 201,
    },
    (tx) => createOrderTx(tx, { auth, input }),
  );

  let body = result.body;

  if (!result.replayed) {
    // Non-blocking ESC/POS KOT print strictly outside the synchronous SQLite transaction
    if (body.tickets.length > 0) {
      const printOut = await printTicketsForBranch(db, auth.branchId, body.tickets);
      if (printOut.warnings.length > 0) {
        body = {
          ...body,
          printWarnings: [...body.printWarnings, ...printOut.warnings],
        };
      }
    }

    publishPosEvent(auth.branchId, "order.created", {
      orderId: body.order.id,
      billNo: body.order.billNo,
      tableId: body.order.tableId,
    });

    for (const ticket of body.tickets) {
      publishPosEvent(
        auth.branchId,
        "kitchen.ticket.created",
        {
          ticketId: ticket.id,
          orderId: ticket.orderId,
          ticketNo: ticket.ticketNo,
          kind: ticket.kind,
          station: ticket.station,
        },
        { station: ticket.station },
      );
    }

    if (body.order.tableId) {
      publishPosEvent(auth.branchId, "table.updated", {
        tableId: body.order.tableId,
        tableNo: body.order.tableNo,
      });
    }

    if (body.auto86MenuItemIds?.length) {
      publishPosEvent(auth.branchId, "menu.updated", {
        reason: "auto_86",
        menuItemIds: body.auto86MenuItemIds,
      });
      publishPosEvent(auth.branchId, "notification.created", {
        kind: "menu_auto_86",
        menuItemIds: body.auto86MenuItemIds,
      });
    }
  }

  return ok(body, {
    status: result.status,
    headers: {
      "Cache-Control": "no-store",
      ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
    },
  });
});
