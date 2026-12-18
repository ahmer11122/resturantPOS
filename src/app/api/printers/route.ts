import type { NextRequest } from "next/server";
import { createPrinterSchema } from "@/lib/validators/kitchen";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createPrinter, listPrinters } from "@/server/services/kitchen";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const printers = listPrinters(db, auth.branchId);
  return ok({ printers }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const input = await parseJson(req, createPrinterSchema);
  const printer = createPrinter(db, auth, input);

  publishPosEvent(auth.branchId, "printer.updated", {
    printerId: printer.id,
    action: "created",
  });

  return ok({ printer }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
