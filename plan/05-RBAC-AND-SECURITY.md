# 05 — RBAC (Exact UI Model) & Security Spec

## 1. Exact 7 Roles × 9 Permissions (Matches `src/lib/staff-data.ts`)

Do **not** invent extra roles or break `roles-editor.tsx`. Use the exact 7 roles (`manager`, `cashier`, `waiter`, `host`, `kitchen-lead`, `kitchen`, `rider`) and exact 9 editable permissions persisted in `settings.security_config_json.rolePerms`:

| Permission (`Perm`) | Manager | Cashier | Waiter | Host | Kitchen Lead | Kitchen | Rider |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `orders` | ✅ | ✅ | ✅ | ✅ | — | — | — |
| `discounts` | ✅ | ✅ (≤ cap) | — | — | — | — | — |
| `voids` | ✅ | 🔒* | — | — | ✅ | — | — |
| `refunds` | ✅ | 🔒* | — | — | — | — | — |
| `drawer` | ✅ | 🔒* | — | — | — | — | — |
| `menu` | ✅ | — | — | — | ✅ | — | — |
| `reports` | ✅ | Shift-only | — | — | ✅ | — | — |
| `staff` | ✅ | — | — | — | — | — | — |
| `dayClose` | ✅ | ✅ | — | — | — | — | — |

Effective permissions = `(rolePerms[member.role] ∪ member.extraPerms) \ member.revokedPerms`.

## 2. Server-Side Policies (Separate from Boolean Permission Switches)

Enforce these rules in server services rather than inventing 20 UI checkboxes:
1. **Manager Approval Policy (`🔒*`)**: Voids, refunds, discounts exceeding `settings.discountMax`, no-sale drawer opens, and reprints require a server-verified scoped approval token when the actor lacks the direct permission or exceeds the limit.
2. **Active Shift Policy**: Every bill settlement (`POST /api/orders/[id]/pay`) and refund requires an active open shift in `shifts`.
3. **Kitchen Station Policy**: For role `kitchen`, KDS queries/mutations enforce `ticket.station === member.kds_station` server-side (ignoring client `?station=` params).
4. **Read-Level Privacy**:
   - `GET /api/staff` omits `hourly_rate`, `phone`, and permission overrides unless the caller has `staff` permission.
   - `GET /api/customers` requires `orders` or `reports` permission (kitchen/rider blocked with `403`).
   - `GET /api/reports/*` restricts P&L/finance/expenses reports to `reports` permission (cashiers see shift/X/Z reports only).

## 3. Auth, Server-Side Scoped Approvals & LAN Security

1. **Async PIN Hashing**: Use **asynchronous** `crypto.scrypt(pin, salt, 32, cb)` (promisified) + `crypto.timingSafeEqual` so PIN checks never block the Node event loop.
2. **Server-Side Scoped Approval Tokens** *(zero browser `crypto.subtle`!)*:
   - Browser sends `{ pin, action, entityId?, maxAmount?, params }` to `POST /api/auth/approve`.
   - Server verifies PIN against an active `manager`, generates 32 random bytes, stores `SHA-256(token)` + `approved_params_json` + `requested_by_id` + `approved_by_id` + `expires_at` (60s) in `approval_tokens`, and returns the opaque `approvalToken`.
   - Target endpoint atomically verifies all bound fields and sets `used_at = now WHERE used_at IS NULL`.
3. **Per-Member + IP PIN Rate Limiting**: 5 failures / 5m per `memberId` → 120s cooldown for that member; 25 failures / 5m per IP safety ceiling so one employee never locks out other LAN tablets.
4. **LAN HTTP Cookie + CSRF**:
   - Cookie: `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, `maxAge: 43200`, `secure: process.env.USE_HTTPS === "true"`.
   - Enforce `Origin` === `Host` + reject `Sec-Fetch-Site: cross-site` on all cookie-authenticated non-GET routes; restrict host firewall to trusted LAN; isolate Guest QR Wi-Fi so guests can reach only `/m` and `/api/qr/*`.
5. **Immediate Session Revocation**: Deactivating staff or resetting PIN deletes all their `sessions` rows immediately.
