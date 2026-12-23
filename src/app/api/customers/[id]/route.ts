import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import {
  getCustomerDetail,
  updateCustomer,
  updateCustomerSchema,
} from "@/server/services/customers";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", 'Permission "orders" or "reports" is required');
    }

    const { id } = await ctx.params;
    const detail = getCustomerDetail(db, auth.branchId, id);
    return ok(detail, { headers: { "Cache-Control": "no-store" } });
  },
);

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");

    const { id } = await ctx.params;
    const input = await parseJson(req, updateCustomerSchema);
    const customer = updateCustomer(db, { auth, customerId: id, input });

    publishPosEvent(auth.branchId, "customer.updated", { customerId: customer.id });

    return ok({ customer }, { headers: { "Cache-Control": "no-store" } });
  },
);
