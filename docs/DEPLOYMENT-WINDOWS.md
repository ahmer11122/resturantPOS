# Deployment Guide — Windows PC & Local LAN (v1)

This Restaurant POS uses a **single-branch, local-server architecture**:

- **1 physical restaurant branch = 1 local PC running Node.js LTS = 1 SQLite database (`data/pos.db`)**.
- All cashier tills, waiter tablets, KDS screens, Guest QR phones, and receipt/kitchen printers communicate with this server over the restaurant's **local LAN**.
- **Never** place `data/pos.db` on a NAS, SMB share, OneDrive, Dropbox, or Google Drive synced folder. Always run SQLite on a local internal SSD.
- **Never** run multiple Node.js processes or PM2 cluster workers against `data/pos.db` (the SSE bus is in-memory and single-process).
- A small **UPS** is strongly recommended for the server PC and LAN router so the POS keeps running cleanly during brief power cuts.

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP port exposed on the local LAN |
| `DB_PATH` | `data/pos.db` | Path to the SQLite database on local SSD |
| `BACKUP_DIR` | `../pos-backups` | Backup destination — **must be outside `data/`** (e.g. `D:\pos-backups`) |
| `BACKUP_KEEP` | `14` | Number of rolling `.db` snapshots retained in `BACKUP_DIR` |
| `BACKUP_OFFSITE_REMOTE` | _(empty)_ | Optional Rclone remote (e.g. `r2:restaurant-pos-backups/gulberg`) |
| `RCLONE_BIN` | `rclone` | Path to `rclone.exe` if not on `PATH` |
| `UPLOADS_DIR` | `data/uploads` | Local directory for custom dish photos and logos |
| `USE_HTTPS` | `false` | Leave `false` for plain-HTTP LAN; set `true` only behind a TLS reverse proxy |

---

## 1. Initial Setup on the Restaurant Windows PC

1. Install **Node.js LTS** (v20 or v22 LTS) from `https://nodejs.org`. Verify in PowerShell:
   ```powershell
   node -v
   npm -v
   ```
2. Place the project in a simple local SSD path without cloud sync, e.g. `C:\RestaurantPOS`.
3. Create the external backup folder (ideally on a second drive if available):
   ```powershell
   New-Item -ItemType Directory -Force -Path D:\pos-backups
   ```
4. Install dependencies, migrate, seed, and build for production:
   ```powershell
   cd C:\RestaurantPOS
   npm ci
   $env:BACKUP_DIR = "D:\pos-backups"
   npm run db:migrate
   npm run db:seed
   npm run build
   ```
   > **Note**: `npm run db:seed` is idempotent. Default manager sign-in PIN is seeded for Faisal Mirza (`1234`) — **change it immediately in Staff settings before opening**.
5. Smoke-test the production server briefly:
   ```powershell
   $env:BACKUP_DIR = "D:\pos-backups"
   npm run start
   ```
   Open `http://localhost:3000/api/system/health` and confirm:
   - `data.status` is `"ok"`
   - `data.db.journalMode` is `"wal"`
   - `data.db.synchronous` is `2` (`FULL`)
   - `data.db.foreignKeys` is `true`
   - `data.db.branchCount` is `1`

   Press `Ctrl+C` before configuring auto-start below.

---

## 2. SSD Write Benchmark (`synchronous = FULL`)

SQLite runs with `PRAGMA synchronous = FULL` for maximum power-cut safety on paid bills. Run the built-in benchmark on the actual restaurant SSD:

```powershell
cd C:\RestaurantPOS
npm run bench:sqlite
```

(Or `npx tsx scripts/bench-sqlite-full.ts --count 100 --dir C:\RestaurantPOS\data`.)

- This creates an isolated temporary DB inside `data/`, runs **100 order + payment cycles (200 write transactions)** under `journal_mode = WAL` and `synchronous = FULL`, prints `min / p50 / p95 / p99 / max` latencies, and deletes the temp folder automatically.
- **Target**: `p95 < 50ms`.
- Do **not** relax `synchronous = FULL` unless a UPS is installed **and** SSD benchmarks prove a real bottleneck.

---

## 3. Auto-Start Service (Survives Power Cuts & Reboots)

### Option A — NSSM (Recommended on Windows)

