# SLICE-05 — Payments (UI Tax Freeze, Vouchers & Promos), Khata, Immutable Bills & Shifts/Z-Report

- **Depends On**: `SLICE-04`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-05), `plan/06-API-CONTRACTS.md` (Contracts #3, #4, #5), `src/lib/pricing.ts`, `src/components/terminal/payment-modal.tsx`, `src/components/bills/bills-store.tsx`

## Goal
Complete the **first end-to-end restaurant financial loop**: create `shifts` (`uq_shifts_open_branch`), `cash_drawer_moves`, `promo_codes`, `gift_vouchers`, `order_payments` (`shift_id`), `order_refunds` (`shift_id`, `original_payment_id`), and `customer_credit_payments`. Enforce active shift on **all** settlements & refunds; implement exact UI tax rules (`Card`/`JazzCash`/`Easypaisa` → card tax; `Cash`/`Bank`/`Account`/`Foodpanda` → cash tax, frozen at payment); support primary payment + optional gift voucher allocation; wire Customers/Khata, Bills ledger, and Shift X/Z-reports.

## Exact Files to Create / Modify / Delete
- **Modify**: `src/server/db/schema/orders.ts` (add 7 SLICE-05 tables + partial unique index `uq_shifts_open_branch` + `npm run db:generate`), `src/lib/pricing.ts` (add `"foodpanda"`, server-side tax freeze matching `payment-modal.tsx`'s `kindOf()`).
- **Create**: `src/server/services/shifts.ts`, `src/server/services/customers.ts`, `src/server/services/bills.ts`; modify `src/server/services/orders.ts` (`payAndCloseOrder`).
- **Create**: `src/app/api/orders/[id]/pay/route.ts`, `src/app/api/promos/validate/route.ts`, `src/app/api/vouchers/validate/route.ts`, `src/app/api/customers/`: `route.ts`, `[id]/pay-credit/route.ts`; `src/app/api/bills/`: `route.ts`, `[id]/route.ts`, `[id]/void/route.ts`, `[id]/refund/route.ts`, `[id]/reprint/route.ts`; `src/app/api/shifts/`: `current/route.ts`, `open/route.ts`, `[id]/cash-move/route.ts`, `[id]/close/route.ts`, `[id]/report/route.ts`.
- **Modify**: `src/components/terminal/payment-modal.tsx`, `src/components/bills/bills-store.tsx` (swap internals to TanStack Query), `src/components/terminal/terminal-screen.tsx` (shift gate).
- **Create**: `tests/slice-05-payments-shifts.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-05-payments-shifts.test.ts` verifies:
  1. Settlement fails without open shift (`409 SHIFT_REQUIRED`); double shift open fails (`409 SHIFT_ALREADY_OPEN`).
  2. Exact tax calculation (`Card`/`Wallet` = 5%, `Cash`/`Bank`/`Account` = 16%); Gift Voucher + residual payment recorded as two separate `order_payments` rows with `shift_id`; Promo code applied as discount.
  3. Duplicate payment `Idempotency-Key` returns `200` without double-charging.
  4. On-account credit limit enforced; partial refund records `shift_id` & `original_payment_id` and rejects over-refund (`400`).
  5. Shift close Z-report accounts for **all** payment methods + refunds + drawer moves accurately.
- `npm run typecheck && npm run lint && npm test && npm run build` all pass.
