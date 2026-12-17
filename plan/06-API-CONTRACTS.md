# 06 — Complete API Contracts (Endpoints + 8 Core Workflow Specs)

## Part A: Endpoint Map

- **System & Auth (S01–02)**: `GET /api/system/health`, `POST /api/system/backup`, `GET /api/auth/staff-list`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/lock`, `GET /api/auth/me`, `POST /api/auth/approve`, `GET /api/staff/directory` (active staff/waiters for pickers)
- **Uploads, Settings & Menu (S03)**: `POST/GET /api/uploads(/[file])`, `GET/PATCH /api/settings`, `PATCH /api/branches/[id]`, `GET /api/menu`, `POST/PATCH/DELETE /api/menu/sections(/[id]|/reorder)`, `POST/PATCH/DELETE /api/menu/items(/[id]|/sold-out)`, `POST /api/menu/items/bulk-price` (preserves `/menu` percentage adjust!), `POST /api/menu/food-types`
- **Tables, Reservations & Orders (S04)**: `GET/PUT /api/tables(/layout)`, `PATCH /api/tables/[id]/status`, `POST /api/tables/[id]/transfer`, `POST /api/tables/[id]/merge`, `GET/POST/PATCH /api/reservations(/[id])`, `GET /api/orders/open`, `POST /api/orders`, `POST /api/orders/[id]/send-round`, `PATCH /api/orders/[id]/discount`, `PATCH /api/orders/[id]/lines/[lineId]` (void/reduce), `POST /api/orders/[id]/cancel` (whole-order cancel), `PATCH /api/orders/[id]/park`
- **Payments, Bills, Customers & Shifts (S05)**: `POST /api/orders/[id]/pay`, `POST /api/promos/validate`, `POST /api/vouchers/validate`, `GET/POST /api/customers`, `POST /api/customers/[id]/pay-credit`, `GET /api/bills`, `GET /api/bills/[id]`, `POST /api/bills/[id]/void`, `POST /api/bills/[id]/refund`, `POST /api/bills/[id]/reprint`, `GET /api/shifts/current`, `POST /api/shifts/open`, `POST /api/shifts/[id]/cash-move`, `POST /api/shifts/[id]/close`, `GET /api/shifts/[id]/report` (X/Z report)
- **Kitchen, SSE & Printers (S06)**: `GET /api/events`, `GET/PATCH /api/kitchen/tickets(/[id])`, `GET/POST/PATCH/DELETE /api/printers(/[id])`, `POST /api/printers/[id]/test`, `POST /api/bills/[id]/print`, `POST /api/kitchen/tickets/[id]/print`
- **Stock, QR, Expenses, Staff & Reports (S07–11)**: `GET/POST/PATCH /api/stock(/[id]|/adjust|/reconcile)`, `GET/POST /api/suppliers`, `GET/POST /api/purchase-orders(/[id]/receive)`, `GET /api/qr/public`, `GET /api/qr/events`, `POST /api/qr/orders(/[id]/decide)`, `POST/PATCH /api/qr/requests(/[id]/done)`, `GET/POST /api/expenses(/[id]/decide|/[id]/pay|/upcoming)`, `GET/POST/PATCH /api/staff(/[id]|/reset-pin|/punch|/payroll)`, `GET /api/reports/overview`, `GET /api/reports/[reportId]`, `GET /api/reports/export`

---

## Part B: 8 Exact Core Workflow Contracts

### Contract 1 — Create Order & Send Kitchen Round (`POST /api/orders` & `POST /api/orders/[id]/send-round`)
- **Perm**: `orders` · **Idempotency**: Required (`Idempotency-Key` + server `requestHash`).
- **Create Request**: `{ id?: uuidv4, serviceType, payWhen?: "before"|"after", tableId?, customerId?, guests, deliveryPhone?, deliveryAddress?, park?: boolean, sendNow?: boolean, lines: Array<{ menuItemId, variantId?, modifierIds?, addOnIds?, qty, note? } | { customName, customPrice, station, qty, note? }> }`
- **Transaction (Sync)**:
  1. Server-price every catalog line from DB (`menu_items`, `variants_json`, `modifiers_json`, `menu_sections.add_ons_json`); reject sold-out (`409 ITEM_SOLD_OUT`); gate custom lines on `prefs.openPrice` (`403`).
  2. Allocate `bill_no` via `nextSequence`, compute `business_date` via `getBusinessDate()`, snapshot `delivery_phone`/`delivery_address`.
  3. On `sendNow` (or `POST /api/orders/[id]/send-round`): for each line with `delta = qty - sent_qty > 0`, advance `sent_qty = qty`, expand `deal_parts_json` by station, insert `kitchen_tickets` for `delta` only (never re-send already-sent items!), and if `settings.deduct_on === "sent"`, run Contract #7 for `delta`.
- **After Tx**: Emit SSE; non-blocking ESC/POS KOT print returning `{ order, tickets, printWarnings[] }`.

### Contract 2 — Cancel Order / Void Open Line (`POST /api/orders/[id]/cancel` & `PATCH /api/orders/[id]/lines/[lineId]`)
- Unsent qty reduction (`qty > sent_qty`) requires only `orders` permission and emits no Void KOT.
- Reducing already-sent qty (`voidQty <= sent_qty`) or cancelling an order with `sent_qty > 0` requires `voids` permission OR scoped `X-Approval-Token` (`action: "void" | "cancel_order"`), inserts a `kind: "void_kot"` ticket, writes `audit_logs`, and **does NOT auto-restore inventory** (cooked/wasted food is logged separately as waste or explicit `return_to_stock`).

### Contract 3 — Pay & Close Order (`POST /api/orders/[id]/pay`)
- **Perm**: `orders` (discount > `settings.discountMax` requires `discounts` + scoped `X-Approval-Token`). **Idempotency**: Required.
- **Request**: `{ method: "Cash"|"Card"|"JazzCash"|"Easypaisa"|"Bank"|"Account"|"Foodpanda", tendered?: int, referenceNo?, voucherCode?, promoCode?, discountPct?, tipAmount?: int(>=0) }`
- **Transaction (Sync)**:
  1. Require an **active open shift** for ALL settlements (`409 SHIFT_REQUIRED`).
  2. Validate optional `promoCode` from `promo_codes` (applied as discount, never as payment).
  3. Compute exact UI tax rules (`Card` / `JazzCash` / `Easypaisa` → `tax_card_bps`; `Cash` / `Bank` / `Account` / `Foodpanda` → `tax_cash_bps`) and **freeze** `tax_bps`, `tax_amount`, and `total` on `orders`.
  4. If `voucherCode` provided: validate active `gift_vouchers`, compute `voucherUsed = min(remaining_value, total)`, decrement `gift_vouchers.remaining_value`, insert `order_payments(method: "GiftVoucher", voucher_code, amount: voucherUsed, shift_id)`.
  5. Compute `due = total - voucherUsed + tipAmount`. If `due > 0`: if `method === "Account"`, verify `credit_balance + due <= credit_limit` (`409 CREDIT_LIMIT_EXCEEDED`) and increment `credit_balance`; insert `order_payments(method, amount: due, tendered, shift_id)`.
  6. Mark `orders.status = "closed"`, `shift_id = shift.id`, `closed_at = now`; free table + merged tables; if `settings.deduct_on === "paid"`, run Contract #7.
- **After Tx**: Emit SSE; non-blocking receipt print + drawer kick; return `{ order, payments, printWarnings[] }`.

### Contract 4 — Partial / Full Refund (`POST /api/bills/[id]/refund`)
- **Perm**: `refunds` OR scoped `X-Approval-Token` (`action: "refund"`, `entity_id: billId`, `max_amount >= amount`). **Idempotency**: Required.
- **Transaction (Sync)**: Require active open `shift_id` (`409 SHIFT_REQUIRED`); verify `existingRefunds + amount <= order.total` (`400 REFUND_EXCEEDS_TOTAL`); insert `order_refunds(shift_id, original_payment_id, amount, method, reason)`; consume approval token; write `audit_logs`.

### Contract 5 — Open / Close Shift & Z-Report (`POST /api/shifts/open` & `/[id]/close`)
- **Perm**: `dayClose`.
- **Open**: Inserts `status = "open"`; `uq_shifts_open_branch` enforces `409 SHIFT_ALREADY_OPEN`.
- **Close**: `{ countedCash: int(>=0), notes?, carryOpenOrders?: boolean }` → blocks with `409 OPEN_ORDERS_EXIST` if open dine-in orders exist and `!carryOpenOrders`. Aggregates **all** `order_payments` and `order_refunds` by `shift_id` (Cash, Card, JazzCash, Easypaisa, Bank, Account, Foodpanda, GiftVoucher) + `cash_drawer_moves` → computes `expected_cash` and `variance`, writes `DayClose` audit log.

### Contract 6 — Server-Side Scoped Manager Approval (`POST /api/auth/approve`)
- **Perm**: Auth + per-member/IP rate-limited. **Zero browser hashing!**
- **Request**: `{ pin, action, entityId?, maxAmount?, params?: Record<string, unknown> }`
- **Behavior**: Verify PIN via async `scrypt()` against an active `manager` in the branch → insert hashed 32-byte token + `approved_params_json` + `requested_by_id: session.memberId` + `expires_at: now + 60_000` → return `{ approvalToken, approvedBy, expiresAt }`.

### Contract 7 — Atomic Stock Deduction (`deductStockForEvent(tx, ...)`)
- Called on `sendNow`/`send-round` when `deduct_on === "sent"`, or on `pay` when `deduct_on === "paid"`.
- Event-unique `ref_id = "order_line:" + line.id + ":r" + roundNo + ":p" + partIdx`.
- **CRITICAL DOUBLE-DEDUCT GUARD**:
  ```ts
  const ins = tx.insert(stockMovements).values({ ... }).onConflictDoNothing().run();
  if (ins.changes > 0) {
    tx.update(stockItems).set({ onHandBase: sql`${stockItems.onHandBase} - ${qtyBase}` }).where(eq(stockItems.id, stockItem.id)).run();
  }
  ```
  Never update `on_hand_base` unless `ins.changes > 0`!

### Contract 8 — Offline Order Replay (Dexie → `POST /api/orders` & `/send-round`)
- Queued in `SLICE-08` using client-generated plain-JS UUIDv4 `id` + `Idempotency-Key`.
- Replay FIFO: `200`/`201` removes item; `5xx`/network retries with backoff; `4xx` marks `failed`, pauses dependent child mutations for that `orderId`, and shows Retry/Discard in `<OfflineBanner />`.
