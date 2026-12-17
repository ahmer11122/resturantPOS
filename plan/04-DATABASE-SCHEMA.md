# 04 — Database Schema (Created Incrementally by Slice)

> **ORM**: Drizzle ORM `0.45.4` (`drizzle-orm/sqlite-core`)  
> **IDs**: Standard UUIDv4 `text("id").primaryKey()`.  
> **Money**: `INTEGER` whole PKR rupees.  
> **Tax Rates**: Integer basis points (`1600` = 16%, `500` = 5%).  
> **Stock Quantities**: `INTEGER` scaled base units (`1 kg = 1000 g`, `1 L = 1000 ml`, `1 pcs = 1`).  
> **Timestamps**: `INTEGER` UTC epoch milliseconds (`Date.now()`).

Create tables **incrementally in the slice that introduces them** (do NOT create all tables in Slice 01).

---

## SLICE-01 Core Tables (`src/server/db/schema/core.ts`)

1. **`branches`**: `id` PK, `code` UNIQUE, `name`, `address`, `phone`, `opens_at`, `closes_at`, `is_open` (1), `created_at`, `updated_at`.
2. **`settings`** *(1 row per branch: `branch_id` UNIQUE FK → `branches.id`)*:
   - `id` PK, `branch_id` UNIQUE, `restaurant_name`, `legal_name`, `phone`, `email`, `ntn`, `pra_no`, `logo_url`
   - `day_closes_at` (`"04:00"`), `deduct_on` (`"sent" | "paid"`, default `"sent"`)
   - `tax_authority` (`"PRA"`), `tax_cash_bps` INTEGER (`1600`), `tax_card_bps` INTEGER (`500`), `tax_inclusive` INTEGER (`0`)
   - `service_enabled` (`0`), `service_rate_bps` (`500`), `service_on_json` (`'["dine"]'`)
   - `delivery_fee` (`150`), `free_delivery_above` (`2500`), `packaging_enabled` (`1`), `packaging_fee` (`50`)
   - `round_mode` (`"off" | "1" | "5" | "10"`)
   - `receipt_config_json` *(includes `paper: "58" | "80"`, footer, logo, QR)*
   - `security_config_json` *(persists editable 7-role × 9-perm `rolePerms` matrix, `maxCashierDiscountPct`, approval rules, `idleLockMins`)*
   - `prefs_json` *(remaining live UI/KDS/QR settings: `qrOpen`, `qrMode: "check" | "auto"`, `openPrice`, `orderPrefix`, `billPrefix`, `methods`, `kdsTarget`, `kdsWarn`, `kotPerStation`, `ticketSound`, `language`, `paidBreaks`, `autoClockOut`, `soldOut`, notifications)*
   - `updated_at`
3. **`sequences`**: `key` PK (`"bill:gulberg"`, `"emp:global"`, `"po:gulberg"`), `value` INTEGER.
4. **`idempotency_keys`**: `key`, `branch_id`, `route`, `actor_id`, `request_hash`, `status_code`, `response_json`, `created_at` · PK `(key, branch_id, route)` · INDEX `(created_at)`.

---

## SLICE-02 Auth & Staff Core (`src/server/db/schema/auth.ts`)

5. **`staff_members`**:
   - `id` PK, `branch_id` FK → `branches.id`, `emp_id` UNIQUE (`"SR-1001"`), `name`, `phone`, `title`, `photo_url`
   - `role` (`"manager" | "cashier" | "waiter" | "host" | "kitchen-lead" | "kitchen" | "rider"`)
   - `workplace_station` TEXT *(e.g. `"Karahi"`, `"Dishwash"`, `"Floor"`, `"Counter 1"`)*
   - `kds_station` TEXT *(nullable `"Kitchen" | "BBQ" | "Tandoor" | "Bar"` — explicitly separate from `workplace_station`!)*
   - `team` (`"front" | "counter" | "kitchen" | "delivery"`), `hourly_rate` INTEGER (`0`)
   - `pin_hash` TEXT (async `scrypt`, NEVER returned to client), `pin_length` INTEGER (`4`)
   - `extra_perms_json` (`'[]'`), `revoked_perms_json` (`'[]'`), `active` (`1`), `joined_at`, `created_at`, `updated_at`, `deleted_at`
   - INDEX `(branch_id, active)`
