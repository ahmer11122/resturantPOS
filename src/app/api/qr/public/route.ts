import type { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { getPublicQrMenu } from "@/server/services/qr";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const sp = req.nextUrl.searchParams;
  const requestedTable = sp.get("table") ?? sp.get("t");
  const hasTokenParam = sp.has("token");
  const token = sp.get("token");
  const branchId = sp.get("branch");

  const data = getPublicQrMenu(db, {
    token,
    hasTokenParam,
    requestedTable,
    branchId,
  });

  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
