# 01 — Coding Standards, Runtime Rules & Integrity Guidelines

## 1. Non-Negotiable SQLite + Drizzle `0.45.x` Rule (READ FIRST)

`better-sqlite3` is **100% synchronous**. Passing `async (tx)` to `db.transaction(...)` throws `Transaction function cannot return a promise` at runtime.

```ts
// CORRECT (synchronous — .run(), .get(), .all(), zero await)
const result = db.transaction((tx) => {
  const billNo = nextSequence(tx, `bill:${branchId}`);
  tx.insert(orders).values({ id, branchId, billNo, ... }).run();
  return { id, billNo };
});

// FORBIDDEN — CRASHES AT RUNTIME!
await db.transaction(async (tx) => { await tx.insert(orders).values(...); });
```

Run all async work (`await req.json()`, Zod parsing, async `scrypt()`, SSE broadcast, non-blocking printing) **outside** `db.transaction(...)`.

## 2. Atomic Synchronous Idempotency (`src/server/http.ts`)

Use `withIdempotency(db, { key, branchId, route, actorId, requestHash }, (tx) => ...)` on all high-impact financial/order/inventory writes (`orders`, `lines`, `pay`, `refund`, `voucher`, `offline replay`).
- Wraps **only the synchronous DB transaction callback** (never an `async` route handler).
- `requestHash = sha256(canonicalJson(validatedBody))` computed on the server before entering the transaction.
- Same `(key, branchId, route)` + matching `requestHash` → return **`200 OK`** with cached response body.
- Same `(key, branchId, route)` + mismatched `requestHash` → return **`409 IDEMPOTENCY_PAYLOAD_MISMATCH`**.

## 3. Plain-HTTP LAN Browser Compatibility Rule

Tablets open the POS over plain LAN HTTP (`http://192.168.1.100:3000`), which is **not** a browser Secure Context:
- **NEVER** call `crypto.subtle` or `crypto.randomUUID()` in browser/client code (they throw on plain HTTP LAN IPs!).
- All security hashing (approval tokens, PINs, payload hashes) happens **on the server** (`node:crypto`).
- Client-side UUIDs (for offline order IDs & idempotency keys) MUST use a plain-JS UUIDv4 generator (`src/lib/id.ts` using `crypto.getRandomValues`, which works on HTTP, with a safe fallback).

## 4. Hook Preservation & Clean Refactoring Rule

- **Keep existing UI hooks stable**: Preserve the public interfaces of `useMenu()`, `useTables()`, `useStaff()`, `useBills()`, `useDashboard()`, and `usePos()` and swap their internals to TanStack Query / API calls. Do NOT rewrite 50+ UI files just to rename hooks.
- **No arbitrary line-count splitting**: Split modules by real responsibility and reuse—never shatter a clear 180-line file into tiny wrapper files.
- **Incremental Migrations**: Never edit an already-applied migration in `drizzle/`. Auto-backup `data/pos.db` to `BACKUP_DIR` before applying pending migrations.

## 5. Standard API Response Envelope & LAN CSRF Guard

```ts
// Success (200 / 201)
{ "ok": true, "data": { ... }, "meta": { "cursor": "...", "total": 42 } }

// Error (400 / 401 / 403 / 404 / 409 / 429 / 500)
{ "ok": false, "error": { "code": "SHIFT_REQUIRED", "message": "Open a shift first", "details": {} } }
```

- **Next.js 16 Config**: Keep existing `next.config.ts` (`cacheComponents` + `partialPrefetching`) in `SLICE-01` and verify with `npm run build`. Do **NOT** export `dynamic = "force-dynamic"` while `cacheComponents: true` is enabled (they are incompatible). Only change `next.config.ts` if a real build/runtime failure is measured.
- **CSRF Guard (`withHandler`)** on cookie-authenticated non-GET routes (`POST`, `PATCH`, `PUT`, `DELETE`):
  - Validate `Origin` matches the request `Host` (configured LAN host/port or `localhost`); reject missing/mismatched `Origin` (`403 CSRF_REJECTED`).
  - Reject `Sec-Fetch-Site: cross-site` (`403 CSRF_REJECTED`).
  - Never emit `Access-Control-Allow-Origin: *` on authenticated routes.

## 6. Money, Tax, Stock Units & Business Date

- **Money (PKR)**: Integer rupees (`INTEGER`); round deterministically (`Math.round`).
- **Tax Rates**: Store as **integer basis points** (`16% = 1600`, `5% = 500`) or validated decimals, always calculated server-side and frozen on payment.
- **Stock Quantities**: Scaled integers (`INTEGER`: `1 kg = 1000 g`, `1 L = 1000 ml`, `1 pcs = 1`) via `src/lib/stock-units.ts`.
- **Timestamps & Business Date**: Store UTC epoch ms (`INTEGER`); compute `business_date` via `getBusinessDate(epochMs, settings.dayClosesAt, "Asia/Karachi")`—never UTC `toISOString().slice(0, 10)`.