1. Download **NSSM** (Non-Sucking Service Manager) and place `nssm.exe` in `C:\tools\nssm.exe`.
2. Run PowerShell **as Administrator**:
   ```powershell
   $node = (Get-Command node).Source
   C:\tools\nssm.exe install RestaurantPOS $node "C:\RestaurantPOS\node_modules\next\dist\bin\next" "start" "-H" "0.0.0.0" "-p" "3000"
   C:\tools\nssm.exe set RestaurantPOS AppDirectory "C:\RestaurantPOS"
   C:\tools\nssm.exe set RestaurantPOS AppEnvironmentExtra "NODE_ENV=production" "PORT=3000" "DB_PATH=C:\RestaurantPOS\data\pos.db" "BACKUP_DIR=D:\pos-backups"
   C:\tools\nssm.exe set RestaurantPOS AppStdout "C:\RestaurantPOS\logs\stdout.log"
   C:\tools\nssm.exe set RestaurantPOS AppStderr "C:\RestaurantPOS\logs\stderr.log"
   C:\tools\nssm.exe set RestaurantPOS AppRotateFiles 1
   C:\tools\nssm.exe set RestaurantPOS AppRotateBytes 5242880
   C:\tools\nssm.exe set RestaurantPOS AppRestartDelay 5000
   C:\tools\nssm.exe set RestaurantPOS Start SERVICE_AUTO_START
   New-Item -ItemType Directory -Force -Path C:\RestaurantPOS\logs
   C:\tools\nssm.exe start RestaurantPOS
   ```
3. Useful management commands:
   ```powershell
   C:\tools\nssm.exe status RestaurantPOS
   C:\tools\nssm.exe restart RestaurantPOS
   C:\tools\nssm.exe stop RestaurantPOS
   ```

### Option B — Windows Task Scheduler (No Third-Party Tools)

Run PowerShell **as Administrator**:

```powershell
$action = New-ScheduledTaskAction `
  -Execute "cmd.exe" `
  -Argument '/c set NODE_ENV=production && set BACKUP_DIR=D:\pos-backups && "C:\Program Files\nodejs\node.exe" node_modules\next\dist\bin\next start -H 0.0.0.0 -p 3000' `
  -WorkingDirectory "C:\RestaurantPOS"
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
Register-ScheduledTask -TaskName "RestaurantPOS" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force
Start-ScheduledTask -TaskName "RestaurantPOS"
```

### Linux Alternative (`systemd`)

If deploying on Ubuntu/Debian instead of Windows, save `/etc/systemd/system/restaurant-pos.service`:

```ini
[Unit]
Description=Restaurant POS Server
After=network-online.target

[Service]
Type=simple
User=pos
WorkingDirectory=/opt/restaurant-pos
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=DB_PATH=/opt/restaurant-pos/data/pos.db
Environment=BACKUP_DIR=/var/backups/restaurant-pos
ExecStart=/usr/bin/npm run start -- -H 0.0.0.0 -p 3000
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Then run `sudo systemctl daemon-reload && sudo systemctl enable --now restaurant-pos`.

---

## 4. Fixed LAN IP (DHCP Static Reservation)

Printed QR codes and tablet bookmarks rely on the server keeping the same IP address after router reboots.

1. Find the server PC's MAC address and current LAN IP in PowerShell:
   ```powershell
   Get-NetAdapter | Where-Object Status -eq "Up" | Format-Table Name, MacAddress
   ipconfig
   ```
2. Log into the restaurant router → **DHCP / Address Reservation**.
3. Bind that MAC address to a fixed IP (for example, `192.168.1.50`).
4. Ensure Windows marks the network profile as **Private** (never Public):
   ```powershell
   Get-NetConnectionProfile
   # Replace <InterfaceAlias> if currently Public:
   Set-NetConnectionProfile -InterfaceAlias "<InterfaceAlias>" -NetworkCategory Private
   ```
5. Check `http://localhost:3000/api/system/health` and confirm `data.lanUrl` shows `http://192.168.1.50:3000`.

---

## 5. Windows Firewall Rules (LAN Subnet Only on Port 3000)

Allow TCP port `3000` **only** from the restaurant's private LAN subnet. Never forward port `3000` to the internet.

