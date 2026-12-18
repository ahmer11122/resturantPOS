import type { NextRequest } from "next/server";
import { kdsStationSchema } from "@/lib/validators/kitchen";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { listKitchenTickets } from "@/server/services/kitchen";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const rawStation = req.nextUrl.searchParams.get("station");
  const parsedStation = rawStation ? kdsStationSchema.safeParse(rawStation) : null;
  const station = parsedStation?.success ? parsedStation.data : undefined;

  const board = listKitchenTickets(db, auth, { station });
  return ok(board, { headers: { "Cache-Control": "no-store" } });
});
