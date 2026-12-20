# Backup & Disaster Recovery Runbook

## 1. How Backups Work

> **Why not Litestream on Windows?** Litestream does not officially support Windows. For v1 on Windows, this POS uses **SQLite's online `.backup()` API** (`scripts/backup-scheduled.ts`) plus **Rclone** for scheduled offsite sync to Cloudflare R2, S3, or Google Drive.

- **External directory (`BACKUP_DIR`)**: Snapshots are always written strictly **outside** `data/` (e.g. `D:\pos-backups` or `../pos-backups`). Writing inside `data/` is rejected by code.
- **Online & safe during service**: `.backup()` runs safely while the live Next.js server is serving orders in WAL mode.
- **Verified automatically**: Every snapshot is reopened read-only and checked with `PRAGMA integrity_check === "ok"` before it is kept. Corrupt snapshots are deleted immediately.
- **Retention**: Keeps the newest **14** snapshots by default (override with `BACKUP_KEEP`).
- **Pre-migration safety**: Whenever pending database migrations run on an existing DB, a verified `*-pre-migration.db` snapshot is taken automatically first.
- **Health monitoring**: Both scheduled (`scripts/backup-scheduled.ts`) and manual (`POST /api/system/backup`) runs write `backup-status.json` in `BACKUP_DIR`. `GET /api/system/health` exposes `backup.lastRun` and sets `backup.warning` if:
  - the last backup run failed,
  - the last offsite sync failed,
  - no backup exists yet, or
  - the newest snapshot is older than **24 hours**.

---

## 2. Automated Daily Local Backup

### Run Once Manually (Smoke Test)

```powershell
cd C:\RestaurantPOS
$env:DB_PATH = "C:\RestaurantPOS\data\pos.db"
$env:BACKUP_DIR = "D:\pos-backups"
npm run db:backup
```

Expected output:

```text
Scheduled backup OK: pos-backup-2026-12-21T04-30-00-000Z-a1b2-scheduled.db (... bytes, integrity=ok, duration=...ms, pruned=0)
```

### Windows Task Scheduler (Daily at 04:30 — Right After 04:00 Day Close)

Run PowerShell **as Administrator** (optionally add `set BACKUP_OFFSITE_REMOTE=r2:restaurant-pos-backups/gulberg` once Rclone is configured):

```powershell
$action = New-ScheduledTaskAction `
  -Execute "cmd.exe" `
  -Argument '/c set DB_PATH=C:\RestaurantPOS\data\pos.db && set BACKUP_DIR=D:\pos-backups && "C:\Program Files\nodejs\npm.cmd" run db:backup >> C:\RestaurantPOS\logs\backup.log 2>&1' `
  -WorkingDirectory "C:\RestaurantPOS"
$triggerDaily = New-ScheduledTaskTrigger -Daily -At "04:30"
$triggerMidday = New-ScheduledTaskTrigger -Daily -At "16:00"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
Register-ScheduledTask -TaskName "RestaurantPOS-Backup" -Action $action -Trigger @($triggerDaily, $triggerMidday) -Settings $settings -Principal $principal -Force
```

`-StartWhenAvailable` ensures a missed backup runs immediately once the PC powers back on after an outage.

### Linux Cron Alternative

```cron
30 4 * * * cd /opt/restaurant-pos && DB_PATH=/opt/restaurant-pos/data/pos.db BACKUP_DIR=/var/backups/restaurant-pos BACKUP_OFFSITE_REMOTE=r2:restaurant-pos-backups/gulberg /usr/bin/npm run db:backup >> /var/log/restaurant-pos-backup.log 2>&1
```

---

## 3. Scheduled Offsite Copy (Rclone → R2 / S3 / Google Drive)

Local disk backups protect against accidental deletion or DB corruption, **not** against theft, fire, or SSD failure. Configure one offsite target with [Rclone](https://rclone.org/):

1. Install Rclone (`winget install Rclone.Rclone` on Windows, or `sudo apt install rclone` on Linux).
2. Run `rclone config` to create a remote named `r2` (or `s3` / `gdrive`):
   - **Cloudflare R2** (zero egress fees, recommended): storage type `s3`, provider `Cloudflare`, paste Account Endpoint + Access Key ID + Secret Access Key.
   - **AWS S3**: storage type `s3`, provider `AWS`, region + scoped IAM bucket key.
   - **Google Drive**: storage type `drive`, authorize with the restaurant's dedicated Google account.
3. Test the remote manually:
   ```powershell
   rclone ls r2:restaurant-pos-backups/gulberg
   ```
4. Set `BACKUP_OFFSITE_REMOTE=r2:restaurant-pos-backups/gulberg` in the scheduled task / cron environment.
   - `scripts/backup-scheduled.ts` executes `rclone copy <BACKUP_DIR> <BACKUP_OFFSITE_REMOTE> --include "pos-backup-*.db"` after every verified local backup.
   - Because it uses `rclone copy`, any snapshots created while the internet was down are automatically caught up on the next run when connectivity returns.
   - If the internet is down during a run, the **local backup still succeeds** and `/api/system/health` flags `lastRun.offsiteOk: false` until the next successful sync.
5. **Custom uploads (`data/uploads/`)**: Optionally add a nightly job to copy dish photos and logos:
   ```powershell
   rclone copy C:\RestaurantPOS\data\uploads r2:restaurant-pos-backups/gulberg-uploads
   ```

---

## 4. Exact 5-Step Crash Recovery Procedure (`npm run db:restore`)

Follow these steps in order if `data/pos.db` becomes corrupt, unreadable, or deleted.

### Step 1 — Stop the POS Service

Never swap SQLite files while Node.js is running.

```powershell
# If installed with NSSM:
C:\tools\nssm.exe stop RestaurantPOS

