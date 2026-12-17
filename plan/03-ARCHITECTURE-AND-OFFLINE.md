# 03 — Architecture, Offline Guarantees, Printing & Backup Recovery

## 1. Locked v1 Topology: Single-Branch Local Server

```text
POS Terminals / Waiter Tablets / KDS / Guest QR Phones
                         │
                     Local LAN
                         │
             Next.js Server (Node LTS)
                         │
            Business Logic & Services
                         │
                  better-sqlite3
                         │
           SQLite (WAL, synchronous=FULL)
                         │
      External Local Backup Dir + Scheduled Offsite Copy
```

- **1 physical restaurant branch = 1 local server = 1 SQLite DB (`data/pos.db`)**.
- Only the local Node process opens `data/pos.db` (cached on `globalThis.__posDb`). Never put `data/pos.db` on a NAS or shared drive, and never run multiple Node processes against the in-memory SSE bus.

## 2. Honest 4-State Offline Guarantees

| Scenario | Exact v1 Behavior |
| :--- | :--- |
| **Internet disconnected, LAN + server up** | **Full normal POS operation** (orders, payments, KDS, printing, Guest QR on local Wi-Fi). Offsite backup catches up when internet returns. |
| **Waiter tablet loses Wi-Fi temporarily** (already-loaded app) | Dexie serves cached menu/tables and queues **only** limited order create/add-line mutations with stable client UUIDv4s + `Idempotency-Key`. UI shows explicit `Pending Sync` / `OFFLINE` badge. |
| **Local server is down / rebooting** | Only queued waiter order-creation actions wait in Dexie. **Payments, refunds, voids, shifts, and drawer moves require a live server** (never queued offline). |
| **Entire LAN is down or browser closed before outage** | Terminals cannot communicate; cold-launching the app offline is not supported in v1. |

- **Build Order Rule**: Implement the Dexie outbox in `SLICE-08` **after** the core order APIs (`SLICE-04`/`05`) are tested and working.
- **SSE Reconnect Rule**: Whenever `EventSource` reconnects after a drop, invalidate active TanStack Query keys (`orders`, `kitchen`, `tables`, `qr`) so clients always refetch authoritative server state.

## 3. SQLite PRAGMAs, Durability & Testing

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;          -- Strongest power-cut durability for paid bills
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -32000;
```

- **Benchmark `synchronous = FULL`**: Default to `FULL` for financial safety, and benchmark actual order + payment latency on the target Windows SSD in `SLICE-12`. Only relax to `NORMAL` if a UPS is installed and benchmarks prove a bottleneck.
- **WAL Testing Rule**: `:memory:` SQLite cannot enable WAL mode. Use `:memory:` for fast migration/schema/FK tests, and a **temporary on-disk SQLite file** (`os.tmpdir()`) to test WAL mode, `.backup()`, and restore integrity.

## 4. Backup & Tested Disaster Recovery (Windows-First)

> **Litestream Windows Note**: Litestream does **not** officially support Windows. For Windows v1, use SQLite's built-in `.backup()` + scheduled offsite copy (e.g., Rclone / Cloudflare R2 / S3 / Google Drive sync). Use Litestream only if deploying on Linux.

1. **External Backup Directory (`BACKUP_DIR`)**: Always outside `data/` (e.g., `D:\pos-backups` or `../pos-backups`).
2. **Pre-Migration Backup**: Automatically snapshot `data/pos.db` before running pending migrations.
3. **Automatic Daily + Manual Backup (`POST /api/system/backup`)**: Online `.backup()` → run `PRAGMA integrity_check` on the snapshot → retain last 14 snapshots → warn visibly in Settings/Health if last backup failed or is >24h old.
4. **Tested Restore (`scripts/restore-db.ts` + Vitest)**: Reopens snapshot, verifies `PRAGMA integrity_check === "ok"` and core tables, and documents step-by-step restore after a Windows crash.

## 5. Printing Strategy (`58mm` & `80mm`)

- Support both **58mm and 80mm** receipt layouts (`@point-of-sale/receipt-printer-encoder`).
- **Preferred v1 hardware**: Standardise on **LAN Ethernet ESC/POS printers (`TCP :9100`)** across Counter, Kitchen, BBQ, Tandoor, and Bar.
- **USB Counter Printer**: If your actual counter printer is USB, do not silently hide it—either expose direct local-server USB/spooler print or a tiny local print bridge on the host PC; hide only unimplemented Bluetooth options if not wired.
- **No Silent Print Loss**: Every print attempt returns `{ ok, error? }`. On failure, the order stays saved in SQLite and the UI displays an explicit **Print Failed** alert with a 1-tap **Retry / Reprint** button.
