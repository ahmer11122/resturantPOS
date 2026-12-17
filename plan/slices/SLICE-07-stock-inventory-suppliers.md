# SLICE-07 — Scaled-Integer Stock Ledger, Atomic `changes > 0` Deduction (`deductOn`), POs & Reconciliation

- **Depends On**: `SLICE-05`, `SLICE-06`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-07), `plan/06-API-CONTRACTS.md` (Contract #7), `src/lib/stock-units.ts`, `src/lib/stock-data.ts`, `src/components/stock/stock-screen.tsx`

## Goal
Create `suppliers`, `stock_items`, `stock_movements` (with `uq_stock_move_ref`), and `purchase_orders`. Wire atomic recipe auto-deduction honoring `settings.deduct_on` (`"sent"` or `"paid"`) where `on_hand_base` is decremented **ONLY when `INSERT INTO stock_movements` returns `changes > 0`** (preventing double-deduction!). Do NOT auto-restore stock on sent-item cancellation; provide explicit waste, return-to-stock, PO receiving, and balance reconciliation checks.

## Exact Files to Create / Modify / Delete
- **Create**: `src/server/db/schema/inventory.ts` (4 tables + `uq_stock_move_ref` + `npm run db:generate`), `src/lib/validators/stock.ts`, `src/server/services/stock.ts`, `src/hooks/use-stock-query.ts`.
- **Create**: `src/app/api/stock/`: `route.ts`, `[id]/route.ts`, `[id]/adjust/route.ts`, `reconcile/route.ts`; `src/app/api/suppliers/route.ts`; `src/app/api/purchase-orders/`: `route.ts`, `[id]/receive/route.ts`.
- **Modify**: `src/server/services/orders.ts` (hook `deductStockForEvent(tx, ...)` into `createOrder`/`sendRound` when `deduct_on === "sent"`, and into `payAndCloseOrder` when `deduct_on === "paid"`), `src/components/stock/stock-screen.tsx`, `add-stock-dialog.tsx`, `edit-stock-dialog.tsx`.
- **Create**: `tests/slice-07-stock-ledger.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-07-stock-ledger.test.ts` verifies:
  1. Repeated deduction call for same order line/round inserts 0 rows (`changes === 0`) and **does NOT double-decrement `on_hand_base`**.
  2. Subsequent kitchen round (`round_no = 2`) has a distinct `ref_id` and deducts only the added delta.
  3. Cancelling an already-sent item does **not** auto-restore inventory; explicit `return_to_stock` / `waste` movements work cleanly.
  4. `reconcile` verifies `on_hand_base === SUM(stock_movements.qty_delta_base)` for every item.
- `npm run typecheck && npm run lint && npm test` all pass.
