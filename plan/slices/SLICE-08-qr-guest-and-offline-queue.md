# SLICE-08 — QR Guest Menu (Stable Printed Tokens) & Limited Dexie Order Outbox

- **Depends On**: `SLICE-04`, `SLICE-06`
- **Reads First**: `plan/03-ARCHITECTURE-AND-OFFLINE.md` (Section 2), `plan/04-DATABASE-SCHEMA.md` (SLICE-08), `plan/06-API-CONTRACTS.md` (Contract #8), `src/app/api/qr/route.ts`, `src/app/m/page.tsx`, `src/components/qr/qr-store.tsx`, `src/components/qr/guest-app.tsx`

## Goal
Create `qr_orders` and `qr_requests`; replace `globalThis.__qrStore` with SQLite persistence, **stable revocable per-table QR tokens** (`dining_tables.qr_token` so printed stickers don't break at midnight!), `table ?? t` support, `qrMode: "auto" | "check"`, and table-scoped Guest SSE (`/api/qr/events`). Build the narrow **Dexie offline cache + order outbox** (`POST /api/orders` & `/send-round` only) against the already-working order APIs.

## Exact Files to Create / Modify / Delete
- **Modify**: `package.json` (add `dexie`), `src/server/db/schema/orders.ts` (add `qr_orders`, `qr_requests` + `npm run db:generate`).
- **Create**: `src/lib/validators/qr.ts`, `src/server/services/qr.ts`, `src/app/api/qr/`: `public/route.ts`, `events/route.ts`, `orders/route.ts`, `orders/[id]/decide/route.ts`, `requests/route.ts`, `requests/[id]/done/route.ts`.
- **Create**: `src/lib/offline/db.ts`, `src/lib/offline/queue.ts`, `src/components/shared/offline-banner.tsx`.
- **Modify**: `src/components/providers/app-providers.tsx` (mount `OfflineSyncBridge`), `src/components/app-shell.tsx` (mount `<OfflineBanner />`), `src/components/qr/qr-store.tsx` (swap internals to TanStack Query), `src/components/qr/guest-app.tsx`, `qr-menu-screen.tsx` (add "Rotate Table QR Token" button to revoke lost/abused stickers).
- **Delete**: `src/app/api/qr/route.ts`.
- **Create**: `tests/slice-08-qr-offline.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-08-qr-offline.test.ts` verifies invalid/revoked table token `403`, sold-out `409`, `qrMode: "auto"` auto-firing KOTs, and Dexie outbox replay (dedupes on `200`, marks `failed` + pauses child lines on `409`, never queues payments).
- `npm run typecheck && npm run lint && npm test && npm run build` all pass.
