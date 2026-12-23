import type { NextRequest } from "next/server";
import { createReservationSchema } from "@/lib/validators/tables";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { createReservation, listReservations } from "@/server/services/reservations";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDateBound(raw: string | null, bound: "from" | "to"): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed);
    if (!Number.isSafeInteger(ms) || ms < 0) {
      throw new ApiError(400, "INVALID_DATE_RANGE", `Invalid "${bound}" timestamp`);
    }
    return ms;
  }
  if (DATE_ONLY_RE.test(trimmed)) {
    const iso =
      bound === "from"
        ? `${trimmed}T00:00:00.000+05:00`
        : `${trimmed}T23:59:59.999+05:00`;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) {
      throw new ApiError(400, "INVALID_DATE_RANGE", `Invalid "${bound}" date`);
    }
    return ms;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new ApiError(400, "INVALID_DATE_RANGE", `Invalid "${bound}" parameter`);
  }
  return ms;
}

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");
  const from = parseDateBound(req.nextUrl.searchParams.get("from"), "from");
  const to = parseDateBound(req.nextUrl.searchParams.get("to"), "to");
  if (from !== undefined && to !== undefined && from > to) {
    throw new ApiError(400, "INVALID_DATE_RANGE", '"from" must not be after "to"');
  }
  const bookings = listReservations(db, auth.branchId, { from, to });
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
