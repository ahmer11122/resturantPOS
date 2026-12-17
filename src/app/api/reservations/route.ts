import type { NextRequest } from "next/server";
import { createReservationSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { createReservation, listReservations } from "@/server/services/reservations";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");
  const bookings = listReservations(db, auth.branchId);
  return ok({ reservations: bookings }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");
  const input = await parseJson(req, createReservationSchema);
  const created = createReservation(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    input,
  });
  return ok(created, { status: 201 });
});
