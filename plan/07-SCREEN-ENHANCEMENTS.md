# 07 — Practical v1 Enhancements (Aligned 100% with Existing UI)

| Screen | Route | Practical v1 Additions (Zero Over-Engineering) | Slice |
| :--- | :--- | :--- | :---: |
| **Login & Lock** | `LoginGate` | Async `scrypt` PINs, per-member+IP lockout, real `/api/auth/me` gate, 1-tap switch | SLICE-02 |
| **Menu & Items** | `/items`, `/menu` | Preserve bulk percentage price adjust (`/menu`), section `add_ons_json`, scaled-integer SKU recipes, WebP upload | SLICE-03 |
| **Tables & Reservations** | `/tables`, `/reservations` | Atomic Transfer & Merge, overlap-checked reservations, stable revocable table `qr_token` | SLICE-04 |
| **POS Terminal** | `/pos` | `sent_qty` round tracking, `pay_when`, delivery address/phone snapshots, whole-order cancel (`CancelOrderDialog`), open-line Void KOT, deal fan-out, open-price items | SLICE-04 |
| **Payment & Shifts** | `/pos`, `/bills` | UI-matched tax freeze, Gift Voucher + primary method allocation, Promo codes, Customers/Khata, Shift open/close + full Z-Report | SLICE-05 |
| **Kitchen & Waiter** | `/kitchen`, `/waiter` | LAN SSE + reconnect refetch, `kds_station` enforcement, All-Day strip, red Void KOTs, 30s Undo Bump, Waiter ready chimes, 58mm/80mm print + retry | SLICE-06 |
| **Stock** | `/stock` | Scaled-integer ledger, atomic `changes > 0` `deductOn: "sent" | "paid"`, waste vs explicit return, POs, balance reconciliation | SLICE-07 |
| **QR & Offline** | `/m`, `/qr-menu`, `/waiter` | Stable printed QR table tokens, `qrMode: "auto"|"check"`, guest SSE, narrow Dexie order queue (`OFFLINE` badge) | SLICE-08 |
| **Expenses** | `/expenses/*` | Unified approval workflow, 1-to-1 `expense_payments.cash_drawer_move_id` | SLICE-09 |
| **Staff** | `/staff` | Server-timestamped attendance, persisted 7-role × 9-perm `RolesGroups`, payroll XLSX | SLICE-10 |
| **Reports & Overview** | `/`, `/reports` | Preserve all 41 report IDs (core 12 on live SQL, rest clearly marked), slim `<DashboardProvider>` | SLICE-11 |
| **Deployment** | Ops | Auto-start service, DHCP fixed LAN IP, firewall + guest Wi-Fi isolation, daily verified `.backup()` + offsite copy + restore drill | SLICE-12 |
