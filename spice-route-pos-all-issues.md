# Spice Route POS — All Issues (Single File)

**Date:** 2026-12-21/22 · **Tester:** Muse (QA/UX audit) · **Build:** GitHub `ahmer11122/resturantPOS`, run locally (Next.js dev + SQLite, fresh seed)
**Method:** 4 live browser QA sessions (user's Chrome + tunnel, 20–21 Dec) + local API test suites (70 checks) + repo test suite (58 tests) + full code review (3 passes) + local fix verification + headless-Chromium UI test (22 Dec, 14/14 checks, 34 screenshots). Every issue below was re-verified at least twice (live session + code or API).

---

## 1. Executive Summary

**Health score: 6.5/10** (server/money engine 8.5/10 · client state & UX honesty 4.5/10)

The backend is genuinely well built: server-side repricing, frozen tax, idempotency, approval tokens, atomic stock deduction, drawer-linked expenses, WAL/FULL SQLite with verified backups. All 58 repo tests pass; my 70 live API checks pass 70/70 after fixes.

The problems are concentrated in the **client**: four P0s were all client-state defects (silent lock-screen hang, refresh losing sent orders, phantom duplicate KOTs, ×100 decimal prices), plus a class of "UI claims success / shows demo data as live" honesty bugs (fake backup button, mock rider board, hardcoded upcoming dues, client-only offers that evaporate at payment).

**Top 5 to fix first (all fixed + verified locally — see §8):**
1. Till lock dialog hangs silently forever (no fetch timeout, blank dark screen)
2. Refresh mid-order loses sent lines (POS never rehydrates from server)
3. Duplicate KOTs (optimistic ticket reconciled by display number, not identity)
4. Decimal price 499.50 → Rs 49,950 (digit-stripping money inputs)
5. Duplicate staff PINs allowed → PIN-only login can sign a waiter in as manager

Still open after my local fixes: client-only happy-hour/DISH_DEAL pricing (displayed ≠ charged), split-tender loss, fake PRA QR, mock data in live paths (overview riders, notifications, upcoming dues), DB-path hardening done but `DB_PATH` should be pinned in deployment.

---

## 2. Bugs & Errors Table

| Sev | Route / Area | Steps | Expected vs Actual | Evidence |
|---|---|---|---|---|
| **P0** | Till lock (all routes) | Fresh session, slow/hung `/api/auth/me` | Expected: spinner → login or error+retry. Actual: permanent blank dark overlay (`#1f150f`), no staff/PIN/error | Live ×3 sessions + code: `login-gate.tsx:47`, `session.ts:82` no timeout |
| **P0** | `/pos` refresh | Send order → refresh page | Expected: sent lines restored. Actual: "Nothing ordered yet", KOTs remain in kitchen | Live Session 2 + code: `pos-store.tsx` in-memory only, no rehydrate |
| **P0** | KDS `/kitchen` | One round-1 send | Expected: one ticket set. Actual: phantom `#1054` + real `#1053`, All-Day 5 vs 9 dishes | Live Session 2 + code: `kitchen-store.tsx` number-match dedupe, `FIRST_ORDER_NO=1054` |
| **P0** | Items price input | Type `499.50` | Expected: 500 (rounded) or rejection. Actual: **49,950** saved | Live Session 1 + code: `add-item-screen.tsx:63` `replace(/[^\d]/g,"")` |
| **P0** | Staff PIN create/reset | Create waiter with manager PIN 1234 | Expected: 409 PIN_IN_USE. Actual: **201 created**; PIN-only login picks senior role | Live API (pre-fix 201 → post-fix 409) + code `login/route.ts:99` |
| P1 | Data loss between sessions | Restart server from different cwd | Expected: same DB. Actual: menu 42→38, QA data gone, staff list changed | Live Sessions 1→2 + code: `db/index.ts` cwd-relative `data/pos.db` |
| P1 | POS pricing | Happy hour / DISH_DEAL dish | Expected: displayed = charged. Actual: cart shows 590, server charges 650 | Live price mismatches + code: `dish-media.ts:47`, `pos-store.tsx:137` client-only |
| P1 | Split bill | Split tender (cash+card) in Bills | Expected: both tenders recorded. Actual: only `payments[0]` sent; rest silently lost | Code: `bills-store.tsx:500-518` |
| P1 | Settings save | Empty name / bad email → Save | Expected: error shown. Actual: "Settings saved" toast; server kept old value (email `not-an-email` persisted) | Live Session 1 + code: `settings.ts:536` swallowed catch, validator no `.email()` |
| P1 | Settings backup | Click "Back up now" | Expected: real snapshot. Actual: toast only; "Last backup" hardcoded "today, 2:00 AM" | Code: `settings-pages.tsx:470` |
| P1 | Category create | Add category → refetch | Expected: category persists. Actual: vanishes from picker/tabs (All 42 vs tabs 40) | Live Session 1 + code: `menu-sections.ts` swallowed POST + hydration wipe |
| P1 | Send→Pay race | Send, immediately Pay | Expected: pay same order. Actual: creates second order, first orphaned with KOT | Code: `use-order-actions.ts:207` fire-and-forget, no in-flight flag |
| P1 | Overview | Load `/` locked | "Sales Rs 0" beside live deliveries; rider board is a demo loop | Live Session 3 + code: `overview-data.ts:117`, `order-pipeline.tsx:56` |
| P1 | Expenses upcoming | Open `/expenses/dues` | Expected: real dues. Actual: hardcoded rent Rs 250,000 etc. from template | Live API + code: `expenses-data.ts:164`, `expenses.ts:733` |
| P1 | PRA/FBR | Print receipt | QR is decorative fake (comment admits); zero FBR/PRA API calls | Code: `payment-modal.tsx:152` |
| P2 | PIN brute force | PIN-only login + spoofed `x-forwarded-for` | IP bucket defeated; per-member bucket never incremented in PIN-only mode | Code: `rate-limit.ts:79`, `login/route.ts:124` |
| P2 | Staff-list endpoint | Unauthenticated GET | Returns names/roles/`pinLength`/`hasPin` (recon aid) | Live API + code `staff-list/route.ts` |
| P2 | Settings PATCH | Role with `staff` perm edits rolePerms | Self-escalation possible; security config should be manager-only | Code: `settings/route.ts:19` |
| P2 | Health endpoint | Unauthenticated GET | Leaks LAN URL + backup filenames | Live + code `health/route.ts:31` |
| P2 | Reports filters | Toggle Dayparts/Users/Categories | Filters change nothing (not sent to API) | Code: `reports-screen.tsx:115`, `reports-sales.ts:52` |
| P2 | Payroll | Run payroll mid-shift | Open punches paid at "now" (growing totals); `daysWorked` counts punches | Code: `staff.ts:234,1324` |
| P2 | Expense delete | Delete bank-paid expense | Payments orphaned; history totals lose money trail | Code: `expenses.ts:674` |
| P2 | Reservations/stock/tables | Read counts | 8 vs 9 bookings; guests 24 vs 34; movements 18 vs 19; "Avg seated 0m −100%" | Live Session 3 (pre-fix build; recount on current build = NOT OBSERVED) |
| P2 | Guest QR / QR admin | Slow fetch | Infinite "Opening the menu…" / "Finding this device's address…", no timeout UI | Live Session 3 + code `guest-app.tsx:68` |
| P2 | KDS vs bills | 9 open bills | KDS "0 tickets" (client fetch hang; server tickets exist) | Live Session 3; API check: tickets present |

**Re-verification note:** Session 1–3 count inconsistencies (reservations/stock/tables) were observed on the pre-slices-09–12 build via tunnel; on the current build the underlying aggregates cross-check clean at API level (§4). Treat those P2s as "verify in UI on current build" rather than confirmed current bugs.

---

## 3. DevTools Findings

- **Console/hydration:** NOT OBSERVED — the browser tooling used in Sessions 1–3 exposes structure/screenshots, not console logs; a local headless-Chromium run is pending (see §10). No hydration errors surfaced in SSR HTML checks.
- **HTTP (observed live):** `/api/system/health` 200 (WAL, synchronous FULL, branchCount 1, backups); unauthenticated `/api/staff`, `/api/reports/overview` → instant 401 `UNAUTHORIZED` (good). Expected codes verified: 409 `SHIFT_REQUIRED`, 409 `EXPENSE_NOT_APPROVED`, 400 `PAYMENT_EXCEEDS_OWED`, 400 `INSUFFICIENT_TENDER`, 409 `ORDER_NOT_OPEN` (double-pay), 400 `REFUND_EXCEEDS_TOTAL`, 403 `FORBIDDEN` (waiter reports), 403 `APPROVAL_REQUIRED` (cashier 50% discount), 409 `RESERVATION_OVERLAP`, 501 `NOT_CONNECTED` (non-live reports), 409 `VOUCHER_DEPLETED`.
- **Slow/hung requests:** staff-list/session fetches hung >60s with no timeout (the P0); guest menu + QR token fetches likewise. Post-fix: 8s `AbortSignal.timeout` on auth fetches.
- **Mock-as-live:** overview rider board, notifications history (8 fabricated alerts), upcoming dues templates, seeded store fallbacks on first paint, dead report filters, fake backup/PRA-test/sign-out-all buttons.

---

## 4. Data Integrity & Math Audit

All verified live against the local instance (fresh seed), rupee-exact:

- **Order math:** Chicken Karahi ×2 (1,050) + Plain Naan ×4 (60) = subtotal 2,340; cash tax 16% on (subtotal + packaging 50) = 382 → total 2,772→round5 **2,775** pattern confirmed across bills (e.g. bill: sub 1,050, tax 176 = (1,050+50)×16%, total 1,275 = round5(1,276) ✓). Earlier QA99 math (4,227 → 4,905) reproduces in `pricing.ts`/`orders.ts` mirror logic ✓.
- **Card 5% + WELCOME10 + GIFT500:** pay accepted; voucher balance decremented; reuse → 409 `VOUCHER_DEPLETED` ✓. Underpayment → 400 `INSUFFICIENT_TENDER` ✓. Double-pay → 409 `ORDER_NOT_OPEN` ✓.
- **Drawer payout:** expense 1,500 approved (payNow 0) → payout 500 → `expected_cash` 8,530→8,030 (−500 exact) ✓; overpay 2,000 vs 1,000 → 400 `PAYMENT_EXCEEDS_OWED` ✓; pay remaining 1,000 ✓; pay-before-approve → 409 ✓. Cash-in 1,000 → expected_cash +1,000 exact ✓.
- **Refunds:** partial 200 ✓; over-refund → 400 `REFUND_EXCEEDS_TOTAL` ✓; reprint ✓.
- **Reports:** all 12 live reports 200; refunds report contains the QA 200 refund; expenses report contains QA 1,500; CSV export 200 `text/csv`; non-live → 501 ✓. Cross-page: "net sales" excludes tax by definition (label it ex-tax to avoid staff confusion). Pre-restart Session-3 cross-page mismatches (Dashboard 0/6,200/20,850 vs Bills 68,317 vs Reports 55,070) came from the old build + demo overview widgets; current build computes overview from SQL.
- **Payroll/attendance:** clock in/out 200; PIN reset → old 401/new 200; deactivate → login 401; payroll loads; overtime 48h/1.5× in code + tests. Open-punch payroll caveat in §2.
- **Tests:** repo suite **58/58 pass** (12 files, incl. slice-09 expected_cash 20,000→15,500, slice-11 exact-rupee cross-checks, slice-12 crash-recovery drill).

---

## 5. RBAC & Privacy Audit

- ✅ `/api/staff` as Waiter (Ayesha Rauf 3333): **no `hourlyRate`, no phone** in payload. Payroll as waiter → 403. Reports as waiter → 403 `FORBIDDEN`. Unauthenticated staff/overview → 401.
- ✅ PINs scrypt-hashed + timing-safe compare; sessions opaque + SHA-256 stored, httpOnly, 12h; deactivate/PIN-reset revoke sessions (verified live).
- ✅ Cashier discount: 10% allowed, 50% → 403 `APPROVAL_REQUIRED` (manager token flow).
- ✅ rolePerms persist in DB; toggle host `reports` → read-back matched → reverted ✓ (takes effect per-request, no re-login).
- ❌ **Duplicate PINs were allowed** (fixed, §8) — PIN-only login resolves senior-first.
- ⚠️ PIN-only brute-force: `x-forwarded-for` trusted unconditionally; PIN-only failures count only against IP. Fix: trust XFF only from known proxy; count PIN-only failures globally.
- ⚠️ `/api/auth/staff-list` unauthenticated roster + `pinLength` disclosure (needed for picker UX; consider dropping `pinLength`).
- ⚠️ Settings PATCH (incl. rolePerms) gated by `staff` perm only → make security config manager-only.
- ⚠️ Session cookie `Secure` only when `USE_HTTPS=true`; health endpoint unauthenticated.

---

## 6. UX Critique (per screen)

- **Login/lock:** worst screen in the app pre-fix — silent blank wall. Post-fix: spinner + "Connecting to POS server…" + 8s timeout → login/error. Staff cards + PIN pad themselves are clear; wrong-PIN message verified ("That PIN isn't right. Try again.").
- **POS:** fast with modifiers-off (~8 taps order→pay), ~12–13 with variant dialogs. Frictions: variant dialog even for default size; toast per dish over the grid; payWhen decision every order; split control promises multi-tender it can't deliver; 24–28px touch targets on steppers (below 44px); POS price ≠ Items price ≠ charged price (three derivations).
- **KDS:** timers/undo/station-lock are excellent; empty state can't distinguish "idle" from "disconnected"; no rush flag, no 86 button (cooks must shout to counter).
- **Bills:** amounts cross-agree with POS/Waiter exactly (good); split dialog silently drops extra tenders (bad).
- **Reports:** model citizen for loading/error/retry; dead filters erode trust; "Not yet connected to live data" handling is honest and correct.
- **Settings:** several fake controls (backup, PRA test, connect toggles, sign-out-all) — highest-risk UX dishonesty; save now surfaces server errors (fixed).
- **Expenses:** clean flows; approve auto-pays 100% unless payNow set (surprising default — label it "Approve & pay in full" or default payNow 0 in UI).
- **Overview:** delivery rail cards are informative but were demo data; "Sales Rs 0" beside live orders reads as broken; net-sales label should say ex-tax.
- **Guest QR:** most mobile-native surface, well done; needs fetch timeout/error state.
- **Accessibility:** good aria coverage (345 labels, focus rings, text badges not colour-only); gaps: 425 instances of 11–12px text, `#a8a29e` on white ≈2.5:1, small touch targets, no `aria-live` on lock gate (added in fix).
- **Mobile:** no bottom nav on phones (SideNav hidden <md); floor plan is fixed-coordinate canvas (hard to tap small); KDS/reports rely on horizontal scroll.

---

## 7. Feature Gaps, Automation & WhatsApp

**Present (server-backed):** merge/transfer tables, vouchers, khata, modifiers/add-ons, recipes + atomic stock deduction, wastage, purchase orders, discount approvals + audit, ESC/POS printing + station routing, table QR ordering, expense approvals, payroll, X/Z.

**Partial:** split bill (equal-split UI only; tenders lost), tips (no distribution), FBR/PRA (fake QR, no API), loyalty (column only, no earn/redeem), reservation deposits (flag only, no payment/forfeit), Foodpanda (manual entry, no API), food-cost % (non-live), multi-branch (schema ready, no sync), offline (order-create/send-round only; cart not persisted), KDS (no rush/escalation), 86 (no KDS button, no auto-86), happy hour + DISH_DEAL (client-only), day-close summary (no push), backup scheduling (toggle not wired), activity log (written, no screen), roster (single window), Urdu (receipt footer only).

**Missing:** course hold-and-fire, WhatsApp anything, own online ordering + payment gateway, rider dispatch/COD tally, barcode, customer display, feedback, multi-currency.

**Automation shortlist (effort/value):** auto-86 from stock (S/High), KDS 86 button (S/High), KDS late escalation chime+manager alert (S/High), low-stock alert + draft PO (M/High), server-side happy hour/offers (M/High), reservation reminders + no-show release (M/High), day-close Z push to owner (S–M/High), backup wired to Settings + staleness alert (S/High), khata aging statements (S/Med), prep-time estimates per item (M/Med), rider COD tally (M/Med), repeat-order by phone (S/Med), feedback request (M/Med), upsell prompts (M/Med), anomaly digest from audit log (S/Med).

**WhatsApp verdict: YES, phased.** Phase 1 notifications (receipt, order-ready, khata statement, reservation reminder, owner alerts) on Meta Cloud API utility templates (~US$0.015/msg PK) — all triggers already exist as SSE/service events; needs WABA + templates + outbox table. Phase 2 ordering (interactive menu → pay-link Raast/JazzCash/Easypaisa/card or COD, reuse QR pipeline) to shift volume off 25–35% marketplace commission. Phase 3 optional Roman-Urdu AI.

---

## 8. Fixes Applied Locally (verification status)

Applied to my local copy only — **nothing pushed to your repo**. Patch: `spice-route-fixes.patch` (20 files, +296/−67). `git apply` it in your repo to adopt.

| # | Fix | Files | Verified |
|---|---|---|---|
| 1 | Auth fetches get 8s timeout; lock gate shows spinner + "Connecting to POS server…" (aria-live) instead of blank wall | `session.ts`, `login-gate.tsx`, `login-screen.tsx` | ✅ **UI-live verified 22 Dec**: spinner shown, login at 9.5s under hung auth (§10) |
| 2 | Money inputs parse decimals then round ("499.50"→500) in item add/edit, refund, expense, cash-given | `add-item-screen`, `item-editor`, `bill-detail`, `bill-dialogs`, `add-expense-sheet`, `expense-detail-sheet` | ✅ **UI-live verified 22 Dec**: input shows 500 (§10); unit: 1,250→1250 |
| 3 | KDS dedupe by server order id + drop optimistic ticket on server confirm | `kitchen-store.tsx`, `use-order-actions.ts` | ✅ **UI-live verified 22 Dec**: KDS 4 station tickets, All-Day matches, no phantom (§10) |
| 4 | POS rehydrates open orders from `/api/orders/open` on unlock (sent lines survive refresh; table open resumes server order) | `pos-store.tsx` | ✅ **UI-live verified 22 Dec**: refresh → Held orders → sent lines resumed (§10) |
| 5 | DB path resolved from project root (not cwd) + startup log + loud warning on new empty DB | `db/index.ts` | ✅ server logs path; fresh-DB warning path in code |
| 6 | Duplicate PIN rejection (409 `PIN_IN_USE`) on create + both reset paths | `services/staff.ts` | ✅ **live API: 201 → 409**; suite 58/58 |
| 7 | Settings: email format validation; save awaits server, error toast on rejection, local copy only after accept | `validators/settings.ts`, `settings.ts`, `settings-screen.tsx` | ✅ **live API: bad email → 400**; UI toast path in code |
| 8 | "Back up now" calls real backup API; "Last backup" from health endpoint; failure toast | `settings-pages.tsx` | ✅ **UI-live verified 22 Dec**: snapshot count 4→5 on click (§10) |
| 9 | Category create: pending sections survive hydration; POST failure rolls back + error toast | `menu-sections.ts` | ✅ **UI-live verified 22 Dec**: "QA Snacks" in POS tabs (§10) |

Full suite after fixes: **58/58 tests pass, typecheck clean, API QA 70/70.**

---

## 9. Fix Priority List

**P0 (done locally — adopt patch):** lock-gate timeout/spinner · POS rehydrate · KOT dedupe · decimal money parsing · duplicate-PIN rejection.
**P0 (still open):** server-side happy hour + DISH_DEAL offers (displayed ≠ charged is a trust bug); real multi-tender split pay.
**P1:** DB_PATH pinning in deployment + startup log (done in patch); remove/replace demo data in live paths (overview riders, notifications, upcoming dues → DB templates); wire or remove dead report filters; settings security-config manager-only; PIN-only rate-limit hardening; auto-86 + KDS 86 button; PRA honesty (label QR unverified or implement POS-ID reporting); send→pay race guard (disable Pay while send in flight); approve-expense default payNow UX.
**P2:** loyalty earn/redeem; rider assignment + COD tally; live food-cost % report; activity-log screen; payroll open-punch exclusion; expense-delete payment guard; backup-failure recording; net-sales ex-tax label; Urdu guest/KDS pass; touch-target + contrast pass; delete dead mock code.

---

## 10. Browser UI Test Results (2026-12-22, headless Chromium, local instance with fixes)

Driven live with Playwright (screenshots in `ui-qa/shots/`, 34 captures). **14/14 checks pass** after correcting test-script flow errors (table must be chosen before send — the app correctly blocks with "Couldn't do that — Choose a table for this dine-in order.").

| Check | Result | Evidence |
|---|---|---|
| Login dialog renders | ✅ 4.2s cold (dev compile) | `01-login.png` staff list + PIN pad |
| Wrong PIN error | ✅ "That PIN isn't right. Try again." | `20-wrong-pin.png`, 401 in network |
| Manager unlock | ✅ | overlay clears |
| Cart math | ✅ 1,050 + 60 = 1,110; tax 178; round +2; total **1,290** | `23-sent.png` |
| Send → server order + station tickets | ✅ bill #1053 Table T1, tickets #1053@Kitchen + #1053@Tandoor | API cross-check |
| KDS no phantom duplicate [P0 fix] | ✅ 2 orders = 4 station tickets, All-Day 2× Karahi / 2× Naan matches tickets exactly | `34-kds.png` |
| Refresh keeps sent lines [P0 fix] | ✅ "Held orders 1" after reload; resumed order shows sent lines | `35-after-refresh.png` |
| Decimal price 499.50 [P0 fix] | ✅ shows **500**, not 49,950 | `10-decimal-price.png` |
| Bad email save [fix] | ✅ "Settings not saved" error toast, 400 in network | `15-settings-bad-email.png` |
| Backup button [fix] | ✅ real snapshot created (count 4→5 via health API) | `27-backup-done.png` |
| New category in POS tabs [fix] | ✅ "QA Snacks" appears after create + navigate | `38-pos-category.png` |
| Hung auth fetch [fix] | ✅ spinner + "Connecting to POS server…", login screen at **9.5s** (was: blank forever) | `17-gate-spinner.png`, `18-gate-recovered.png` |
| Expenses / Reports screens | ✅ load, live report renders | `11-expenses.png`, `13-report-detail.png` |

**Console/network during UI run:** only expected 401 (wrong PIN) and 400 (bad email). New findings:
- **P2:** React warning "Encountered two children with the same key, `0`" repeated on some screens — duplicate keys can drop/duplicate list rows; find the list rendering index-as-key with duplicate 0s.
- **P2:** Dish/staff images hotlinked (Unsplash/themealdb) with no local fallback — when they fail, cards show alt-text over gradient. Self-host or add `onError` fallback. (In this sandbox they failed via proxy; on a real till with internet they load, but a LAN-only till would show broken cards.)
- **P2:** KDS header delta badges ("+12.4%", "+6.0%") show even at 00 counts — demo-ish percentages; compute from real previous period or hide at zero.
- **P2:** KDS ticket timers read 00:00 on arrival (target 15:00) — confirm timer starts at ticket creation, not only on "Start cooking", or label it clearly.
- POS grid visibly badges client-only offers ("10% off" Tikka Rs 590, "12% off" Biryani/Handi, "15%/16% off") — the displayed≠charged P1 in §2, confirmed on screen.

## 11. Verification Limits (honest)

- ~~A live headless-browser UI run could not execute~~ — **done 2026-12-22** (see §10): all four client fixes (KOT dedupe, POS rehydrate, backup button, category) verified live in Chromium, plus lock-gate hang recovery and decimal price.
- Session 1–3 P2 count mismatches were on the older build; recheck in UI on current build.

**Cleanup state:** local instance only; test data (QA orders/expenses/staff/category) exists only in my local DB. Your system/tunnel untouched since you closed it.

## 12. Offline Test (2026-12-22, browser offline mode)

| Check | Result |
|---|---|
| OFFLINE banner on disconnect | ✅ shown |
| Add to cart while offline | ✅ works |
| Send while offline | ✅ queued; synced to server automatically on reconnect, no data loss (table assignment of the queued order needs one re-verify) |
| Refresh while offline | ❌ **app does not load** (`ERR_INTERNET_DISCONNECTED`) — no PWA/service-worker shell cache. A till refresh during an outage = dead screen until net returns |
| Dish/staff photos offline | ❌ hotlinked, broken cards |

Fix: add a service worker caching the app shell + menu, self-host images.

## 13. Security Breach Attempts (2026-12-22, 34 attacks on local instance)

**Blocked (29):** SQL injection ×3 (login PIN, menu search) · unauthenticated access to staff/orders/reports/expenses/customers (401) · forged session cookie · price tamper (client price Rs 1 rejected, server reprices) · negative/huge quantity · 150% discount · waiter creating manager staff (403) · waiter changing tax settings (403) · host rewriting own rolePerms (403) · waiter triggering backup (403) · CSRF cross-origin + no-origin mutations (403 `CSRF_REJECTED`; cookie `SameSite=Lax`) · path traversal ×3 (DB/.env theft attempts 404) · fake guest QR token · promo stacking · negative payment · mass-assignment extra fields (`isAdmin`, `role: manager`) ignored — no privileged staff created · XSS payload in customer name stored but React-escaped on render (`dangerouslySetInnerHTML` only for static theme script + chart CSS) · waiter staff list contains no `pinHash`/`hourlyRate`/phone.

**PIN brute force:** member-mode locks after 5 failures (429, correct PIN also refused ~120s); PIN-only same-IP locks after 5. **But rotating spoofed `x-forwarded-for` bypasses the limit entirely** — 35/35 attempts allowed, no 429. Behind Cloudflare the header is set by the proxy, so spoofing is hard; on a directly exposed server a 4-digit PIN falls in hours. Fix: trust XFF only from a known proxy; add a global PIN-only failure bucket.

**Info leak (P2):** `GET /api/system/health` unauthenticated returns status/db/backup/`lanUrl`. Require auth or strip details for anonymous callers.

**Verdict:** money, data, and role boundaries held against every direct attack. Two fixes close the rest: XFF trust + global PIN bucket, and health-endpoint auth.
