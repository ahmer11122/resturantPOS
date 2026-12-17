# SLICE-03 — TanStack Query, Uploads, Settings, Menu, Bulk Price Adjust & Scaled-Integer Recipes

- **Depends On**: `SLICE-02`
- **Reads First**: `plan/04-DATABASE-SCHEMA.md` (SLICE-03), `plan/06-API-CONTRACTS.md`, `src/lib/settings.ts`, `src/lib/use-settings.ts`, `src/lib/add-ons.ts`, `src/lib/deals.ts`, `src/components/menu/menu-store.tsx`, `src/components/menu/price-dialog.tsx`

## Goal
Set up `api-client.ts`, TanStack Query v5, and client-resized WebP `/api/uploads`; persist per-branch `settings` (incl. `deduct_on`, `rolePerms`, `prefs_json`) and `branches`; add `food_types`, `menu_sections` (`add_ons_json`), `menu_items`, and `dish_recipes` (`qty_base_per_unit` + `stock_sku`); preserve `/menu` bulk percentage price adjustment (`POST /api/menu/items/bulk-price`); keep `useSettings()` and `useMenu()` hook interfaces stable by swapping their internals to TanStack Query.

## Exact Files to Create / Modify / Delete
- **Modify**: `package.json` (add `@tanstack/react-query`).
- **Create**: `src/lib/api-client.ts`, `src/lib/image-resize.ts`, `src/components/providers/app-providers.tsx` (`QueryClientProvider`), `src/app/api/uploads/route.ts`, `src/app/api/uploads/[file]/route.ts`.
- **Create**: `src/server/db/schema/menu.ts` (4 tables + `npm run db:generate`), `src/lib/validators/settings.ts`, `src/lib/validators/menu.ts`, `src/server/services/settings.ts`, `src/server/services/menu.ts`.
- **Create**: `src/app/api/settings/route.ts`, `src/app/api/branches/[id]/route.ts`, `src/app/api/system/backup/route.ts`, `src/app/api/menu/`: `route.ts`, `sections/route.ts`, `sections/reorder/route.ts`, `sections/[id]/route.ts`, `items/route.ts`, `items/[id]/route.ts`, `items/[id]/sold-out/route.ts`, `items/bulk-price/route.ts`, `food-types/route.ts`.
- **Modify**: `src/app/(app)/layout.tsx` (wrap with `<AppProviders>`), `src/lib/use-settings.ts`, `src/components/menu/menu-store.tsx` (swap internals to TanStack Query—keeping `useMenu()` & `adjustPrices` intact!), `src/components/items/photo-editor.tsx`, `src/server/db/seed.ts` (seed `CATEGORY_ADD_ONS` + menu).
- **Create**: `tests/slice-03-settings-menu.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-03-settings-menu.test.ts` verifies upload path-traversal rejection, `PATCH /api/settings` audit log + `deduct_on`/`rolePerms` persistence, bulk percentage price adjustment (`POST /api/menu/items/bulk-price`), and `menu` permission enforcement (`403` for waiter).
- `npm run typecheck && npm run lint && npm test` all pass.