# Or if using Task Scheduler:
Stop-ScheduledTask -TaskName "RestaurantPOS"

# Confirm no node.exe process is still running for the POS:
Get-Process node -ErrorAction SilentlyContinue
```

(On Linux: `sudo systemctl stop restaurant-pos`.)

### Step 2 — Identify the Latest Verified Snapshot

List snapshots in `BACKUP_DIR` (newest first):

```powershell
Get-ChildItem D:\pos-backups\pos-backup-*.db | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime
```

If the local drive was wiped or replaced, pull the latest snapshot from offsite first:

```powershell
rclone copy r2:restaurant-pos-backups/gulberg D:\pos-backups --include "pos-backup-*.db"
```

### Step 3 — Run `npm run db:restore`

To restore the **newest** snapshot in `BACKUP_DIR`:

```powershell
cd C:\RestaurantPOS
$env:DB_PATH = "C:\RestaurantPOS\data\pos.db"
$env:BACKUP_DIR = "D:\pos-backups"
npm run db:restore
```

Or pass a specific snapshot file explicitly:

```powershell
npm run db:restore -- "D:\pos-backups\pos-backup-2026-12-21T04-30-00-000Z-a1b2-scheduled.db"
```

What `scripts/restore-db.ts` does automatically:
1. Reopens the chosen snapshot read-only and verifies `PRAGMA integrity_check === "ok"` plus required core tables (`branches`, `settings`, `sequences`, `idempotency_keys`). Corrupt snapshots are rejected before touching the live DB.
2. Stages a temporary copy, applies POS PRAGMAs, verifies `integrity_check` again, and checkpoints the staged WAL.
3. Saves the previous DB (plus any uncheckpointed `-wal`/`-shm` sidecars) to `data/pos.db.pre-restore-<timestamp>` for forensic inspection.
4. Deletes stale `data/pos.db-wal` and `data/pos.db-shm` sidecars.
5. Atomically renames the verified staged file into `data/pos.db`.

### Step 4 — Restart the POS Service

```powershell
C:\tools\nssm.exe start RestaurantPOS
# (or: Start-ScheduledTask -TaskName "RestaurantPOS")
# (Linux: sudo systemctl start restaurant-pos)
```

### Step 5 — Verify Health & Financial Totals

1. Open `http://localhost:3000/api/system/health` and confirm:
   - `data.status === "ok"`
   - `data.db.ok === true`
   - `data.db.journalMode === "wal"`
   - `data.db.synchronous === 2`
   - `data.db.branchCount >= 1`
2. Sign in as **Manager**.
3. Open **Bills** and **Shift / Z-Report** and spot-check the latest bill number, order count, and cash/card totals from before the crash.
4. Run a fresh `npm run db:backup` once verified so health tracking reflects the recovered state.

---

## 5. Quarterly Non-Destructive Restore Drill

Test recovery every 3 months **without** stopping the live POS by restoring to a temporary path:

```powershell
npx tsx -e "import { restoreBackup } from './scripts/restore-db'; import { getLatestBackupPath, getDefaultBackupDir } from './src/server/db/backup'; console.log(restoreBackup(getLatestBackupPath(getDefaultBackupDir())!, 'D:/pos-drill/pos.db'));"
```

Verify the printed `integrity: 'ok'` and `branchCount`, then delete `D:\pos-drill`.
