# SLICE-09 — Unified Expenses & Approvals, Vendor Dues & 1-to-1 Drawer Payout Link

- **Depends On**: `SLICE-05`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-09), `src/lib/expenses-data.ts`, `src/components/expenses/expenses-store.tsx`

## Goal
Create `expenses` (`status: approved | pending | rejected`) and `expense_payments` (`cash_drawer_move_id` FK → `cash_drawer_moves.id`). Auto-link approved `"drawer"` payouts to the active shift's `cash_drawer_moves` 1-to-1; keep `useExpenses()` stable by swapping `expenses-store.tsx` internals to TanStack Query.

## Exact Files to Create / Modify / Delete
- **Create**: `src/server/db/schema/finance.ts` (2 tables + `npm run db:generate`), `src/lib/validators/expenses.ts`, `src/server/services/expenses.ts`.
- **Create**: `src/app/api/expenses/`: `route.ts`, `[id]/decide/route.ts`, `[id]/pay/route.ts`, `upcoming/route.ts`.
- **Modify**: `src/components/expenses/expenses-store.tsx` (swap internals to TanStack Query).
- **Create**: `tests/slice-09-expenses.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-09-expenses.test.ts` verifies drawer payout requires open shift (`409 SHIFT_REQUIRED`), writes `expense_payments.cash_drawer_move_id`, reduces shift `expected_cash`, and rejects partial overpayment (`400`).
- `npm run typecheck && npm run lint && npm test` all pass.
