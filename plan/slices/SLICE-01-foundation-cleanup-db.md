# SLICE-01 — Foundation: Cleanup, `"cn"` Fix, SQLite WAL (Disk Test), Core Tables, Backup/Restore & First Build

- **Depends On**: None (Start here — test `npm install better-sqlite3` on target OS/Node LTS)
- **Reads First**: `plan/01-CODING-STANDARDS.md`, `plan/02-CODE-AUDIT-AND-REFACTOR.md`, `plan/03-ARCHITECTURE-AND-OFFLINE.md`, `plan/04-DATABASE-SCHEMA.md` (SLICE-01 Core Tables), `package.json`, `next.config.ts`, `src/lib/utils.ts`

## Goal
Purge confirmed dead UI files, fix `"cn"` imports, settle TypeScript/Node versions, configure `serverExternalPackages: ["better-sqlite3"]` (keeping existing `next.config.ts` flags unless `npm run build` proves an issue), set up `globalThis.__posDb` SQLite (`WAL` + `synchronous = FULL`), create the **initial 4 core tables** (`branches`, `settings`, `sequences`, `idempotency_keys`), verified `.backup()` + restore script, `getBusinessDate()`, plain-JS UUIDv4, `withHandler()` CSRF + sync `withIdempotency()`, and pass the **first `npm run build`**.

## Exact Files to Create / Modify / Delete
- **Delete**: 16 dead files in `src/components/pos/` (5) and `src/components/dashboard/` (11) listed in `02-CODE-AUDIT-AND-REFACTOR.md`, plus `src/components/staff/roles-matrix.tsx` (verified 0 callers) and `src/components/ui/animated-number.tsx` (if unused after checking `rg "AnimatedNumber" src`).
- **Modify**: `src/lib/utils.ts` (`clsx` + `tailwind-merge`); all **23** `src/components/ui/*.tsx` files importing `{ cn } from "cn"` → `@/lib/utils`.
- **Modify**: `package.json` — remove `cn`, `three`, `@react-three/fiber`, `@types/three` (and `gsap`/`@gsap/react` if `animated-number.tsx` is removed/replaced); settle on one supported `typescript` version compatible with Next.js 16 + Drizzle `0.45.4`; add `better-sqlite3`, `drizzle-orm@0.45.4`, `zod`, devDeps `@types/better-sqlite3`, `drizzle-kit@^0.31.1`, `tsx`, `vitest`; add scripts `test`, `db:generate`, `db:migrate`, `db:seed`, `db:restore`.
- **Modify**: `next.config.ts` (add `serverExternalPackages: ["better-sqlite3"]`), `.gitignore` (ignore `data/*.db*`, `data/uploads/`, `../pos-backups/`).
- **Create**: `drizzle.config.ts`, `vitest.config.ts`, `src/lib/id.ts` (plain-JS UUIDv4 safe on HTTP LAN), `src/lib/business-date.ts`, `src/lib/stock-units.ts`.
- **Create**: `src/server/db/schema/core.ts`, `index.ts` (4 core tables only), `src/server/db/index.ts` (`globalThis.__posDb`, 6 PRAGMAs incl. `synchronous = FULL`, pre-migration backup, `migrate()`, `createTestDb()`, `createTempDiskDb()`), `backup.ts`, `migrate.ts`, `sequences.ts`, `seed.ts`, `scripts/restore-db.ts`, `src/server/network/lan-ip.ts`, `src/server/http.ts` (`withHandler()` with LAN CSRF guard + sync `withIdempotency()`), `src/app/api/system/health/route.ts`.
- **Create**: `tests/slice-01-foundation.test.ts`.

## Acceptance Criteria & Tests
- `tests/slice-01-foundation.test.ts` verifies:
  1. `:memory:` DB applies migrations with `foreign_keys = ON`.
  2. **On-disk temp SQLite DB** activates `journal_mode = wal` and `synchronous = FULL`.
  3. `createVerifiedBackup()` writes outside DB dir, passes `PRAGMA integrity_check === "ok"`, and reopens cleanly.
  4. `getBusinessDate` handles `02:30 Asia/Karachi` vs `04:01`; `withIdempotency` returns `200` on identical replay and `409 IDEMPOTENCY_PAYLOAD_MISMATCH` on different payload.
- `npm run db:migrate && npm run db:seed && npm run typecheck && npm run lint && npm test && npm run build` all pass.
