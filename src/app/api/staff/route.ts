import type { NextRequest } from "next/server";
import { ALL_ROLES, type RoleId } from "@/lib/permissions";
import type { TeamId } from "@/lib/staff-data";
import { createStaffSchema } from "@/lib/validators/staff";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createStaffMember, listBranchStaff } from "@/server/services/staff";

const VALID_TEAMS = new Set<string>(["front", "counter", "kitchen", "delivery"]);
const VALID_ROLES = new Set<string>(ALL_ROLES);

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const sp = req.nextUrl.searchParams;

  const inactiveParam = sp.get("includeInactive");
  const includeInactive =
    inactiveParam === "true" || inactiveParam === "1"
      ? true
      : inactiveParam === "false" || inactiveParam === "0"
        ? false
        : undefined;

  const roleParam = sp.get("role");
  const role = roleParam && VALID_ROLES.has(roleParam) ? (roleParam as RoleId) : undefined;

  const teamParam = sp.get("team");
  const team = teamParam && VALID_TEAMS.has(teamParam) ? (teamParam as TeamId) : undefined;

  const q = sp.get("q") ?? undefined;

  const data = listBranchStaff(db, {
    auth,
    includeInactive,
    role,
    team,
    q,
  });

  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const input = await parseJson(req, createStaffSchema);
  const created = await createStaffMember(db, { auth, input });

  publishPosEvent(auth.branchId, "staff.updated", {
    memberId: created.member.id,
    action: "created",
  });

  return ok(created, {
    status: 201,
    headers: { "Cache-Control": "no-store" },
  });
});