6. **`sessions`**: `token_hash` PK, `member_id` FK, `branch_id`, `locked` (`0`), `device_label`, `expires_at`, `last_seen_at`, `created_at` · INDEX `(member_id)`.
7. **`approval_tokens`** *(All hashing & token generation done server-side!)*:
   - `token_hash` PK, `branch_id` FK, `requested_by_id` FK, `approved_by_id` FK
   - `action` (`"void" | "refund" | "discount" | "drawer" | "reprint" | "cancel_order"`)
   - `entity_id` TEXT, `max_amount` INTEGER, `approved_params_json` TEXT NOT NULL
   - `used_at` INTEGER, `expires_at` INTEGER NOT NULL, `created_at` INTEGER NOT NULL
8. **`audit_logs`** (append-only): `id` PK, `branch_id`, `actor_id` FK, `approved_by_id` FK, `kind`, `entity_type`, `entity_id`, `summary`, `reason`, `amount`, `meta_json`, `created_at` · INDEX `(branch_id, created_at)`.

---

## SLICE-03 Menu & Recipes (`src/server/db/schema/menu.ts`)

9. **`food_types`**: `id` PK, `name`, `photo_url`, `sizes_json`, `created_at`.
10. **`menu_sections`**: `id` PK, `label`, `emoji`, `photo_url`, `tint`, `food_type`, `default_station`, `add_ons_json` (`'[]'`), `cost_ratio`, `note`, `sort_order`, `is_custom`, `updated_at`, `deleted_at`.
11. **`menu_items`**: `id` PK, `section_id` FK, `name`, `emoji`, `description`, `image_url`, `base_price`, `cost_price`, `station`, `popular`, `sold_out`, `is_deal`, `variants_json`, `modifiers_json`, `deal_parts_json`, `sort_order`, `created_at`, `updated_at`, `deleted_at` · INDEX `(section_id, sold_out)`.
12. **`dish_recipes`**: `id` PK, `menu_item_id` FK, `variant_id`, `stock_sku` NOT NULL, `qty_base_per_unit` INTEGER NOT NULL · INDEX `(menu_item_id)`.

---

## SLICE-04 Tables, Reservations & Orders (`src/server/db/schema/tables.ts` & `orders.ts`)

13. **`floor_areas`**: `id` PK, `branch_id` FK, `name`, `prefix`, `decor_json`, `sort_order`, `updated_at`.
14. **`dining_tables`**: `id` PK, `branch_id` FK, `area_id` FK, `table_no`, `seats`, `cx`, `cy`, `status`, `active_order_id`, `merged_into_table_id`, `assigned_server_id` FK, `guests`, `seated_at`, `qr_token` TEXT UNIQUE *(stable revocable token for printed table stickers!)*, `updated_at` · UNIQUE `(branch_id, table_no)`.
15. **`reservations`**: `id` PK, `branch_id` FK, `table_id` FK, `customer_name`, `phone`, `guests`, `starts_at`, `ends_at`, `status`, `source`, `occasion`, `note`, `deposit_amount`, `deposit_paid`, `created_at`, `updated_at` · INDEX `(branch_id, starts_at, status)`.
16. **`customers`**: `id` PK, `home_branch_id` FK, `name`, `phone` UNIQUE, `area`, `credit_limit`, `credit_balance` *(cached balance reconciled against ledger)*, `loyalty_points`, `created_at`, `updated_at`.
17. **`orders`**:
    - `id` PK, `branch_id` FK, `shift_id` FK, `bill_no` INTEGER, `service_type` (`"dine-in" | "takeaway" | "delivery" | "foodpanda"`)
    - `pay_when` TEXT NOT NULL DEFAULT `"after"` (`"before" | "after"` — matches `pos-store.tsx`!)
    - `status` (`"open" | "parked" | "closed" | "cancelled" | "voided"`)
    - `table_id` FK, `table_no`, `customer_id` FK, `customer_name`, `guests`
    - `delivery_phone` TEXT, `delivery_address` TEXT *(order-time snapshot!)*
    - `server_id` FK, `cashier_id` FK, `promo_code` TEXT
    - `subtotal`, `discount_pct` REAL (`0`), `discount_amount`, `service_charge`, `packaging_fee`, `delivery_fee`, `tax_bps` INTEGER (`0`), `tax_amount`, `round_off`, `total`, `tip_amount`, `prepaid`
    - `void_reason`, `voided_by_id`, `business_date`, `opened_at`, `closed_at`, `updated_at`
    - INDEX `(branch_id, status)`, INDEX `(branch_id, business_date)`, UNIQUE `(branch_id, bill_no)`.
