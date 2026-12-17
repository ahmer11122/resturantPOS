# SLICE-04 — Tables, Atomic Reservations & Core Orders (`sent_qty`, `pay_when`, Delivery, Cancel, Void KOT)

- **Depends On**: `SLICE-03`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-04), `plan/06-API-CONTRACTS.md` (Contracts #1 & #2), `src/components/tables/tables-store.tsx`, `src/components/reservations/reservations-store.tsx`, `src/components/pos/pos-store.tsx`, `src/components/terminal/cancel-order-dialog.tsx`, `src/components/terminal/manual-item-dialog.tsx`

## Goal
Create `floor_areas`, `dining_tables` (with stable revocable `qr_token`), `reservations`, `customers`, `orders`, `order_lines` (`sent_qty`, `voided_qty`, `variant_id`), and `kitchen_tickets`. Implement table transfer/merge, atomic reservation overlap check, server-priced orders with deal station fan-out, incremental `send-round` (only sends `qty - sent_qty`), open-order discount, whole-order cancellation (`CancelOrderDialog`), and open-line Void KOT. Keep `useTables()`, `useReservations()`, and `PosProvider` (draft cart) interfaces stable.

## Exact Files to Create / Modify / Delete
- **Create**: `src/server/db/schema/tables.ts`, `src/server/db/schema/orders.ts` (SLICE-04 tables + `npm run db:generate`), `src/lib/validators/tables.ts`, `src/lib/validators/orders.ts`, `src/server/services/tables.ts`, `src/server/services/reservations.ts`, `src/server/services/orders.ts`.
- **Create**: `src/app/api/tables/`: `route.ts`, `layout/route.ts`, `[id]/status/route.ts`, `[id]/transfer/route.ts`, `[id]/merge/route.ts`; `src/app/api/reservations/`: `route.ts`, `[id]/route.ts`; `src/app/api/orders/`: `open/route.ts`, `route.ts`, `[id]/send-round/route.ts`, `[id]/discount/route.ts`, `[id]/lines/[lineId]/route.ts`, `[id]/cancel/route.ts`, `[id]/park/route.ts`.
- **Modify**: `src/components/tables/tables-store.tsx`, `src/components/reservations/reservations-store.tsx` (swap internals to TanStack Query), `src/components/pos/pos-store.tsx` & `use-order-actions.ts` (sync authoritative orders via API while keeping local draft cart), `src/components/terminal/cancel-order-dialog.tsx`, `manual-item-dialog.tsx`.
- **Create**: `tests/slice-04-tables-orders.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-04-tables-orders.test.ts` verifies reservation overlap `409`, server pricing + section add-ons + deal station fan-out, `sent_qty` incremental `send-round` (never duplicates already-sent qty), duplicate `Idempotency-Key` `200`, open-line void + whole-order cancel (`void_kot` + `audit_logs` + scoped approval).
- `npm run typecheck && npm run lint && npm test` all pass.
