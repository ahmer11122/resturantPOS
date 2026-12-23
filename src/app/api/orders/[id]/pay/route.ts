import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { payOrderSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { settings } from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { printBillReceiptForBranch } from "@/server/print/escpos";
import { getBillById } from "@/server/services/bills";
import { payAndCloseOrderTx } from "@/server/services/orders";

function shouldKickDrawer(
  prefsJson: string | null | undefined,
  payments: ReadonlyArray<{ method: string }>,
): boolean {
  let drawerKick = "cash";
  if (prefsJson) {
    try {
      const parsed = JSON.parse(prefsJson) as { drawerKick?: unknown };
      if (parsed.drawerKick === "all" || parsed.drawerKick === "never" || parsed.drawerKick === "cash") {
        drawerKick = parsed.drawerKick;
      }
    } catch {
      // Fallback to default "cash"
    }
  }
  if (drawerKick === "never") return false;
  if (drawerKick === "all") return true;
  return payments.some((p) => p.method === "Cash");
}

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, payOrderSchema);
    const key = req.headers.get("idempotency-key") ?? "";
    const approvalToken = getApprovalTokenHeader(req);

    const result = withIdempotency(
      db,
      {
        key,
        branchId: auth.branchId,
        route: `POST /api/orders/${id}/pay`,
        actorId: auth.member.id,
        requestHash: hashPayload({ orderId: id, input }),
        successStatus: 200,
      },
      (tx) => payAndCloseOrderTx(tx, { auth, orderId: id, input, approvalToken }),
    );

    let body = result.body;

    if (!result.replayed) {
      // Non-blocking receipt print + drawer kick strictly outside the DB transaction
      const bill = getBillById(db, auth.branchId, body.order.id);
      const settingsRow = db.select().from(settings).where(eq(settings.branchId, auth.branchId)).get();
      const kickDrawer = shouldKickDrawer(settingsRow?.prefsJson, body.payments);
      const printOut = await printBillReceiptForBranch(db, auth.branchId, bill, { kickDrawer });
      if (printOut.warnings.length > 0) {
        body = {
          ...body,
          printWarnings: [...body.printWarnings, ...printOut.warnings],
        };
      }

      publishPosEvent(auth.branchId, "order.paid", {
        orderId: body.order.id,
        billNo: body.order.billNo,
        total: body.order.total,
      });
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
  },
);
