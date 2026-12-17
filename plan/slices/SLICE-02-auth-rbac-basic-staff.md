# SLICE-02 — Auth, Async `scrypt`, Exact 7 Roles × 9 Perms, Server Approval Tokens & Basic Staff Directory

- **Depends On**: `SLICE-01`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-02), `plan/05-RBAC-AND-SECURITY.md`, `plan/06-API-CONTRACTS.md` (Contract #6), `src/lib/staff-data.ts`, `src/lib/session.ts`, `src/components/login/login-gate.tsx`, `src/components/login/login-screen.tsx`, `src/components/manager-approval.tsx`

## Goal
Create `staff_members`, `sessions`, `approval_tokens`, and `audit_logs` via a new Drizzle migration; implement async `scrypt` PIN auth, per-member + IP rate limiting, exact 7 roles × 9 permissions (`src/lib/staff-data.ts`), **server-side scoped approval tokens** (zero browser `crypto.subtle`), fix `LoginGate` against `/api/auth/me`, keep `askManager()` backward-compatible, and expose `GET /api/staff/directory` so orders/tables use real DB staff IDs early.

## Exact Files to Create / Modify / Delete
- **Create**: `src/server/db/schema/auth.ts` (4 tables; export from `schema/index.ts`; run `npm run db:generate`), `src/lib/permissions.ts` (exact 7 roles × 9 perms + `effectivePerms()`), `src/lib/validators/auth.ts`.
- **Create**: `src/server/auth/password.ts` (**async** `crypto.scrypt` + `timingSafeEqual`), `session.ts` (`secure: process.env.USE_HTTPS === "true"`), `rate-limit.ts` (5/5m per `memberId` + 25/5m per IP), `guard.ts` (`requireAuth`, `requirePerm`, `consumeApprovalToken`, `assertBranchScope`), `src/server/services/audit.ts`.
- **Create**: `src/app/api/auth/`: `staff-list/route.ts`, `login/route.ts`, `logout/route.ts`, `lock/route.ts`, `me/route.ts`, `approve/route.ts`; `src/app/api/staff/directory/route.ts`.
- **Create**: `src/components/shared/can.tsx`, `src/components/shared/pin-pad.tsx`.
- **Modify**: `src/server/db/seed.ts` (seed default branch staff with async `scrypt` PINs + `rolePerms`), `src/lib/session.ts`, `src/components/login/login-gate.tsx` (read from `/api/auth/me`, not `useStaff()`), `src/components/login/login-screen.tsx`, `src/components/manager-approval.tsx` (add `askManagerToken()` without browser hashing; keep `askManager()`/`approveIf()` compat).
- **Create**: `tests/slice-02-auth-rbac.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-02-auth-rbac.test.ts` verifies async `scrypt` pass/fail, per-member lockout without blocking another user on the same IP, server-side scoped approval token (succeeds once for exact action/entity/amount/params, rejects replay or mismatch `403`), CSRF `Origin`/`Sec-Fetch-Site` rejection, and zero `pinHash` leakage.
- `npm run typecheck && npm run lint && npm test` all pass.
