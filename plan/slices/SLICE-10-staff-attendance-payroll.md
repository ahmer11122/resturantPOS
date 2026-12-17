# SLICE-10 — Staff Management, Server Attendance, Persisted `RolesGroups` & Payroll

- **Depends On**: `SLICE-02`, `SLICE-03`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-10), `plan/05-RBAC-AND-SECURITY.md`, `src/components/staff/staff-store.tsx`, `src/components/settings/roles-editor.tsx`

## Goal
Add `attendance_punches` table; implement full Staff CRUD, async `scrypt` PIN resets, server-timestamped attendance (`getBusinessDate()`), persisted 7-role × 9-perm `RolesGroups` updates (`settings.security_config_json.rolePerms`), and payroll export. Swap `staff-store.tsx` (`useStaff()`) internals cleanly to TanStack Query so all 22 existing call sites keep working without breakage.

## Exact Files to Create / Modify / Delete
- **Modify**: `src/server/db/schema/auth.ts` (add `attendance_punches` + `npm run db:generate`).
- **Create**: `src/lib/validators/staff.ts`, `src/server/services/staff.ts`, `src/app/api/staff/`: `route.ts`, `[id]/route.ts`, `[id]/reset-pin/route.ts`, `[id]/punch/route.ts`, `payroll/route.ts`.
- **Modify**: `src/components/staff/staff-store.tsx` (swap internals to TanStack Query + `PATCH /api/settings` for `setRolePerm`), `src/components/settings/roles-editor.tsx`.
- **Create**: `tests/slice-10-staff-attendance.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-10-staff-attendance.test.ts` verifies session revocation on deactivate/PIN reset, `staff` permission privacy check (`hourly_rate`/`phone` hidden without `staff` perm), `setRolePerm` persistence in DB, and 4 AM business-date attendance punch math.
- `npm run typecheck && npm run lint && npm test` all pass.
