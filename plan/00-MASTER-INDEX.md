# Restaurant POS — Master Backend, Database & Refactor Plan (v6 — Final)

> **Target Repo**: `Restaurant-POS-main` (Next.js 16.4.6 · React 19.3.1 · TypeScript · Tailwind v4 · Radix/shadcn)  
> **v1 Topology (LOCKED)**: **1 physical restaurant branch = 1 local Node.js server = 1 SQLite DB (`data/pos.db`)**. All tills, waiter tablets, KDS screens, Guest QR phones, and printers communicate with this server over the restaurant's LAN. Never place `data/pos.db` on a NAS or shared drive.  
> **Stack**: SQLite 3 (WAL, `synchronous = FULL`) + `better-sqlite3` + Drizzle ORM `0.45.4` + TanStack Query v5 + LAN SSE + Limited Dexie Order Outbox + ESC/POS (`58mm`/`80mm`) + Verified `.backup()` & Scheduled Offsite Copy  
> **First End-to-End Milestone (by SLICE-06)**: Login → Create Order → Send to Kitchen → Take Payment → Print Receipt → Close Shift → Z-Report.

## 1. Small-Model Operating Protocol (READ BEFORE EVERY SLICE)

1. **One Slice Only**: Implement **only** the active slice. Stay strictly inside its file list and guardrails.
2. **Read Before Writing**: Open every file listed under `Reads First` before editing.
3. **Zero Invented Rules**: Follow `04-DATABASE-SCHEMA.md`, `05-RBAC-AND-SECURITY.md`, and `06-API-CONTRACTS.md` verbatim. If a doc conflicts with existing UI behavior, stop and report the conflict.
4. **Synchronous SQLite Transactions**: `better-sqlite3` is 100% synchronous—**NEVER** pass `async (tx)` or use `await` inside `db.transaction((tx) => { ... })` or `withIdempotency(...)`. Use `.run()`, `.get()`, `.all()`.
5. **Keep Existing UI Hook Interfaces**: Keep `useMenu()`, `useTables()`, `useStaff()`, `useBills()`, `useDashboard()`, and `usePos()` stable by swapping their internals to TanStack Query instead of rewriting 50+ UI consumer files. Keep `PosProvider` for transient draft cart state.
6. **Incremental Migrations**: Create each slice's DB tables in that slice (not all tables upfront). Never edit already-applied SQL migrations.
7. **Verify & Report Honestly**: Run `npm run typecheck`, `npm run lint`, and `npm test` after every slice, plus `npm run build` in `SLICE-01` and every 2–3 slices. End with the mandatory Slice Completion Report.

## 2. Reference Documents

| Doc | Purpose | When to Read |
| :--- | :--- | :--- |
| `01-CODING-STANDARDS.md` | Sync Drizzle rules, plain-HTTP LAN UUIDv4, hook-preservation rule, CSRF guard, migration safety | Before **every** slice |
| `02-CODE-AUDIT-AND-REFACTOR.md` | Verified dead files, 23 `ui/` + `utils.ts` `"cn"` fix, `/menu` bulk-price preservation, 41 report IDs | Slices 01, 03, 10, 11 |
| `03-ARCHITECTURE-AND-OFFLINE.md` | Single-branch LAN topology, 4-state offline guarantees, WAL disk test, Windows backup/restore, printers | Slices 01, 06, 08, 12 |
| `04-DATABASE-SCHEMA.md` | Target schema created incrementally across slices (`sent_qty`, `shift_id` on payments/refunds, vouchers/promos, scaled-integer stock) | Slices 01–11 |
| `05-RBAC-AND-SECURITY.md` | Exact 7 roles × 9 permissions (`src/lib/staff-data.ts`) + server policies, async `scrypt`, server-side approval tokens, LAN CSRF | Slices 02–12 |
| `06-API-CONTRACTS.md` | Full endpoint map + **8 exact core financial & operational contracts** | Slices 02–11 |
| `07-SCREEN-ENHANCEMENTS.md` | Practical v1 features aligned 100% with existing UI (zero invented screens) | Slices 03–12 |
| `PROMPT-FOR-LOWER-MODEL.md` | Copy-paste prompt with 15 mandatory rules + Slice Completion Report template | Before **every** slice |

## 3. Execution Order & Dependency Graph (12 Focused Slices)

```text
SLICE-01  (Cleanup + cn Fix + Node/TS Check + SQLite WAL Disk Test + Core Tables + Backup/Restore + First Build)
   │
   └──► SLICE-02  (Auth + Async scrypt + 7 Roles × 9 Perms + Server Approval Tokens + Basic Staff Directory)
           │
           └──► SLICE-03  (TanStack Query + API Client + Uploads + Settings + Menu + Bulk Price Adjust + Deals/Recipes)
                   │
                   └──► SLICE-04  (Tables + Reservations + Core Orders: sent_qty, pay_when, Delivery, Cancel, Void KOT)
                           │
                           └──► SLICE-05  (Payments + UI Tax Freeze + Vouchers/Promos + Khata + Bills + Shifts/Z-Report)
                                   │      ▲ FIRST COMPLETE END-TO-END RESTAURANT MILESTONE
                                   └──► SLICE-06  (LAN SSE + KDS Station Routing + Waiter Chimes + 58mm/80mm Printing)
                                           │
                                           ├──► SLICE-07  (Scaled-Integer Stock + Atomic changes>0 Deduct + POs + Reconciliation)
                                           ├──► SLICE-08  (QR Guest Menu w/ Stable Table Tokens + Limited Dexie Order Queue)
                                           ├──► SLICE-09  (Unified Expenses & Approvals + Vendor Dues + Drawer Link)
                                           └──► SLICE-10  (Staff Attendance + Persisted RolesGroups + Payroll)
                                                   │
                                                   └──► SLICE-11  (Preserve 41 Report IDs + Core SQL Reports + Slim Dashboard)
                                                           │
                                                           └──► SLICE-12  (Deployment Service + Firewall + Backup/Restore Drill)
```

## 4. Slice Tracker

- [x] **SLICE-01**: `slices/SLICE-01-foundation-cleanup-db.md`
- [x] **SLICE-02**: `slices/SLICE-02-auth-rbac-basic-staff.md`
- [x] **SLICE-03**: `slices/SLICE-03-settings-menu-recipes.md`
- [x] **SLICE-04**: `slices/SLICE-04-tables-reservations-orders.md`
- [x] **SLICE-05**: `slices/SLICE-05-payments-bills-shifts.md`
- [x] **SLICE-06**: `slices/SLICE-06-kitchen-sse-printing.md`
- [x] **SLICE-07**: `slices/SLICE-07-stock-inventory-suppliers.md`
- [x] **SLICE-08**: `slices/SLICE-08-qr-guest-and-offline-queue.md`
- [x] **SLICE-09**: `slices/SLICE-09-expenses-vendors-dues.md`
- [x] **SLICE-10**: `slices/SLICE-10-staff-attendance-payroll.md`
- [x] **SLICE-11**: `slices/SLICE-11-reports-overview.md`
- [ ] **SLICE-12**: `slices/SLICE-12-deployment-recovery-audit.md`
