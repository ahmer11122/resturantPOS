# SLICE-06 — LAN SSE, KDS Station Auth, Waiter Chimes & 58mm/80mm ESC/POS Printing

- **Depends On**: `SLICE-05`
- **Reads First**: `plan/03-ARCHITECTURE-AND-OFFLINE.md` (Section 5), `plan/04-DATABASE-SCHEMA.md` (`printers`), `plan/05-RBAC-AND-SECURITY.md`, `src/components/dashboard/kitchen-store.tsx`, `src/components/waiter/waiter-screen.tsx`

## Goal
Add LAN SSE (`/api/events`) with reconnect state refetch; power KDS & Waiter screens with server-enforced `kds_station` access (distinct from `workplace_station`), red Void KOT alerts, All-Day strip, 30s Undo Bump, and Waiter ready chimes; add `printers` table and `58mm`/`80mm` ESC/POS printing with explicit print-failure warnings & manual retry/reprint.

## Exact Files to Create / Modify / Delete
- **Modify**: `package.json` (add `@point-of-sale/receipt-printer-encoder`), `src/server/db/schema/core.ts` (add `printers` table + `npm run db:generate`).
- **Create**: `src/server/events/bus.ts` (`globalThis.__posEventBus`), `src/app/api/events/route.ts`, `src/hooks/use-realtime.ts` (reconnect refetch!), `src/server/print/escpos.ts` (`58mm` & `80mm` receipt/KOT/Void KOT/drawer kick + TCP `:9100` returning `{ ok, error? }`), `src/server/services/kitchen.ts`, `src/lib/validators/kitchen.ts`.
- **Create**: `src/app/api/kitchen/tickets/`: `route.ts`, `[id]/route.ts`, `[id]/print/route.ts`; `src/app/api/printers/`: `route.ts`, `[id]/route.ts`, `[id]/test/route.ts`; `src/app/api/bills/[id]/print/route.ts`.
- **Modify**: `src/components/providers/app-providers.tsx` (mount `RealtimeBridge`), `src/components/dashboard/kitchen-store.tsx` (swap internals to TanStack Query), `src/components/kitchen/*`, `src/components/waiter/waiter-screen.tsx`, `src/components/settings/settings-pages.tsx` (wire printers + Test Print + explicit print-failure retry toast).
- **Create**: `tests/slice-06-kitchen-print.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-06-kitchen-print.test.ts` verifies `kds_station` enforcement (`kitchen` cook on `"Tandoor"` gets `403` on `"BBQ"` ticket), `allDayCounts` excluding `void_kot`, `undo: true`, `58mm` & `80mm` ESC/POS encoding, and `{ ok: false, error }` returned cleanly on unreachable printer without failing order save.
- `npm run typecheck && npm run lint && npm test` all pass.
