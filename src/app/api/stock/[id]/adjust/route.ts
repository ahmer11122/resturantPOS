import type { NextRequest } from "next/server";
import { adjustStockSchema } from "@/lib/validators/stock";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { hashPayload, ok, parseJson, withHandler, withIdempotency } from "@/server/http";
import { adjustStockItemTx } from "@/server/services/stock";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

    const { id } = await ctx.params;
    const input = await parseJson(req, adjustStockSchema);
    const idemKey = req.headers.get("idempotency-key")?.trim();

    if (idemKey) {
      const result = withIdempotency(
        db,
        {
          key: idemKey,
          branchId: auth.branchId,
          route: `POST /api/stock/${id}/adjust`,
          actorId: auth.member.id,
          requestHash: hashPayload({ itemId: id, input }),
          successStatus: 200,
        },
        (tx) => adjustStockItemTx(tx, { auth, itemId: id, input }),
      );

      if (!result.replayed) {
        publishPosEvent(auth.branchId, "stock.updated", {
          stockItemId: id,
          kind: input.kind,
        });
        if (result.body.auto86MenuItemIds?.length) {
          publishPosEvent(auth.branchId, "menu.updated", {
            reason: "auto_86",
            menuItemIds: result.body.auto86MenuItemIds,
          });
          publishPosEvent(auth.branchId, "notification.created", {
            kind: "menu_auto_86",
            menuItemIds: result.body.auto86MenuItemIds,
          });
        }
      }

      return ok(result.body, {
        status: result.status,
        headers: {
          "Cache-Control": "no-store",
          ...(result.replayed ? { "X-Idempotent-Replay": "true" } : {}),
        },
      });
    }

    const body = db.transaction((tx) => adjustStockItemTx(tx, { auth, itemId: id, input }));
    publishPosEvent(auth.branchId, "stock.updated", {
      stockItemId: id,
      kind: input.kind,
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

    return ok(body, { headers: { "Cache-Control": "no-store" } });
  },
);