18. **`order_lines`**:
    - `id` PK, `order_id` FK, `menu_item_id` FK *(nullable for open-price)*, `variant_id`, `name`, `detail`, `add_ons_json`, `station`
    - `unit_price`, `unit_cost`, `qty` INTEGER, `sent_qty` INTEGER NOT NULL DEFAULT 0 *(distinguishes kitchen-sent vs cart qty!)*
    - `voided_qty` INTEGER NOT NULL DEFAULT 0, `round_no` INTEGER NOT NULL DEFAULT 1, `note`, `void_reason`, `created_at`
    - INDEX `(order_id)`.
19. **`kitchen_tickets`**: `id` PK, `branch_id`, `order_id` FK, `ticket_no`, `kind` (`"kot" | "void_kot"`), `station`, `source_label`, `service_type`, `round_no`, `status` (`"new" | "preparing" | "ready" | "handed" | "served"`), `items_json`, `started_at`, `ready_at`, `served_at` · INDEX `(branch_id, status, station)`.

---

## SLICE-05 Payments, Vouchers, Promos & Shifts (in `orders.ts`)

20. **`shifts`**: `id` PK, `branch_id` FK, `shift_kind`, `business_date`, `opened_by_id` FK, `closed_by_id` FK, `opened_at`, `closed_at`, `opening_float`, `expected_cash`, `counted_cash`, `variance`, `status` (`"open" | "closed"`), `notes` · **PARTIAL UNIQUE INDEX** `uq_shifts_open_branch ON shifts(branch_id) WHERE status = 'open'`.
21. **`cash_drawer_moves`**: `id` PK, `branch_id`, `shift_id` FK, `kind` (`"cash_in" | "cash_out" | "no_sale"`), `amount`, `reason`, `expense_id`, `actor_id` FK, `approved_by_id` FK, `created_at`.
22. **`promo_codes`** *(Discounts — NOT payment methods!)*: `code` PK, `branch_id`, `discount_pct` REAL, `max_discount` INTEGER, `min_order` INTEGER, `active` (`1`), `expires_at`, `created_at`.
23. **`gift_vouchers`** *(Payment value redeemed against a bill)*: `code` PK, `branch_id`, `initial_value` INTEGER, `remaining_value` INTEGER, `active` (`1`), `expires_at`, `created_at`.
24. **`order_payments`**:
    - `id` PK, `order_id` FK, `branch_id`, `shift_id` TEXT NOT NULL FK → `shifts.id` *(Every payment linked to its shift!)*
    - `method` (`"Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank" | "Account" | "Foodpanda" | "GiftVoucher"`)
    - `voucher_code` TEXT FK → `gift_vouchers.code`, `amount` INTEGER, `tendered` INTEGER, `reference_no`, `created_at`
    - INDEX `(order_id)`, INDEX `(shift_id)`, INDEX `(branch_id, created_at)`.
