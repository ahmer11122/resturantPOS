import type { NextRequest } from "next/server";
import { createQrOrderSchema } from "@/lib/validators/qr";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { getLanBaseUrl } from "@/server/network/lan-ip";
import { printTicketsForBranch } from "@/server/print/escpos";
import {
  createQrOrderTx,
  getPosQrSnapshot,
  resolveVerifiedTable,
  type CreateQrOrderResult,
} from "@/server/services/qr";

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const port = req.nextUrl.port || (req.headers.get("host")?.split(":")[1] ?? "");
  const lan = await getLanBaseUrl(port);

  const snapshot = getPosQrSnapshot(db, {
    branchId: auth.branchId,
    lan,
  });

  return ok(snapshot, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const input = await parseJson(req, createQrOrderSchema);
  const idemKey = req.headers.get("idempotency-key")?.trim() ?? "";

  let result: CreateQrOrderResult;
  let replayed = false;
  let status = 201;

  if (idemKey) {
    // Validate table token first so invalid/revoked tokens always fail 403 before touching idempotency_keys
    const table = resolveVerifiedTable(db, {
      token: input.tableToken ?? input.token,
      requestedTable: input.table ?? input.t,
    });
    const idem = withIdempotency(
      db,
      {
        key: idemKey,
        branchId: table.branchId,
        route: "POST /api/qr/orders",
        actorId: null,
        requestHash: hashPayload(input),
        successStatus: 201,
      },
      (tx) => createQrOrderTx(tx, { input }),
    );
    result = idem.body;
    replayed = idem.replayed;
    status = idem.status;
  } else {
    result = db.transaction((tx) => createQrOrderTx(tx, { input }));
  }

  let printWarnings = result.printWarnings;

  if (!replayed) {
    if (result.tickets.length > 0) {
      const printOut = await printTicketsForBranch(db, result.branchId, result.tickets);
      if (printOut.warnings.length > 0) {
        printWarnings = [...printWarnings, ...printOut.warnings];
      }

      if (result.posOrder) {
        publishPosEvent(
          result.branchId,
          result.createdNewPosOrder ? "order.created" : "order.updated",
          {
            orderId: result.posOrder.id,
            billNo: result.posOrder.billNo,
            tableId: result.tableId,
            tableNo: result.tableNo,
          },
        );
      }

      for (const ticket of result.tickets) {
        publishPosEvent(
          result.branchId,
          "kitchen.ticket.created",
          {
            ticketId: ticket.id,
            orderId: ticket.orderId,
            ticketNo: ticket.ticketNo,
            kind: ticket.kind,
            station: ticket.station,
            status: ticket.status,
            tableNo: result.tableNo,
          },
          { station: ticket.station },
        );
      }

      publishPosEvent(result.branchId, "table.updated", {
        tableId: result.tableId,
        tableNo: result.tableNo,
      });
    }

    publishPosEvent(result.branchId, "qr.order.created", {
      qrOrderId: result.order.id,
      orderNo: result.order.no,
      tableNo: result.tableNo,
      status: result.order.status,
      autoAccepted: result.autoAccepted,
    });
  }

  return ok(
    {
      order: result.order,
      items: result.items,
      autoAccepted: result.autoAccepted,
      posOrder: result.posOrder,
      tickets: result.tickets,
      printWarnings,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(replayed ? { "X-Idempotent-Replay": "true" } : {}),
      },
    },
  );
});
