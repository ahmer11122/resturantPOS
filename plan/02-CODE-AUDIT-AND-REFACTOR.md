# 02 — Verified Codebase Audit & Cleanup Map

Verified audit of `Restaurant-POS-main`: **265 TypeScript/TSX files**, **50,373 lines**, **23 `src/components/ui/*.tsx` + `src/lib/utils.ts` importing `"cn"`**, **16 unreachable dead UI files**, **41 report definitions in `src/lib/report-catalog/`**, and live bulk price adjustment on `/menu`.

## 1. Confirmed Dead Files to Purge in `SLICE-01`

Verify import graph before deleting, then delete together:
- **`src/components/pos/` (5 files):** `pos-screen.tsx`, `menu-panel.tsx`, `order-panel.tsx`, `payment-dialog.tsx`, `item-dialog.tsx` *(Keep `pos-store.tsx` for draft cart state and `use-order-actions.ts`.)*
- **`src/components/dashboard/` (11 files):** `attention-bar.tsx`, `branch-ranking.tsx`, `hero-card.tsx`, `hero-scene.tsx`, `kitchen-queue.tsx`, `kpi-cards.tsx`, `live-floor.tsx`, `ops-cards.tsx`, `page-header.tsx`, `sales-detail-cards.tsx`, `sales-trend.tsx`
- **Additional unused files to verify & delete if 0 live callers:** `src/components/staff/roles-matrix.tsx` (verified 0 callers), `src/components/ui/animated-number.tsx`, `src/components/expenses/pending-approvals.tsx`.

## 2. Dependency Cleanup & Pinned Additions

| Package | Verified Usage | Action | Slice |
| :--- | :--- | :--- | :---: |
| `"cn": "0.5.2"` | `src/lib/utils.ts` + **23 files in `src/components/ui/*.tsx`** | Implement `cn()` in `src/lib/utils.ts` with `clsx` + `tailwind-merge`, update those 23 `ui/*.tsx` imports to `@/lib/utils`, then `npm uninstall cn` | SLICE-01 |
| `"three"`, `"@react-three/fiber"`, `"@types/three"` | Only dead `hero-scene.tsx` | **REMOVE** after deleting `hero-scene.tsx` | SLICE-01 |
| `"gsap"`, `"@gsap/react"` | Only dead `page-header.tsx` + `animated-number.tsx` | Replace/delete `animated-number.tsx`, then **REMOVE** `gsap` & `@gsap/react` (keep `motion`!) | SLICE-01 |
| `typescript` (`6/7` npm aliases) | Experimental aliases in `package.json` | Settle on one supported TypeScript version compatible with Next.js 16 + Drizzle `0.45.4` in `SLICE-01` and verify `npm run typecheck && npm run build` | SLICE-01 |

### Exact Packages to Install
- **SLICE-01:** `better-sqlite3`, `drizzle-orm@0.45.4`, `zod` + devDeps `@types/better-sqlite3`, `drizzle-kit@^0.31.1`, `tsx`, `vitest` *(Test native `better-sqlite3` install on exact target Windows/Linux OS & Node LTS—prefer Node 26 Active LTS if native binaries support it, otherwise Node 24/22 LTS.)*
- **SLICE-03:** `@tanstack/react-query`
- **SLICE-06:** `@point-of-sale/receipt-printer-encoder`
- **SLICE-08:** `dexie`

## 3. Existing UI Features Explicitly Preserved (Do NOT Break or Delete)

- **Bulk Menu Price Adjustment (`/menu` → `price-dialog.tsx`):** Keep `/menu` working OR move the bulk percentage price dialog cleanly onto `/items` before redirecting `/menu`.
- **7 Roles & 9 Permissions (`src/lib/staff-data.ts`):** Keep `manager`, `cashier`, `waiter`, `host`, `kitchen-lead`, `kitchen`, `rider` and `orders`, `discounts`, `voids`, `refunds`, `drawer`, `menu`, `reports`, `staff`, `dayClose` matching `roles-editor.tsx`.
- **All 41 Report IDs (`src/lib/report-defs.ts`):** Keep all 41 definitions in the UI; connect the core 12 to live SQL in `SLICE-11` and clearly mark the remaining ones as `"Not yet connected to live data"`.
- **Stable Hooks & `src/lib/persist.ts`:** Keep `useMenu()`, `useTables()`, `useStaff()`, `useBills()`, `useDashboard()`, `usePos()`, and `src/lib/persist.ts` (34L, used for UI report pins/last/schedules).