25. **`order_refunds`**:
    - `id` PK, `order_id` FK, `branch_id`, `shift_id` TEXT NOT NULL FK → `shifts.id`
    - `original_payment_id` TEXT FK → `order_payments.id`
    - `amount`, `method`, `reason`, `actor_id` FK, `approved_by_id` FK, `created_at` · INDEX `(shift_id)`.
26. **`customer_credit_payments`**: `id` PK, `branch_id`, `shift_id` FK, `customer_id` FK, `amount`, `method`, `note`, `actor_id` FK, `created_at` · INDEX `(customer_id, created_at)`.

---

## SLICE-06 to SLICE-10 Operational Tables

27. **`printers`** (SLICE-06, `core.ts`): `id` PK, `branch_id` FK, `name`, `link_type` (`"LAN" | "USB"`), `address`, `paper_width` (`58 | 80`), `prints` (`"receipt" | "Kitchen" | "BBQ" | "Tandoor" | "Bar"`), `kick_drawer`, `enabled`, `updated_at`.
28. **`suppliers`** (SLICE-07, `inventory.ts`): `id` PK, `branch_id`, `name`, `phone`, `delivery_every_days`, `credit_terms_days`, `created_at`.
29. **`stock_items`** (SLICE-07): `id` PK, `branch_id`, `sku`, `name`, `category`, `unit` (`"kg"|"L"|"pcs"`), `base_scale` (`1000|1`), `location`, `supplier_id` FK, `unit_cost`, `on_hand_base` INTEGER, `par_level_base`, `min_level_base`, `max_level_base`, `reorder_qty_base`, `shelf_days`, `perishable`, `track`, `expires_at`, `last_counted_at`, `updated_at` · UNIQUE `(branch_id, sku)`.
30. **`stock_movements`** (SLICE-07, immutable): `id` PK, `branch_id`, `stock_item_id` FK, `kind` (`"purchase" | "sale_deduct" | "waste" | "return_to_stock" | "count_adjust"`), `qty_delta_base` INTEGER, `unit_cost`, `ref_type`, `ref_id` *(event-unique, e.g. `order_line:<lineId>:r<roundNo>:p<partIdx>`)*, `reason`, `actor_id`, `created_at` · INDEX `(stock_item_id, created_at)` · **PARTIAL UNIQUE INDEX** `uq_stock_move_ref ON stock_movements(stock_item_id, kind, ref_type, ref_id) WHERE ref_id IS NOT NULL`.
31. **`purchase_orders`** (SLICE-07): `id` PK, `branch_id`, `po_no`, `supplier_id` FK, `status` (`"draft"|"ordered"|"received"`), `lines_json`, `total_amount`, `paid_at`, `created_at`, `received_at`.
32. **`qr_orders`** (SLICE-08, `orders.ts`): `id` PK, `branch_id`, `order_no`, `table_no`, `guests`, `waiter_name`, `guest_name`, `note`, `lines_json`, `total`, `status` (`"waiting"|"accepted"|"declined"`), `decline_reason`, `linked_order_id`, `decided_by_id`, `created_at`, `decided_at` · INDEX `(branch_id, table_no, created_at)`.
33. **`qr_requests`** (SLICE-08): `id` PK, `branch_id`, `table_no`, `kind` (`"waiter"|"bill"`), `waiter_name`, `done`, `created_at`.
34. **`expenses` & `expense_payments`** (SLICE-09, `finance.ts`): `expenses` (`status: "approved"|"pending"|"rejected"`, `decided_by_id`, `decided_at`); `expense_payments` (`expense_id` FK, `amount`, `pay_method`, `cash_drawer_move_id` FK → `cash_drawer_moves.id`, `actor_id`, `created_at`).
35. **`attendance_punches`** (SLICE-10, `auth.ts`): `id` PK, `branch_id`, `member_id` FK, `business_date`, `scheduled_start`, `scheduled_end`, `clock_in`, `clock_out`, `break_started_at`, `break_mins`, `status`, `created_at`, `updated_at` · INDEX `(branch_id, business_date)`, INDEX `(member_id, business_date)`.
