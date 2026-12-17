import type { NextRequest } from "next/server";
import { createCustomerSchema } from "@/lib/validators/payments";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { createCustomer, listCustomers } from "@/server/services/customers";

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"reports\" is required");
  }

  const search = req.nextUrl.searchParams.get("q") ?? undefined;
  const creditOnly = req.nextUrl.searchParams.get("creditOnly") === "1";
  const customers = listCustomers(db, auth.branchId, { search, creditOnly });
  return ok({ customers }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");

  const input = await parseJson(req, createCustomerSchema);
  const customer = createCustomer(db, { auth, input });
  return ok({ customer }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