Run PowerShell **as Administrator** (adjust `192.168.1.0/24` to match your router's subnet):

```powershell
# Remove any broad rule if created earlier
Remove-NetFirewallRule -DisplayName "Restaurant POS LAN 3000" -ErrorAction SilentlyContinue

# Allow private LAN subnet only
New-NetFirewallRule `
  -DisplayName "Restaurant POS LAN 3000" `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort 3000 `
  -Profile Private `
  -RemoteAddress 192.168.1.0/24

# Explicitly block TCP 3000 on Public networks
New-NetFirewallRule `
  -DisplayName "Restaurant POS Block Public 3000" `
  -Direction Inbound `
  -Action Block `
  -Protocol TCP `
  -LocalPort 3000 `
  -Profile Public
```

---

## 6. Guest Wi-Fi Isolation (Separate VLAN / Guest AP)

Do **not** put customers on the same Wi-Fi network as tills, tablets, KDS screens, or printers.

1. Configure **two SSIDs** on the restaurant router/AP:
   - **Staff Wi-Fi** (e.g. VLAN 10, `192.168.1.0/24`): POS server, cashier PC, waiter tablets, KDS screens, LAN printers.
   - **Guest Wi-Fi** (e.g. VLAN 20, `192.168.20.0/24`, AP client isolation enabled): customer phones only.
2. Add router/AP firewall rules for Guest Wi-Fi (`192.168.20.0/24`):
   - **ALLOW** Guest VLAN → `192.168.1.50` TCP `3000` (if customers use Guest Wi-Fi for table QR ordering).
   - **BLOCK** Guest VLAN → all other devices on `192.168.1.0/24` (staff tills, tablets, KDS).
   - **BLOCK** Guest VLAN → TCP `9100` (receipt and kitchen printers).
   - **BLOCK** Guest VLAN → router admin UI (`80`, `443`, `22`).
3. If you want network-level path enforcement restricting Guest Wi-Fi strictly to `/m*`, `/api/qr/*`, `/_next/*`, and `/api/uploads/*`, place a small reverse proxy (Caddy or Nginx) in front of the Guest VLAN path. All staff APIs already enforce HTTP-only `pos_session` auth, PIN checks, RBAC permissions, and LAN CSRF origin checks.
4. Update the **Restaurant POS LAN 3000** Windows Firewall rule's `-RemoteAddress` to include `192.168.20.0/24` if Guest VLAN routes directly to port `3000`.

---

## 7. Printer Hardware Checklist (`58mm` & `80mm`)

### LAN Ethernet ESC/POS Printers (Recommended — `TCP :9100`)

Standardize on LAN printers for Counter, Kitchen, Tandoor, BBQ, and Bar:

1. Assign fixed DHCP reservations for each printer (e.g. Counter `.101`, Kitchen `.102`, Tandoor `.103`, BBQ `.104`, Bar `.105`).
2. Test TCP connectivity from the POS server PC:
   ```powershell
   Test-NetConnection 192.168.1.101 -Port 9100
   ```
   Confirm `TcpTestSucceeded : True`.
3. In POS **Settings → Printers**:
   - Set **Link Type** = `LAN`
   - Set **Address** = `<ip>:9100` (e.g. `192.168.1.101:9100`)
   - Set **Paper Width** = `80` (`80mm`, 48 cols) or `58` (`58mm`, 32 cols)
   - Set **Prints** = `receipt`, `Kitchen`, `Tandoor`, `BBQ`, or `Bar`
   - Enable **Kick Drawer** on the Counter printer only (if RJ11 cash drawer is plugged into it)
   - Enable the printer and run **Test Print**.
4. Confirm physical print quality and verify paper cut + cash drawer kick.

### USB Counter Printer (Fallback)

- **Windows**: Install the printer driver, share it locally (e.g. share name `POS80`), and set **Link Type** = `USB`, **Address** = `\\localhost\POS80`.
- **Linux**: Grant the `pos` user access to the USB line printer device (e.g. `lp` group) and set **Address** = `/dev/usb/lp0`.
- If raw USB printing is unavailable on the host OS, use the browser receipt print dialog as the counter fallback.

> Failed prints never lose an order — the order remains committed in SQLite and the UI shows an explicit **Print Failed** alert with a 1-tap **Retry / Reprint** button.

---

## 8. Post-Power-Cut Owner Quick Check

After power returns and the PC boots automatically:

1. Wait ~30 seconds for Windows and the `RestaurantPOS` service to start.
2. Open `http://localhost:3000/api/system/health` — confirm `status: "ok"`, `db.ok: true`, and check `backup.warning`.
3. Open the POS on the counter screen, log in, and confirm the active shift and open tables appear.
4. Run one **Test Print** on the Counter printer if printers were also power-cycled.
