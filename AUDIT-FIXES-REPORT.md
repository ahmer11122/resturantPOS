# Spice Route POS — Complete Audit & Fixes Report

**Date:** 2026-12-22
**Source Audit:** [spice-route-pos-all-issues.md](file:///home/ahmer/Downloads/Restaurant-POS-main/spice-route-pos-all-issues.md)
**Scope:** 54 modified source files + 1 new regression test file ([tests/audit-fixes.test.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/tests/audit-fixes.test.ts))
**Verification:** `typecheck` (0 errors) · `lint` (0 errors, 0 warnings) · `test` (13/13 files, 69/69 tests passed, `61.86s`) · `build` (Next.js 16.4.6 Turbopack, `17.3s`, 69/69 static pages)

---

## 1. Summary

| Category | Count | Details |
|---|---|---|
| Confirmed Muse issues fixed | 17 groups | Saare real P0, P1 aur P2 issues (lock screen hang, refresh data loss, duplicate KOTs, decimal price ×100, duplicate PINs, DB path, pricing mismatch, split tender, settings sync, mock-as-live, rate limit, health leak, payroll, duplicate React key `'0'`, QR timeout) |
| Extra real bugs caught & fixed (Muse ne miss kiye) | 11 | Round-2 direct pay skipping `/send-round`, fake `CLOSED_TODAY`/`OPEN_TABS` & optimistic settle/void in Bills, `/bills` Card/wallet 16% vs 5% tax mismatch, 24 unsynced `prefs` fields in `settings.ts`, hardcoded `cashier: "Ali"`, lint/purity hygiene, manager-approved `>20%` discount failing `/pay` (`403 APPROVAL_REQUIRED`), `PaymentModal` retry duplicating orders/round-2 lines, client-only `/bills` `EditOrderDialog`, double Manager-PIN prompts & optimistic `RefundDialog`, aur `ManualItemDialog` decimal input parity |
| By-design / already fixed / v2 roadmap (touch nahi kiya) | 3 groups | Over-engineering avoid karne ke liye chhoda gaya (Section 5 dekhein) |

---

## 2. Har Issue, Solution aur Reason (Muse Issues)

### P0 — Critical Bugs

#### 1. Till Lock Screen Silent Hang (Blank Dark Overlay)
- **Issue:** Fresh session ya slow/hung `/api/auth/me` par blank `#1f150f` screen forever hang ho jati thi — na spinner, na error, na retry.
- **Solution:**
  - `session.ts` mein `fetchWithTimeout(..., 8_000)` (`AbortController` + `setTimeout`) lagaya.
  - `api-client.ts` mein default `15_000` ms `AbortController` timeout lagaya (external `opts.signal` forward karke `finally` mein cleanup).
  - `login-gate.tsx` mein blank `<div>` ki jagah `role="status" aria-live="polite"` spinner + `"Connecting to POS server…"` dikhaya.
  - `login-screen.tsx` mein 8s timeout, `rosterError` state, `"Retry"` / `"Retry loading staff"` buttons, aur broken image ke liye `onError` initials fallback lagaya.
- **Reason:** Plain-HTTP LAN par `AbortSignal.timeout()` reliably use karne ke bajaye `AbortController` + `setTimeout` safe aur universal hai. Screen kabhi silently freeze nahi hoti, user ko status aur retry button milta hai.

#### 2. POS Refresh Mid-Order Lost Sent Lines
- **Issue:** Order send karne ke baad page refresh karo to `/pos` `"Nothing ordered yet"` dikhata tha, jabke KOTs kitchen mein zinda rehte thay.
- **Solution:** `pos-store.tsx` mein `useQuery` ke zariye `/api/orders/open` se open/parked server orders rehydrate kiye (`ServerOpenOrderDto`, `serverOrderToHeld`, `hydrateOpen` reducer). Unsent local drafts preserve kiye aur synced orders ko server state se refresh kiya. `FIRST_ORDER_NO` ko `1054` se `1053` align kiya.
- **Reason:** Server (SQLite) hi single source of truth hai. Client memory sirf unsent draft ke liye honi chahiye; refresh par server se hydrate karne se duplicate ya lost orders khatam ho jate hain.

#### 3. Phantom Duplicate KOTs on KDS
- **Issue:** Ek order send karne par KDS mein `#1054` (optimistic local) aur `#1053` (server) dono aa jate thay, All-Day count double/wrong ho jata tha.
- **Solution:**
  - `kitchen-store.tsx` mein `localKey` aur `orderId` fields add kiye aur `activeList` dedupe dono `ticketNo` **aur** `orderId` par kiya.
  - `removeLocalTicket(localKey)` add kiya.
  - `use-order-actions.ts` mein optimistic ticket ko server resolve hone ya non-network error aane par remove kiya.
- **Reason:** Display ticket number server assign karta hai (match fail ho sakta hai). `orderId` + `localKey` se exact identity reconcile hoti hai, isliye phantom ticket kabhi duplicate nahi hota.

#### 4. Decimal Money Inputs ×100 Bug (`499.50` → `Rs 49,950`)
- **Issue:** Money inputs `.replace(/[^\d]/g, "")` use karte thay — `499.50` type karne se dot strip ho kar `49950` save ho jata tha.
- **Solution:** `src/lib/format.ts` mein centralized helpers banaye:
  - `cleanMoneyInput(raw, maxIntDigits = 9)` — digits + single decimal (max 2 decimals) allow karta hai.
  - `parseMoney(raw)` — commas clean karke float parse karta hai aur `Math.round()` se integer rupee return karta hai (`"499.50"` → `500`, `"499.49"` → `499`, `"1,250.00"` → `1250`, `"abc"` → `0`).
  - Saare 10 money-input components mein `inputMode="decimal"` aur focus/draft state ke sath wired kiya.
- **Reason:** Har component mein alag regex likhne se inconsistency hoti thi. Ek shared helper se decimal rounding, comma paste, aur invalid text handling pooray app mein consistent ho gayi.

#### 5. Duplicate Staff PINs Allowed (`409 PIN_IN_USE` Missing)
- **Issue:** Doosre staff member ko manager ka PIN (`1234`) assign ho jata tha; PIN-only login senior role ko sign-in kar deta tha.
- **Solution:** `src/server/services/staff.ts` mein `isPinTaken`, `assertPinUnique` (throws `409 PIN_IN_USE`), aur `generateUniquePin` (20 attempts) add kiye — teeno paths (create staff, manager reset PIN, self-service change PIN) mein lagaye.
- **Reason:** Async `scrypt` verification ko SQLite synchronous transaction ke **bahar** rakhna zaroori hai (`better-sqlite3` sync rule). Unique check se PIN-only login unambiguous aur secure ho jata hai.

---

### P1 — High-Priority Bugs

#### 6. DB Path Relative to `cwd` (Data Loss on Different Start Dir)
- **Issue:** Alag working directory se server start karo to naya empty `data/pos.db` ban jata tha.
- **Solution:** `src/server/db/index.ts` mein `resolveProjectRoot()` (`fileURLToPath(import.meta.url)` se max 10 parents upar walk karke `package.json` + `drizzle` dhundta hai; fallback `process.cwd()`). Non-test startup par `[pos-db] SQLite database: <path>` log aur fresh empty DB par warning.
- **Reason:** Server chahe kisi bhi directory se run ho, same DB resolve hota hai. Note: production deployment mein phir bhi `DB_PATH` env var pin karna best practice hai.

#### 7. Client-Only Happy Hour & `DISH_DEAL` Pricing Mismatch
- **Issue:** UI discount wala price dikhata tha (`Rs 590`) lekin server full price (`Rs 650`) charge karta tha.
- **Solution:**
  - `src/lib/dish-media.ts` mein client-only `DISH_DEAL = {}` clear kiya.
  - `src/lib/settings.ts` mein timezone-aware pure helper `isHappyHourActive(cfg, nowMs)` (`Asia/Karachi`) export kiya aur `use-settings.ts` se delegate kiya.
  - `src/server/services/orders.ts` (`resolveOrderLines`) mein server-side Happy Hour discount lagaya (`Happy hour −${happyPct}%` detail).
- **Reason:** Displayed price aur charged price ka alag calculation trust bug hai. Single server-side source of truth se UI aur SQLite billing 100% match karti hai.

#### 8. Split-Tender Payment Loss in Bills
- **Issue:** Multi-tender split (e.g. Cash + Card) mein sirf pehla leg save hota tha; baqi silently lost ho jate thay.
- **Solution:**
  - `src/lib/validators/payments.ts` mein `splitPaymentLegSchema` aur `payments` array (`1–12` legs) add kiya (`.refine` requires `method` or `payments`).
  - `src/server/services/orders.ts` (`payAndCloseOrderTx`) mein multi-leg atomic insert, exact total check (`400 PAYMENT_TOTAL_MISMATCH`), Cash `tendered >= leg.amount` check, aur cumulative Account credit-limit validation lagayi.
  - `src/lib/bills-data.ts` `payKindOf()` update kiya taake reduced card/wallet tax sirf tab apply ho jab har non-voucher leg Card/JazzCash/Easypaisa ho.
- **Reason:** Financial integrity ke liye zaroori hai ke har tender leg ek atomic SQLite transaction mein record ho aur exact due total match kare.

#### 9. Settings Save Swallowed Errors & Missing Email Validation
- **Issue:** Invalid email (`not-an-email`) ya empty name par server reject karta tha lekin UI `"Settings saved"` toast dikha deta tha.
- **Solution:**
  - `src/lib/validators/settings.ts` mein `email` regex validation add ki (`""` ya valid email).
  - `src/lib/settings.ts` mein `saveSettingsAsync(s)` add kiya jo pehle `PATCH /api/settings` (+ branch PATCH) await karta hai aur sirf server accept karne ke baad local cache update karta hai.
  - `src/components/settings/settings-screen.tsx` mein `saving` state aur failure par `"Settings not saved"` error toast lagaya.
- **Reason:** Optimistic save settings ke liye dangerous hai kyunke user ko lagta hai change save ho gaya jabke DB mein purani value rehti hai.

#### 10. Fake Backup Button, Fake PRA QR & Fake Sign-Out-All
- **Issue:** Settings backup sirf toast dikhata tha, receipt QR fake decorative SVG tha, aur sign-out-all UI control dummy tha.
- **Solution:**
  - `payment-modal.tsx`: Fake `InvoiceQr` / `qrCells` SVG hataya aur honest note `"Local receipt · {authority} e-invoicing not connected"` dikhaya; `DEFAULT_SETTINGS.connected.pra = false`.
  - `settings-pages.tsx`: `"Back up now"` ko real `POST /api/system/backup` aur `"Last backup"` ko `GET /api/system/health` se wire kiya; PRA aur connect rows ko honest `"Not integrated"` label diya.
  - `src/app/api/auth/logout/route.ts` + `settings-sections.tsx`: `{ all: true }` par manager-only branch session revocation (`ne(sessions.tokenHash, auth.tokenHash)`) + `auth_logout_all` audit log.
- **Reason:** POS software mein jhooti confirmation (fake success / fake fiscal QR) legal aur operational risk hai. Real APIs wire karni chahiyein aur jo integrated nahi usko clearly batana chahiye.

#### 11. Category Create Disappearing After Refetch
- **Issue:** Nayi category add karo to refetch/hydration usay tabs/picker se mita deta tha.
- **Solution:** `src/lib/menu-sections.ts` mein `pendingCustom` `Map` banaya jo `hydrateSectionsFromServer` ke dauran survive karta hai, aur POST fail hone par rollback + error toast dikhata hai.
- **Reason:** In-flight custom section create ko stale GET refetch se overwrite hone se bachata hai.

#### 12. Send → Pay Race Condition
- **Issue:** Send dabane ke foran baad Pay dabao to doosra duplicate order ban jata tha aur pehla orphan reh jata tha.
- **Solution:** `pos-store.tsx` mein `syncMapRef` (`registerSync` / `awaitSync`) add kiya, `use-order-actions.ts` mein create & send-round promises register kiye, aur `payment-modal.tsx` payment se pehle `await awaitSync(order.number)` karta hai.
- **Reason:** Async network calls ko serialize karne se duplicate orders aur orphaned KOTs band ho jate hain.

#### 13. Mock / Demo Data in Live Paths & UX Honesty
- **Issue:** Overview riders demo loop thay, notifications mein 8 fake alerts thay, KDS mein zero count par fake `+12.4%` deltas thay, aur reports mein dead filters thay.
- **Solution:**
  - `order-pipeline.tsx`: `DEMO_CUSTOMERS`, `ROAD_BEFORE`, `DELIVERED_BEFORE`, `onTheRoad` hataye; `useOverviewReport().data?.liveCounts` use kiya.
  - `ops-insights.tsx`: `!lead` guard, deduped ticks, aur `"Net sales · ex. tax"` label.
  - `notifications-menu.tsx`: 8 fake `HISTORY` items hataye; real kitchen alerts + `overview.data?.alerts` (out-of-stock, low-stock, pending expenses, pending QR orders).
  - `kds-screen.tsx`: Fake deltas hataye, `c.hint` dikhaya, aur empty state mein loading / error+Retry / idle differentiate kiya.
  - `report-filters.tsx` + `reports-screen.tsx`: `liveOnly` prop se unwired filters hide kiye.
  - `pending-approvals.tsx` + `expense-side.tsx`: `"Approve & pay"` button aur `"scheduled reminders"` subtitle clear kiye.
- **Reason:** Live data ke sath fake demo data mix hone se staff numbers par bharosa kho deta hai.

---

### P2 — Security, Reliability & Quality Bugs

#### 14. PIN-Only Brute-Force Bypass (`x-forwarded-for` Spoofing)
- **Issue:** Rotating spoofed `x-forwarded-for` headers se PIN-only rate limit bypass ho jata tha.
- **Solution:** `src/server/auth/rate-limit.ts` mein `getClientIp()` sirf tab proxy headers trust karta hai jab `TRUST_PROXY === "true"` (ya test env), warna `"lan-local"`. Global `PIN_ONLY_GLOBAL_LIMIT = 15` bucket add kiya aur `login/route.ts` se `pinOnly: true` pass kiya.
- **Reason:** Directly exposed server par 4-digit PIN brute-force rokta hai, bina explicit `memberId` login wale dusre staff ko lockout kiye.

#### 15. `securityConfig` Privilege Escalation Gate
- **Issue:** Koi bhi role jiske paas `staff` permission ho, `securityConfig` / `rolePerms` edit kar sakta tha.
- **Solution:** `src/app/api/settings/route.ts` mein `patch.securityConfig !== undefined` sirf `manager` role ke liye allow kiya (`403 FORBIDDEN` baqi sab ke liye). Saath hi `src/lib/settings.ts` mein `SECURITY_KEYS` diff check lagaya taake non-manager jab non-security settings save kare to `securityConfig` payload mein na jaye aur spurious `403` na aaye.
- **Reason:** Least-privilege RBAC + smooth UX for delegated managers/supervisors.

#### 16. Unauthenticated `/api/system/health` Info Leak
- **Issue:** Anonymous caller ko `lanUrl`, `latestFile`, aur `lastRun.filename` dikh rahe thay.
- **Solution:** `src/app/api/system/health/route.ts` mein session resolve karke sirf authenticated callers ko `lanUrl`, `latestFile`, aur `lastRun.filename` bheje.
- **Reason:** Basic health status monitoring ke liye khula rehta hai, magar internal network URL aur backup filenames leak nahi hote.

#### 17. Payroll Open Punches & `daysWorked` Count
- **Issue:** Mid-shift open punches (`clockOut IS NULL`) ko `"now"` tak pay karke dikha deta tha, aur `daysWorked` punches count karta tha.
- **Solution:** `src/server/services/staff.ts` (`getPayrollReport`) mein `isNotNull(attendancePunches.clockOut)` lagaya aur `new Set(memberPunches.map((p) => p.businessDate)).size` se distinct business dates count kiye.
- **Reason:** Payroll sirf finalized completed shifts ka accurate total aur distinct worked days dikhaye.

#### 18. Duplicate React Key `'0'` Warning & Guest QR Timeouts
- **Issue:** Chart ke saare values `0` hone par `story-report.tsx` mein `1e-6` ticks round hokar duplicate `'0'` keys banate thay. Guest QR slow fetch par infinite spinner tha aur offline/broken photos par blank card tha.
- **Solution:**
  - `story-report.tsx`: `hi = Math.max(fmt === "pct" ? 1 : 10, ...vals)` aur `ticks = [...new Set(rawTicks)]`.
  - `guest-app.tsx`: `guestFetch` mein 10s `AbortController` timeout + `onError` image fallbacks.
  - `qr-menu-screen.tsx`: `!link && status === "offline"` par clear offline message.
- **Reason:** React key collisions rows drop kar sakti hain, aur mobile QR menus ke liye timeout + fallback essential hai.

---

## 3. Extra Real Bugs Jo Muse Ne Miss Kiye (Caught & Fixed)

| # | Bug | Fix & Reason |
|---|---|---|
| 1 | **Round-2 direct pay skipped `/send-round`:** `payment-modal.tsx` mein agar `order.serverId` pehle se mojood hota tha to naye unsent items `/send-round` call kiye baghair seedha `/pay` ho jate thay — SQLite & KDS se round-2 items drop! | `payment-modal.tsx` ab existing `serverId` hone par unsent lines check karke pehle `POST /api/orders/:id/send-round` call karta hai, phir `/pay`. |
| 2 | **Bills store fake fallbacks & optimistic settle/void:** `bills-store.tsx` 0 closed bills hone par fake `CLOSED_TODAY` aur occupied tables par fake `OPEN_TABS` dikhata tha, aur `409 SHIFT_REQUIRED` fail hone par bhi bill close / table free kar deta tha. | `isServerBacked` flag + real `openBills` from `/api/bills`; `settle` aur `voidOpen` ab `async` hain aur server confirmation ke baad hi local state/table update karte hain. |
| 3 | **`/bills` Card/wallet 16% vs 5% tax mismatch:** `PayPanel` (`bill-detail.tsx`) aur `SplitDialog` (`bill-dialogs.tsx`) default 16% cash-tax total bhejte thay jabke `payAndCloseOrderTx` Card/JazzCash/Easypaisa-only payments par 5% tax recalculates karta hai → `400 PAYMENT_TOTAL_MISMATCH`! | `PayPanel` aur `SplitDialog` ab selected method ke `payKind` se exact `due` calculate karte hain; `bills-store.tsx` single-tender payment ko `{ method, tendered?, discountPct }` ke taur par bhejta hai (server authoritative `due`); `recordSale` actual collected sum record karta hai; receipt tax label dynamic `t.taxPct` ho gaya. |
| 4 | **24 unsynced operational `prefs` fields in `settings.ts`:** `mergeServerIntoSettings` & `toServerSettingsPatch` mein 24 fields missing thay (`happyHour*`, `autoFreeTable`, `drawerKick`, `trackStock`, `auto86`, `discountPresets`, `orderTypes`, `quickCash`, `tips`, `splitBill`, `holdOrders`, `minDelivery`, `tableService`, `guestsRequired`, `promoCodes`, `autoBackup`, `backupTime`, waghera). | Dono directions mein saare 24 fields sync kiye taake Settings aur server backend ek hi config dekhein. |
| 5 | **Hardcoded `cashier: "Ali"`:** `use-order-actions.ts` aur `bills-store.tsx` mein logged-in staff ki jagah hardcoded `"Ali"` ja raha tha. | `session?.member?.name ?? CASHIER` se replace kiya. |
| 6 | **Lint / React Compiler purity issues:** Unused `GuestAvatar` import (`booking-dialog.tsx`), misplaced `eslint-disable-next-line` (`login-screen.tsx`), aur `Date.now()` purity lint error (`add-expense-sheet.tsx`). | Unused import remove, directive direct `<img>` par shift, aur `resolveExpenseAt()` module-level helper extract kiya. |
| 7 | **Manager-approved discounts (`> discountMax`) failing at payment (`403 APPROVAL_REQUIRED`):** `CartPanel` aur `DiscountDialog` sirf `approveIf()` chala kar token discard kar dete thay. | `pos-store.tsx` mein stable `draftId`, `serverDiscountPct`, `discountApproval` add kiye; `CartPanel`, `use-order-actions.ts`, `PaymentModal`, aur `bills-store.tsx` (`applyDiscount`) scoped `X-Approval-Token` ke sath `PATCH /api/orders/:id/discount` ya `/pay` call karte hain. |
| 8 | **`PaymentModal` retry hazard on failed `/pay`:** Direct `/api/orders` ya `/send-round` ke baad `/pay` fail hota tha to `order.serverId` / `sentQty` update nahi hotay thay — retry par duplicate order ya double round-2 items. | `/api/orders` aur `/send-round` resolve hotay hi `/pay` se pehle `markSent` + `bindServer` dispatch aur `["orders", "open"]`, `["kitchen", "tickets"]`, `["tables"]` invalidate kiye. |
| 9 | **`/bills` `EditOrderDialog` client-only tha:** Item add/remove sirf local React state update karta tha — split pay `400 PAYMENT_TOTAL_MISMATCH` aur single pay stale total charge karta tha. | `BillLine` par `serverLineId` carry kiya; `EditOrderDialog` Phase-1 mein saare void approval tokens collect karta hai, Phase-2 mein `PATCH /api/orders/:id/lines/:lineId`, Phase-3 mein `POST /api/orders/:id/send-round` call karta hai, Happy Hour pricing match karta hai, aur `saveEdit(key, undefined, change)` se history rakh kar SQLite totals dikhata hai. |
| 10 | **Double Manager-PIN prompts & optimistic `RefundDialog`:** `RefundDialog` aur `VoidDialog` pehle `approveIf()` aur phir `askManagerToken()` prompt karte thay, aur `refund()` fire-and-forget tha. | `refund()` aur `voidOpen()` ko single authoritative approval point banaya; `refund()` ko `async Promise<boolean>` banaya, `RefundDialog` aur `CancelOrderDialog` server confirmation await karte hain (`skipServer` guard double void avoid karta hai). |
| 11 | **`ManualItemDialog` decimal input bug:** `inputMode="numeric"` aur `.replace(/[^\d.]/g, "")` multiple dots allow karta tha (`NaN`). | `cleanMoneyInput`, `parseMoney`, aur `inputMode="decimal"` wire kiya. |

---

## 4. Kin Files Mein Kya Change Hua (Complete File Map)

### Server / API Routes
| File | Diff | Kya Change Hua |
|---|---|---|
| [src/app/api/auth/login/route.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/api/auth/login/route.ts) | `+2 / -2` | `!body.memberId` branch mein `checkPinRateLimit` aur `recordPinFailure` ko `pinOnly: true` pass kiya. |
| [src/app/api/auth/logout/route.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/api/auth/logout/route.ts) | `+43` | `async` POST banaya; `{ all: true }` par manager-only branch session revocation + `auth_logout_all` audit log. |
| [src/app/api/settings/route.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/api/settings/route.ts) | `+9` | `patch.securityConfig !== undefined` non-managers ke liye `403 FORBIDDEN`. |
| [src/app/api/system/health/route.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/api/system/health/route.ts) | `+11` | Anonymous callers se `lanUrl`, `latestFile`, aur `lastRun.filename` redact kiye. |

### Server Services, Auth & DB
| File | Diff | Kya Change Hua |
|---|---|---|
| [src/server/auth/rate-limit.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/auth/rate-limit.ts) | `+62` | `PIN_ONLY_GLOBAL_LIMIT = 15` bucket, conditional `TRUST_PROXY` IP resolution, `pinOnly` support & reset. |
| [src/server/db/index.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/db/index.ts) | `+34` | `resolveProjectRoot()` via `import.meta.url`, startup `[pos-db]` log, fresh empty DB warning. |
| [src/server/services/orders.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/services/orders.ts) | `+210` | Server-side Happy Hour discount in `resolveOrderLines`; atomic multi-tender `input.payments` in `payAndCloseOrderTx`. |
| [src/server/services/staff.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/services/staff.ts) | `+68` | `isPinTaken`, `assertPinUnique` (`409 PIN_IN_USE`), `generateUniquePin`; payroll mein open punches exclude & distinct `businessDate` `daysWorked`. |

### Shared Lib & Validators
| File | Diff | Kya Change Hua |
|---|---|---|
| [src/lib/format.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/format.ts) | `+18` | `cleanMoneyInput()` aur `parseMoney()` shared helpers add kiye. |
| [src/lib/api-client.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/api-client.ts) | `+66` | Default `15_000` ms `AbortController` timeout + external signal forwarding & cleanup. |
| [src/lib/session.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/session.ts) | `+22` | `fetchWithTimeout(..., 8_000)` applied in `refreshSession()` and `loginWithPin()`. |
| [src/lib/settings.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/settings.ts) | `+170` | `connected.pra = false`, `isHappyHourActive()`, 24 `prefs` fields two-way sync, `saveSettingsAsync()`, `SECURITY_KEYS` conditional patch, removed `\|\| "Spice Route"` fallback. |
| [src/lib/use-settings.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/use-settings.ts) | `+10` | `happyHourNow()` ko `isHappyHourActive()` par delegate kiya. |
| [src/lib/bills-data.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/bills-data.ts) | `+13` | `payKindOf()` checks every non-voucher leg before granting reduced card/wallet tax; `BillLine.serverLineId` added for server-backed line edits. |
| [src/lib/dish-media.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/dish-media.ts) | `+11` | Client-only `DISH_DEAL = {}` clear kiya. |
| [src/lib/menu-sections.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/menu-sections.ts) | `+29` | `pendingCustom` Map hydration ke dauran survive karta hai + error par rollback & toast. |
| [src/lib/validators/payments.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/validators/payments.ts) | `+25` | `splitPaymentLegSchema` + `payments` array (1–12 legs) + `.refine`. |
| [src/lib/validators/settings.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/validators/settings.ts) | `+7` | `email` regex validation (`""` allowed ya valid email). |

### UI Components — Auth, POS, Terminal, KDS & Bills
| File | Diff | Kya Change Hua |
|---|---|---|
| [src/components/login/login-gate.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/login/login-gate.tsx) | `+13` | Blank wall ki jagah `role="status" aria-live="polite"` spinner + `"Connecting to POS server…"`. |
| [src/components/login/login-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/login/login-screen.tsx) | `+122` | 8s roster fetch timeout, `rosterError` + retry buttons, `onError` avatar/room fallbacks, `eslint-disable-next-line` placed directly on `<img>`. |
| [src/components/pos/pos-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/pos/pos-store.tsx) | `+188` | `FIRST_ORDER_NO = 1053`, `/api/orders/open` rehydration (`hydrateOpen`), `syncMapRef` (`registerSync` / `awaitSync`), plus `draftId`, `serverDiscountPct`, and `discountApproval` fields. |
| [src/components/pos/use-order-actions.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/pos/use-order-actions.ts) | `+102` | `localKey` + `orderId` ticket tracking, `removeLocalTicket`, `registerSync`, `send-round` line ID binding, `draftId` create + pending discount persistence via `PATCH /api/orders/:id/discount`, active cashier name. |
| [src/components/terminal/payment-modal.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/terminal/payment-modal.tsx) | `+140` | `awaitSync` before pay, retry-safe `markSent` + `bindServer` right after `/api/orders` or `/send-round`, scoped `X-Approval-Token` on `/pay`, fake PRA QR removed, `cleanMoneyInput`/`parseMoney`, honest split-bill label. |
| [src/components/dashboard/kitchen-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/kitchen-store.tsx) | `+32` | `localKey`/`orderId` dedupe, `removeLocalTicket`, exposed `isLoading`, `isError`, `refetch`. |
| [src/components/kitchen/kds-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/kds-screen.tsx) | `+55` | Fake `%` deltas removed (`c.hint`), empty state distinguishes loading / error+Retry / idle. |
| [src/components/bills/bills-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/bills/bills-store.tsx) | `+480` | `openBills` & `isServerBacked`, `serverLineId` mapping, fake `CLOSED_TODAY`/`OPEN_TABS` fallback removed, `applyDiscount`, async `settle` (with discount approval token), single-prompt `voidOpen` (`skipServer`), async `Promise<boolean>` `refund`, actual collected sum in `recordSale`, active cashier name. |
| [src/components/bills/bill-detail.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/bills/bill-detail.tsx) | `+42` | Async `PayPanel` + `submitting`, `cleanMoneyInput`/`parseMoney`, `payKind`-aware `due`, dynamic `t.taxPct` label + reduced-tax hint. |
| [src/components/bills/bill-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/bills/bill-dialogs.tsx) | `+99` | Async `SplitDialog`, `DiscountDialog` (`applyDiscount`), `RefundDialog` (awaits server `refund`), and `VoidDialog` (single PIN prompt via `voidOpen`); `payKind`-aware `due` in `SplitDialog`, `cleanMoneyInput`/`parseMoney` in `DiscountDialog`/`RefundDialog`. |
| [src/components/bills/edit-order-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/bills/edit-order-dialog.tsx) | `+154` | Server-backed line reductions (`PATCH /api/orders/:id/lines/:lineId` with pre-collected void tokens) + additions (`POST /api/orders/:id/send-round`), Happy Hour pricing parity, history-only local edit. |
| [src/components/terminal/cart-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/terminal/cart-panel.tsx) | `+69` | `giveDiscount` persists via `PATCH /api/orders/:id/discount` with scoped approval token or stores `draftId`-bound approval token for unsent drafts. |
| [src/components/terminal/manual-item-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/terminal/manual-item-dialog.tsx) | `+6` | Switched to `inputMode="decimal"`, `cleanMoneyInput`, and `parseMoney`. |
| [src/components/terminal/cancel-order-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/terminal/cancel-order-dialog.tsx) | `+10` | Awaits `voidOpen` (with `skipServer` when `/cancel` already ran) and awaits `refund` before closing. |

### UI Components — Money Inputs, Settings, Overview, Reports, Expenses, QR & Staff
| File | Diff | Kya Change Hua |
|---|---|---|
| [src/components/items/add-item-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/items/add-item-screen.tsx) | `+24` | `Money` field decimal draft + `cleanMoneyInput`/`parseMoney`. |
| [src/components/items/deal-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/items/deal-screen.tsx) | `+23` | `priceFocused`/`priceDraft` + `cleanMoneyInput`/`parseMoney`. |
| [src/components/menu/item-editor.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/menu/item-editor.tsx) | `+58` | `MoneyInput` helper for price, variants, cost. |
| [src/components/expenses/add-expense-sheet.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/add-expense-sheet.tsx) | `+33` | Decimal money draft on `amount`/`paidNow`; extracted `resolveExpenseAt()` for `react-hooks/purity`. |
| [src/components/expenses/expense-detail-sheet.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expense-detail-sheet.tsx) | `+13` | `give` field decimal draft + `cleanMoneyInput`/`parseMoney`. |
| [src/components/expenses/vendor-dues.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/vendor-dues.tsx) | `+13` | `give` field decimal draft + `cleanMoneyInput`/`parseMoney`. |
| [src/components/expenses/pending-approvals.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/pending-approvals.tsx) | `+4` | Shows `payLabel(r)` and relabeled button `"Approve & pay"`. |
| [src/components/expenses/expense-side.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expense-side.tsx) | `+2` | Subtitle changed from `"next 7 days"` to `"scheduled reminders"`. |
| [src/components/staff/member-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/staff/member-dialog.tsx) | `+7` | `sm-rate` input switched to `inputMode="decimal"`, `cleanMoneyInput`, `parseMoney`. |
| [src/components/settings/settings-bits.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/settings/settings-bits.tsx) | `+23` | `NumField` focus/draft + `cleanMoneyInput`/`parseMoney`. |
| [src/components/settings/settings-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/settings/settings-screen.tsx) | `+28` | Wired `saveSettingsAsync`, `saving` state, error toast on server rejection. |
| [src/components/settings/settings-pages.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/settings/settings-pages.tsx) | `+92` | Honest `"Not integrated"` PRA/connect rows; real `GET /api/system/health` + `POST /api/system/backup` wired. |
| [src/components/settings/settings-sections.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/settings/settings-sections.tsx) | `+33` | `"Sign out all"` wired to `POST /api/auth/logout` `{ all: true }`. |
| [src/components/overview/order-pipeline.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/order-pipeline.tsx) | `+62` | Removed demo riders/history; switched to `useOverviewReport().data?.liveCounts`. |
| [src/components/overview/ops-insights.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/ops-insights.tsx) | `+8` | `!lead` guard, deduped ticks, `"Net sales · ex. tax"` label. |
| [src/components/dashboard/notifications-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/notifications-menu.tsx) | `+69` | Removed 8 fake history items; live kitchen + `overview.data?.alerts`. |
| [src/components/reports/story-report.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/reports/story-report.tsx) | `+7` | Fixed zero-value tick rounding collision (duplicate React key `'0'`). |
| [src/components/reports/report-filters.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/reports/report-filters.tsx) | `+51` | Added `liveOnly` prop hiding unwired filter menus. |
| [src/components/reports/reports-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/reports/reports-screen.tsx) | `+1` | Passed `liveOnly` to `FilterBar`. |
| [src/components/qr/guest-app.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/qr/guest-app.tsx) | `+31` | 10s `AbortController` timeout in `guestFetch` + `onError` image fallbacks. |
| [src/components/qr/qr-menu-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/qr/qr-menu-screen.tsx) | `+4` | Clear offline error text when `!link && status === "offline"`. |
| [src/components/reservations/booking-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/reservations/booking-dialog.tsx) | `+2` | Removed unused `GuestAvatar` import (ESLint warning fix). |

### New Regression Test Suite
| File | Diff | Kya Cover Karta Hai (11 Tests) |
|---|---|---|
| [tests/audit-fixes.test.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/tests/audit-fixes.test.ts) | `+774` | (1) `parseMoney`/`cleanMoneyInput`, (2) duplicate PIN `409 PIN_IN_USE` on create/mgr-reset/self-change, (3) global PIN-only `429` across rotating IPs without blocking `memberId` login, (4) settings email/name/`securityConfig` gates, (5) anonymous health redaction, (6) manager `{ all: true }` logout revocation, (7) empty `DISH_DEAL` + deterministic server Happy Hour, (8) atomic multi-tender split pay + `400 PAYMENT_TOTAL_MISMATCH`, (9) payroll open-punch exclusion & distinct `businessDate` `daysWorked`, (10) cashier `>20%` discount with manager approval token via `PATCH /discount` and pre-assigned `draftId` direct `/pay`, (11) open-bill edit via line void + `send-round` settled cleanly by multi-tender split pay. |

---

## 5. Jo Issues Change Nahi Kiye (By-Design / Out-of-Scope)

1. **Public `GET /api/auth/staff-list`:** Required by `tests/slice-02-auth-rbac.test.ts` for login picker UX; sensitive fields (`pinHash`, `phone`, `hourlyRate`) exposed nahi hotay.
2. **Recurring expense templates (`GET /api/expenses/upcoming`) & bank-expense soft-delete:** Required by `tests/slice-09-expenses.test.ts`.
3. **Session 1–3 count mismatches (reservations/stock/tables):** Pre-slices-09–12 build ka artifact; current API aggregates cross-check clean.
4. **v1 explicit exclusions / v2 roadmap:** Cold-offline Service Worker (`plan/03-ARCHITECTURE-AND-OFFLINE.md` explicitly excludes it in v1), live FBR/PRA API, WhatsApp integration, loyalty earn/redeem, rider dispatch/COD, course firing, auto-86, food-cost %, aur activity-log UI screen.

---

## 6. Final Verification Output

Command: `npm run typecheck && npm run lint && npm test && npm run build`

- **`tsc --noEmit`:** `0` errors
- **`eslint src`:** `0` errors, `0` warnings
- **`vitest run`:** **13/13 test files passed · 69/69 tests passed** (58 existing + 11 new in `tests/audit-fixes.test.ts`, `61.86s`)
- **`next build`:** Next.js `16.4.6` (Turbopack) compiled in `17.3s`, TypeScript passed, `69/69` static pages generated cleanly

---

## 7. Git Commits (`main`, local — not yet pushed)

| Commit | Message |
|---|---|
| `b93cbf5` | `fix(auth,security): harden PIN uniqueness, rate limiting, logout-all, and health redaction` |
| `bb87a8f` | `fix(db): resolve SQLite path from project root and log startup DB status` |
| `6f20e95` | `fix(orders,pricing): add server happy hour, atomic split-tender pay, and payment validators` |
| `21a2061` | `fix(lib): add money helpers, fetch timeouts, settings sync, and pending categories` |
| `47ee75c` | `fix(login,qr): add connection timeouts, retry UI, and image fallbacks` |
| `20fbc19` | `fix(pos,kitchen): rehydrate open orders, dedupe KOTs, and make payment/discount sync safe` |
| `cf45974` | `fix(bills): sync server open bills, tax rates, line edits, refunds, and single PIN approvals` |
| `cd898d4` | `fix(ui): parse decimal money inputs across items, menu, expenses, staff, and settings` |
| `009e0fd` | `fix(settings,overview,reports): wire real backup/logout-all and remove demo fallbacks` |
| `55919b4` | `test(audit): add regression suite for all audit and review fixes` |
| `2f3d6e5` | `docs(audit): add issue audit and complete fixes report` |
| `d84f891` | `chore(agents): add project UI/design skill collections and update AGENTS.md` |
