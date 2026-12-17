# SLICE-11 — Preserve 41 Report IDs, Core Live SQL Reports & Slim `<DashboardProvider>`

- **Depends On**: `SLICE-05` through `SLICE-10`
- **Reads First**: `plan/02-CODE-AUDIT-AND-REFACTOR.md`, `src/lib/report-core.ts`, `src/lib/report-defs.ts`, `src/components/dashboard/dashboard-context.tsx`, `src/components/reports/reports-screen.tsx`, `src/components/overview/overview-screen.tsx`

## Goal
**Preserve all 41 report IDs** in `src/lib/report-defs.ts`; connect the **12 core reports** (`sales-summary`, `payment-methods`, `shift-report`, `x-report`, `z-report`, `tax-summary`, `discounts-comps`, `void-orders`, `refunds`, `stock-levels`, `consumption`, `expenses`) to live indexed SQL queries; clearly mark the remaining demo reports as `"Not yet connected to live data"` (never display fake numbers as live data); slim `dashboard-context.tsx` (removing the fake 25s `incomingBills` `setInterval` while keeping `<DashboardProvider>` mounted); wire Overview to `/api/reports/overview`; keep `src/lib/persist.ts`.

## Exact Files to Create / Modify / Delete
- **Create**: `src/server/services/reports-sales.ts`, `src/server/services/reports-ops.ts`, `src/app/api/reports/`: `overview/route.ts`, `[reportId]/route.ts`, `export/route.ts`, `src/hooks/use-reports-query.ts`.
- **Modify**: `src/components/dashboard/dashboard-context.tsx` (strip fake 25s `incomingBills` timer & demo math; keep `{ branch, setBranchId, now }` backed by real DB), `src/lib/report-defs.ts` (tag live vs `live: false` reports—preserve all 41 IDs!), `src/lib/report-core.ts`, `src/components/reports/reports-screen.tsx` (remove fake client `ROLE_KEY` switcher; show clean banner on not-yet-connected reports), `src/components/overview/overview-screen.tsx`.
- **KEEP**: `src/lib/persist.ts` (34L).
- **Create**: `tests/slice-11-reports.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-11-reports.test.ts` verifies exact rupee totals on `sales-summary`, `payment-methods`, `tax-summary`, and `z-report`; RBAC enforcement (`403` for unauthorized role); and `501 NOT_CONNECTED` (not fake data) for unconnected report IDs.
- `npm run typecheck && npm run lint && npm test && npm run build` all pass.
