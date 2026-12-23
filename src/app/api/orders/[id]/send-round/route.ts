import type { NextRequest } from "next/server";
import { sendRoundSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, hashPayload, ok, withHandler, withIdempotency } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { sendOrderRoundTx } from "@/server/services/orders";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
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
    const input = sendRoundSchema.parse(rawBody);
    const key = req.headers.get("idempotency-key") ?? "";
    const requestHash = hashPayload({ orderId: id, ...input });

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/orders/${id}/send-round`,
        actorId: auth.member.id,
        requestHash,
        successStatus: 200,
      },
      (tx) => sendOrderRoundTx(tx, { auth, orderId: id, input }),
    );

    let body = result.body;

    if (!result.replayed && body.tickets.length > 0) {
      const printOut = await printTicketsForBranch(db, auth.branchId, body.tickets);
      if (printOut.warnings.length > 0) {
        body = {
          ...body,
          printWarnings: [...body.printWarnings, ...printOut.warnings],
        };
      }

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

      publishPosEvent(auth.branchId, "order.updated", {
        orderId: body.order.id,
        billNo: body.order.billNo,
      });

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
  },
);
