# Ready-to-Use Prompt Template for Smaller Coding Models (v6 — Final)

Copy and paste this prompt for **each slice**, replacing `SLICE-01` with the next unchecked slice in `plan/00-MASTER-INDEX.md`:

```text
You are implementing SLICE-01 of the Restaurant POS backend plan (v6 — Final).

MANDATORY IMPLEMENTATION RULES:
1. Read `plan/00-MASTER-INDEX.md`, `plan/01-CODING-STANDARDS.md`, and `plan/slices/SLICE-01-foundation-cleanup-db.md`, plus ONLY the files listed under "Reads First".
2. One slice at a time. Stay strictly inside the slice's file list and guardrails. Never invent requirements—if docs conflict with existing UI code, stop and report the conflict.
3. Follow `plan/04-DATABASE-SCHEMA.md`, `plan/05-RBAC-AND-SECURITY.md`, and `plan/06-API-CONTRACTS.md` verbatim.
4. CRITICAL: `better-sqlite3` is 100% synchronous. NEVER use `async`/`await` inside `db.transaction((tx) => { ... })` or `withIdempotency(...)`. Always use `.run()`, `.get()`, `.all()`.
5. Never use `crypto.subtle` or `crypto.randomUUID()` in browser/client code (plain HTTP LAN tablets break). Use server `node:crypto` for hashing and `src/lib/id.ts` for client UUIDv4s.
6. Keep existing UI hooks (`useMenu`, `useTables`, `useStaff`, `useBills`, `useDashboard`, `usePos`) stable by updating their internals instead of rewriting all consumers. Do not rewrite working UI components just to shorten line counts.
7. Never edit already-applied SQL migrations in `drizzle/`. Create a new migration for each slice's new tables.
8. Server is authoritative: never trust client prices, totals, discounts, taxes, roles, stations, or branch IDs.
9. Security on every endpoint: Zod validation, auth, RBAC + policy checks, branch scope, LAN CSRF guard, and zero silent failure swallowing (payment, print, sync, backup).
10. Write and actually run all Vitest business-invariant tests required by the slice.
11. Run `npm run typecheck`, `npm run lint`, and `npm test` (plus `npm run build` on Slices 01, 05, 08, 11, 12) and fix all errors before finishing.
12. Check off the completed slice in `plan/00-MASTER-INDEX.md` and end with this exact Completion Report:
    - Changed / Created / Deleted files
    - Database migrations generated / applied
    - Endpoints added / updated
    - Commands & tests executed (with exact pass/fail counts)
    - Unresolved issues or follow-ups
```
