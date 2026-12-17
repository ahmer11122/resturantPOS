# SLICE-12 — Deployment, Auto-Start Service, LAN Security, Hardware Benchmark & Restore Drill

- **Depends On**: `SLICE-11` (Final v1 operational slice)
- **Reads First**: `plan/03-ARCHITECTURE-AND-OFFLINE.md`, `scripts/restore-db.ts`, `src/server/db/backup.ts`, `src/app/api/system/health/route.ts`

## Goal
Make the POS genuinely production-ready on the restaurant's local Windows/Linux PC so an owner never needs a developer after a power cut: auto-start service setup, fixed DHCP LAN IP guide, firewall + guest Wi-Fi isolation checklist, automated daily `.backup()` + scheduled offsite copy script, `synchronous = FULL` write benchmark script, and a documented + tested disaster recovery restore drill.

## Exact Files to Create / Modify / Delete
- **Create**: `docs/DEPLOYMENT-WINDOWS.md` (step-by-step: Node LTS install, `npm run build`, Windows auto-start via NSSM or Task Scheduler, DHCP static LAN IP reservation, Windows Firewall rules allowing LAN subnet only on port 3000, separate Guest Wi-Fi VLAN/AP rules, USB/LAN printer checklist).
- **Create**: `docs/BACKUP-AND-RESTORE.md` (daily automated `.backup()` to external `BACKUP_DIR`, scheduled offsite sync via Rclone/R2/S3/Drive, exact 5-step crash recovery procedure using `npm run db:restore`).
- **Create**: `scripts/backup-scheduled.ts` (runs `createVerifiedBackup()`, verifies `PRAGMA integrity_check === "ok"`, logs status for `/api/system/health`).
- **Create**: `scripts/bench-sqlite-full.ts` (benchmarks 100 simulated order + payment transactions under `synchronous = FULL` on the actual target SSD and prints p50/p95 latency).
- **Create**: `tests/slice-12-recovery.test.ts` (end-to-end test: seed orders/payments → create verified backup → corrupt/delete primary temp DB → restore via `scripts/restore-db.ts` → verify integrity & exact order totals).

## Final Production Sign-Off Audit
1. `npm run typecheck && npm run lint && npm test && npm run build` — 100% green.
2. Run `npx tsx scripts/bench-sqlite-full.ts` on target restaurant PC and confirm p95 write latency is acceptable (< 50ms).
3. Complete 1 live backup + restore drill and 1 LAN test print on actual hardware.
