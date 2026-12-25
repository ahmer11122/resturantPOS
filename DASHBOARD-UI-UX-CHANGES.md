# Dashboard — UI/UX Overhaul, Hardcoded Data Removal & Verification Report

> **Scope:** Dashboard (`/`), Live orders pass rail & KOT tickets, shared UI primitives, chrome & scroll rail, global motion/platform layer, and live SQLite wiring for `Avg prep` and `Upcoming expenses`.  
> **Skills Applied:** All applicable skills in `.agents/skills/emil-kowalski/` (see full 23-skill attribution table below).

| Gate | Status | Result |
| --- | --- | --- |
| TypeScript (`npm run typecheck`) | PASS | `0` errors |
| ESLint (`npm run lint`) | PASS | `0` errors, `0` warnings |
| Unit & integration tests (`npm test`) | PASS | `14/14` files, `79/79` tests (`48.68s`) |
| Production build (`npm run build`) | PASS | Next.js `16.4.6` Turbopack (`9.0s` compile, `23.0s` TypeScript, `69/69` static pages in `1777ms`) |
| Runtime Playwright / browser audit | NOT RUN | User explicitly requested no Playwright; Chrome DevTools remote debugging had no active `DevToolsActivePort` on this machine |

---

## Executive Summary

The Dashboard screen (`/`), its shared UI primitives, global motion/platform tokens, and live data plumbing were upgraded in three coordinated passes:

1. **Live orders top shadow fix & pass rail redesign:** Removed the dark grey chrome `RAIL`, the dark top shadow gradient baked into `PAPER`, and the muddy `drop-shadow` under thermal tickets. Replaced them with a clean warm-stone anodized rail, soft two-layer `PAPER_SHADOW`, a `2.5px` status accent bar on each ticket, GPU-composited `scaleX` progress bar, compact `formatTicketTime` (`2d 13h` / `4h 12m` / `14:22`) with exact tooltip readout, stable ticket keys with `AnimatePresence mode="popLayout"`, and interactive bottom filter pills (`Running late`, `Waiting at the pass`).
2. **Full Dashboard micro-interaction, motion & platform overhaul:** Added global easing tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`), mobile-native & accessibility media queries (`prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast`, coarse-pointer `16px` input guard), fixed the `!pl-4!shadow-[...]` typo in `sonner.tsx`, made tooltips skip animation on instant-open, fixed `pointer-events-none` on closed overlays, eliminated every `transition-all` in shared primitives, unified `<SegmentedControl>` with a critically damped `layoutId` pill, removed unnecessary KPI mount stagger, converted `ScrollRail` and `TopVendors` bars to zero-rerender / GPU-composited transforms, and replaced hydration `return null` holes with reserved skeleton shells.
3. **Hardcoded data audit & real SQLite DB wiring:** Removed fabricated `BASELINE_PREP` (`11 min` fake average prep time), replaced the hardcoded `RECURRING` / `upcomingBills()` demo reminder generator in `src/server/services/expenses.ts` with a real SQLite query deriving upcoming bills from open credit balances (`dueBy`) and recurring expense series (`isRecurring = 1`), removed hardcoded `98%` on-time rate and `onTheRoad` rider count, replaced the `"Gulberg"` fallback branch label, and added an accessible `aria-label` on the mobile header cart link.

---

## Root Cause & Fix: Live Orders Top Black Shadow Bar

### Root Cause
In the original screenshot, the harsh dark horizontal band sitting over the top of every KOT ticket in **Live orders** came from three stacked styles in [kot-paper.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/kot-paper.ts) and [order-pipeline.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/order-pipeline.tsx):
1. `RAIL` drew a thick `24px` (`h-6`) metallic dark-grey gradient bar (`#f4f4f5 -> #d4d4d8 -> #a1a1aa -> #e4e4e7`) with a heavy `shadow-[0_6px_10px_-6px_rgba(0,0,0,0.45)]` and a dark `after:bg-black/20` inner slit.
2. `PAPER` painted a `22px` downward black gradient (`linear-gradient(180deg, rgba(0,0,0,.07), rgba(0,0,0,0) 22px)`) directly on top of the receipt paper, compounded by `-mt-3` tucking the ticket up beneath the rail.
3. Ticket wrappers used a muddy `drop-shadow-[0_10px_10px_rgba(28,25,23,0.18)]` that darkened ticket borders against the white card.

### Structural Fix
- **`PAPER` (`kot-paper.ts:8-15`):** Stripped the top black cast gradient completely; retained subtle tactile paper grain (`0.035` opacity) and the serrated bottom `conic-gradient` mask.
- **`PAPER_SHADOW` (`kot-paper.ts:18-19`):** Introduced a soft two-layer ambient shadow shared across Dashboard `Live orders` and KDS `TicketCard`.
- **`RAIL` (`kot-paper.ts:22-23`):** Replaced with a slim `14px` (`h-3.5`) architectural warm-stone anodized rail (`#fbf9f6 -> #f1ebe4 -> #e7dfd6`, hairline ring `#e4dcd3`, delicate `rgba(43,29,22,0.08)` shadow, soft center highlight).
- **`KEY` (`kot-paper.ts:26-27`):** Replaced `box-shadow` press-drop animation with GPU-composited `active:scale-[0.97]` (`150ms var(--ease-out)`).
- **`formatTicketTime` / `formatTicketTimeTitle` (`kot-paper.ts:30-50`):** Long elapsed timers (like `3699:14` on aged tickets) now render compactly (`2d 13h`, `4h 12m`, or `14:22` under an hour) with full human-readable elapsed time in the `title` tooltip.
- **`LiveOrders` (`order-pipeline.tsx`):** Added clean `-mt-1 pt-2` spacing under the rail, `2.5px` top edge status strip, GPU `scaleX` progress bar, stable `key={r.id}` with `AnimatePresence mode="popLayout"`, `SegmentedControl` channel tabs with live counts, interactive `Running late` / `Waiting at the pass` filter pills, edge scroll fade overlays, `overscroll-x-contain`, and fixed the dependency-less `useEffect` that recreated `ResizeObserver` every tick.

---

## Hardcoded Data Audit & Real SQLite DB Wiring

| Location | Hardcoded / Demo Value Removed | Real DB / Live Source Now Used |
| --- | --- | --- |
| [kitchen-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/kitchen-store.tsx#L155-L725) | `BASELINE_PREP = [11*60, 13*60, 9*60+30, 12*60]` inflated `Avg prep` to `11 min` with zero served tickets | Strictly computes average of `served.map((s) => s.prepSec).filter((s) => s > 0)`; returns `0` when none served and UI renders `—` |
| [expenses.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/services/expenses.ts#L714-L841) | `getUpcomingBranchBills()` called demo `upcomingBills()` returning 12 hardcoded Lahore bills (`Rent · Gulberg`, `Nayatel`, `WASA`, `Instagram ads`, etc.) | Queries real approved, non-deleted SQLite `expenses` rows for `branchId`: emits (1) unpaid/partially paid credit expenses with `dueBy` (`due-<expenseId>`) and (2) next monthly cycle of recurring expenses (`isRecurring = 1`) not yet recorded for that month/year |
| [expenses-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expenses-store.tsx#L387-L413) | `payBill()` always created a duplicate new expense even for unpaid credit bills | Detects `due-` prefix and calls `settle(expenseId, amount, "bank")` to pay down the existing SQLite credit row; keeps recurring cycle creation for recurring bills |
| [expense-side.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expense-side.tsx#L25-L95) | Copy read `"scheduled reminders"` / `"Nothing due this week"` and showed negative days (`in -2 days`) | Reads `"due & recurring"` / `"No upcoming bills due"`, explains real DB sources, and renders `${Math.abs(left)}d overdue` with red styling when `left < 0` |
| [order-pipeline.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/order-pipeline.tsx#L53-L130) | `OrderPipeline` hardcoded `<em>98%</em> on time` under Delivered | Computes real `onTimePct` from `served.filter((s) => s.prepSec <= lateAfter()).length / served.length`, or `"Closed today"` when none served |
| [ops-insights.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/ops-insights.tsx#L9-L29) | Unused `OnTheRoad` imported hardcoded `onTheRoad` demo array to add `+1` rider count | Removed `onTheRoad` import; computes `new Set(road.map((r) => r.rider)).size` from live `useOrderFlow()` |
| [dashboard-context.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/dashboard-context.tsx#L81) | Fallback branch name hardcoded `"Gulberg"` | Uses `serverBranch?.name ?? "Main branch"` |
| [slice-09-expenses.test.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/tests/slice-09-expenses.test.ts#L485-L607) | Test assumed hardcoded demo bills existed in empty DB | Verifies empty DB returns `[]`, creates real recurring + unpaid credit rows in SQLite, confirms both surface in `/api/expenses/upcoming`, then confirms paying/settling removes each |

> **Note:** Dead/legacy demo modules (`src/lib/overview-data.ts` legacy exports and `src/components/overview/overview-cards.tsx`) are not rendered by the active Dashboard (`OverviewScreen`). They were left intact only where `STATION_CAPACITY` / `ROUTE` helpers or existing test imports (`customerOf`) still reference them.

---

## UI/UX Changes (`Before | After | Why`)

| Area | Before | After | Why (Skill / Rule) | File & Line |
| --- | --- | --- | --- | --- |
| **Global motion tokens & a11y** | No easing tokens; no reduced-transparency / high-contrast / reduced-motion CSS overrides | Added `--ease-out`, `--ease-in-out`, `--ease-drawer`, `.hover-lift` under `(hover: hover) and (pointer: fine)`, `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast` | One shared curve family and full platform/a11y parity (*emil-design-eng*, *animate*, *apple-design*) | [globals.css](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/globals.css#L67-L73), [globals.css](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/globals.css#L191-L290) |
| **Mobile-native platform baseline** | Missing `viewportFit`, `interactiveWidget`, `overscroll-behavior`, `-webkit-tap-highlight-color`, `touch-action`, control `user-select`, and coarse `16px` input guard | Added full viewport metadata + matched `themeColor` (`#fdfbf9` / `#1d1a18`), `overscroll-behavior: none`, `touch-action: manipulation`, control-only `user-select: none`, and `16px` coarse inputs | Prevents iOS zoom, tap delay, sticky hovers, gray flashes, and pull-to-refresh hijack (*mobile-native*) | [layout.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/layout.tsx#L16-L22), [globals.css](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/globals.css#L191-L234) |
| **Global MotionConfig & tooltip delay** | No `<MotionConfig>`; `TooltipProvider delayDuration={120}` animated every tooltip hop | `<MotionConfig reducedMotion="user" transition={{ ease: [0.23,1,0.32,1], duration: 0.24 }}>`; `delayDuration={350} skipDelayDuration={250}` | Shared motion family + instant subsequent toolbar tooltips (*emil-design-eng*, *choreograph*, *apple-design*) | [app-providers.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/providers/app-providers.tsx#L104-L112), [layout.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/layout.tsx#L33) |
| **Sonner toast bug & badge polish** | `!pl-4!shadow-[...]` missing space broke padding & shadow; badge spun from `zoom-in-50 spin-in-[-30deg]` | Fixed `!pl-4 !shadow-[...]`; `fade-in-0 zoom-in-95` `200ms` badge; `visibleToasts={3}`; `motion-reduce` timer; tactile `:active` scale on buttons | Fixes real CSS bug, drops gimmicky spin/0.5 scale, respects reduced motion (*ask-sonner*, *emil-design-eng*) | [sonner.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/sonner.tsx#L25), [sonner.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/sonner.tsx#L49-L89) |
| **Tooltips, menus, dialogs & sheets** | Tooltips re-animated on instant-open; overlays kept accepting pointer events while exiting; `sheet` used `ease-in-out` | `tooltip` animates only `delayed-open` (`125ms`); `dropdown-menu`, `dialog`, `sheet` use explicit `var(--ease-out)` / `var(--ease-drawer)`, faster exits, and `pointer-events-none` when closed | Interruptible, trigger-anchored, click-through safe closing (*interrupt-ui*, *animate*, *emil-design-eng*) | [tooltip.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/tooltip.tsx#L44), [dropdown-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/dropdown-menu.tsx#L41), [dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/dialog.tsx#L39-L63), [sheet.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/sheet.tsx#L38-L65) |
| **Explicit transitions (no `transition-all`)** | `button`, `badge`, `tabs`, `toggle`, `switch` used `transition-all` | Replaced every `transition-all` with explicit properties (`150ms var(--ease-out)`); `button` uses `active:scale-[0.97]` | GPU-friendly explicit transitions and tactile press (*animation-performance*, *review-animations*) | [button.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/button.tsx#L7), [badge.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/badge.tsx#L7), [tabs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/tabs.tsx#L65), [toggle.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/toggle.tsx#L9), [switch.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/switch.tsx#L19) |
| **Reusable `SegmentedControl`** | Three separate static tab pills across `LiveOrders`, `SalesToday`, and `TopDishes` | Shared accessible `SegmentedControl` with isolated `LayoutGroup`, critically damped `layoutId` pill (`0.24s, bounce: 0`, instant on reduce), optional `tabular-nums` count, `active:scale-[0.97]` | Single cohesive tab interaction across Dashboard (*emil-design-eng*, *choreograph*) | [segmented-control.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/segmented-control.tsx) |
| **Live orders rail & KOT tickets** | Dark chrome `RAIL`, black top `PAPER` gradient, heavy drop-shadow, `3699:14` cramped timer, `key={id-stage}`, duplicate toast, dependency-less `useEffect` | Clean warm-stone anodized rail, `PAPER_SHADOW`, `2.5px` status accent bar, GPU `scaleX` bar, `formatTicketTime` + tooltip, `key={r.id}` + `popLayout`, edge fades, Undo-deduped toast, interactive summary pills, `ResizeObserver` dep fix | Eliminates harsh black shadow bar and makes Live orders smooth, readable, and forgiving (*emil-design-eng*, *choreograph*, *break-ui*, *ask-sonner*) | [kot-paper.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/kot-paper.ts), [order-pipeline.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/order-pipeline.tsx), [ticket-card.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/ticket-card.tsx) |
| **Dashboard shell & KPI stat cards** | `h-svh`, mount stagger on KPIs (`delay` 0..0.15s), raw unformatted `>= 1000` numbers, `transition-shadow` button | `h-dvh`, safe-area padding, `overscroll-y-contain`; removed KPI mount stagger (`remove-animations`); `fmt(value)` for `>= 1000`; unified `STAT_CARD` shadow + `active:scale-[0.985]` | Faster perceived load on daily surface, no shadow animation jank, phone viewport correctness (*mobile-native*, *remove-animations*, *break-ui*) | [overview-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/overview-screen.tsx#L27-L37), [stat-cards.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/stat-cards.tsx), [stat-card-style.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/stat-card-style.ts#L13-L20) |
| **`SalesToday` chart scrubbing & tooltip** | Layout `left`/`right` tooltip, redundant `setHover` calls per pixel, mouse-only hover, no `>=1M` axis format, unreserved KPI height | GPU `translate3d` tooltip with point delta %, guarded `setHover`, 1:1 pointer capture drag + keyboard `ArrowLeft`/`ArrowRight`, soft active halo ring, `M` y-axis formatting, `min-h-[42px]`, skeleton/empty state | Smooth 60fps+ scrubbing across touch, mouse, and keyboard without CLS or redundant renders (*gestures*, *animation-performance*, *fix-layout-shift*, *break-ui*) | [ops-insights.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/ops-insights.tsx#L118-L327) |
| **`TopDishes` podium & list** | No reserved height on load, uniform row stagger, hardcoded `"plates"`, no hover `title` | `min-h-[368px]` + podium skeleton, non-uniform choreographed podium (`0 / 30 / 50ms`, total `<= 230ms`), opacity-only `#4–#5`, singular/plural `"plate(s)"`, `title={d.name}`, structured empty state | Zero column jump on load, organic wave entrance, safe long dish names (*choreograph*, *fix-layout-shift*, *break-ui*) | [ops-insights.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/ops-insights.tsx#L368-L497) |
| **Bottom-half spending & upcoming cards** | Returned `null` during SSR/hydration; `TopVendors` animated CSS `width`; `"1 vendors"`; negative days bug | Reserved skeleton card shells (`SpendingSkeleton`, `DashboardUpcoming`), GPU `scaleX` bar in `TopVendors`, `vendor/vendors` plural fix, `title={v.name}`, overdue red styling in `ComingUp`, structured empty states | Eliminates hydration CLS, GPU-accelerates bar transitions, fixes edge-case copy (*fix-layout-shift*, *animation-performance*, *break-ui*) | [dashboard-vendors.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/dashboard-vendors.tsx), [dashboard-upcoming.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/dashboard-upcoming.tsx), [top-vendors.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/top-vendors.tsx), [top-categories.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/top-categories.tsx), [expense-side.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expense-side.tsx) |
| **Chrome: Topbar, popovers, SideNav** | Missing `origin-(--radix-popover-content-transform-origin)` on Notifications, duplicate dark class, search clear jitter, missing mobile cart `aria-label`, no press states, account label width shift | Origin-aware Notifications popover (`160ms` / `120ms` close), specular glass `data-glass` highlight on scrolled Topbar & Account menu, mobile `safe-area-inset-top`, reserved search clear slot, `aria-label` on `/pos` link, account placeholder skeleton, `active:scale` press feedback, `[0.23,1,0.32,1]` SideNav | Crisp origin physics, zero chrome shift, full screen-reader label on phones (*emil-design-eng*, *apple-design*, *fix-layout-shift*, *interrupt-ui*) | [topbar.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/topbar.tsx), [notifications-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/notifications-menu.tsx), [account-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/account-menu.tsx), [side-nav.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/side-nav.tsx) |
| **Zero-rerender `ScrollRail`** | Called `setThumb({ top, height })` on every scroll event and lacked pointer capture / multi-touch guard | Writes `style.height` and `style.transform = translate3d(-50%, ${top}px, 0)` directly on `thumbRef`, tracks only `hasThumb` boolean state, adds `setPointerCapture`, `e.isPrimary`, `touch-none`, and `dragging && "transition-none"` | Zero React re-renders during scroll/drag and 1:1 pointer tracking (*animation-performance*, *gestures*, *apple-design*) | [scroll-rail.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/scroll-rail.tsx) |

---

## Emil Kowalski Skill-by-Skill Attribution (`.agents/skills/emil-kowalski/`)

| Skill | Status | What Was Applied / Fixed |
| --- | --- | --- |
| `emil-design-eng` | Applied | Core easing tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`), `active:scale` press states on all controls, origin-aware Notifications popover, `TooltipProvider` skip-delay (`350ms`/`250ms`), architectural warm-stone pass rail & `PAPER_SHADOW` replacing dark cast shadow |
| `animate` | Applied | Every transition uses custom curves & sub-300ms durations (faster exits than enters, `scale(0.92-0.97)` entrances instead of `scale(0)`), unified `MotionConfig` |
| `animation-performance` | Applied | Replaced all `transition-all` in UI primitives, converted `TopVendors` `width` bar → `scaleX`, `LiveOrders` progress bar → `scaleX`, `SalesToday` tooltip → `translate3d` + guarded `setHover`, `ScrollRail` → direct `thumbRef` `transform` writes (0 re-renders per scroll frame) |
| `choreograph` | Applied | Added `AnimatePresence mode="popLayout"` on Live orders rail so siblings glide together on exit, isolated `LayoutGroup` for `SegmentedControl`, non-uniform `TopDishes` podium timing (`0 / 30 / 50ms`, opacity-only `#4–#5`) |
| `fix-layout-shift` | Applied | Reserved `min-h` skeleton shells for `DashboardSpending`, `DashboardUpcoming`, and `TopDishes`, reserved `min-h-[42px]` on `SalesToday` KPI row, reserved search clear slot in `Topbar`, added account label placeholder in `AccountMenu`, `tabular-nums` throughout |
| `interrupt-ui` | Applied | Added `pointer-events-none` on closed states for `Dialog`, `Sheet`, `DropdownMenu`, `Tooltip`, `Popover`; stable `key={r.id}` on Live orders tickets so stage changes interrupt cleanly without remounting; transition disabled while dragging `ScrollRail` |
| `remove-animations` | Applied | Removed mount stagger (`motion.div` + `delay`) from Dashboard `StatCards`, dropped ToastBadge `spin-in-[-30deg]` & `zoom-in-50`, dropped instant-open tooltip animation, capped `TopDishes` row motion to opacity-only |
| `review-animations` | Applied | Audited and resolved `transition-all`, `ease-in-out` on Sheet, `box-shadow` transitions on ticket CTA/stat buttons, missing reduced-motion handling, and >300ms UI durations (`duration-500` → `250-260ms`) |
| `apple-design` | Applied | Translucent scrolled `Topbar` with specular inner highlight, `prefers-reduced-transparency` + `prefers-contrast` media queries, critically damped `bounce: 0` springs, Undo forgiveness on ticket actions, `font-optical-sizing: auto` |
| `ask-sonner` | Applied | Fixed `!pl-4!shadow-[...]` missing space bug in `sonner.tsx`, added `visibleToasts={3}`, deduplicated `LiveOrders` `act()` toast so `kitchen-store` emits a single Undo-enabled toast |
| `break-ui` | Applied | Added `formatTicketTime` (`2d 13h`, `4h 12m`, `14:22`) for huge elapsed times, `M` suffix in `SalesToday` `axisK`, singular/plural fixes (`plate/plates`, `vendor/vendors`), `title` tooltips on truncated names, `wrap-anywhere` on KOT dish lines, overdue negative-day handling (`Xd overdue`), `fmt()` for `>= 1000` KPI counts, rail scroll edge fade overlays |
| `find-animation-opportunities` | Applied | Added only high-leverage purposeful motion: sliding `SegmentedControl` pill, `LiveOrders` `popLayout` & filter chip bridge, `SalesToday` active point halo + gliding tooltip, tactile press feedback; kept static KPIs & data rows calm |
| `gestures` | Applied | Added 1:1 `setPointerCapture` drag scrubbing on `SalesToday` chart (mouse & touch), `setPointerCapture` + `e.isPrimary` + `touch-none` on `ScrollRail` thumb, `overscroll-x-contain` on horizontal ticket rail | 
| `improve-animations` | Applied | Applied the prioritized audit findings directly (global tokens, `MotionConfig`, shared primitives, `ScrollRail`, `order-pipeline.tsx`, `ops-insights.tsx`, expense cards) |
| `mobile-native` | Applied | Added `viewportFit: "cover"`, `interactiveWidget: "resizes-content"`, matched `themeColor`, `h-dvh`, `env(safe-area-inset-*)`, `-webkit-tap-highlight-color: transparent`, `overscroll-behavior: none`/`contain`, `touch-action: manipulation`, control-only `user-select: none`, and `16px` coarse-pointer inputs |
| `animation-vocabulary` | Reference | Used consistent terminology (`origin-aware`, `critically damped spring`, `composited`, `tabular numbers`, `popLayout`, `asymmetric enter/exit`) across code comments and this report |
| `pick-ui-library` | Reference | Reused already-installed curated stack (`motion`, `radix-ui`, `sonner`, `clsx`, `cva`) without adding unnecessary dependencies |
| `ui-research` | Reference | Evaluated existing repo design patterns (`PANEL`, `ComingUp` empty states, `TABLES-FLOOR-UI-UX-CHANGES.md`) so the Dashboard stays cohesive with the rest of Spice Route POS |
| `ask-emil` | Reference | Routed each Dashboard concern to its specialized skill rather than applying one generic checklist |
| `prototype` | N/A | User requested direct production upgrade, not a multi-variant `/prototypes/` picker |
| `learn-taste` | Optional follow-up | Can be invoked next if you want any of these visual rules persisted into `DESIGN.md` or ESLint rules |
| `animate-expo` | N/A | React Native / Expo only (this app is Next.js web) |
| `write-swift` | N/A | Swift / iOS native only (this app is Next.js web) |

---

## Files Modified / Added

### Modified
- [src/app/globals.css](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/globals.css)
- [src/app/layout.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/app/layout.tsx)
- [src/components/providers/app-providers.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/providers/app-providers.tsx)
- [src/components/ui/sonner.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/sonner.tsx)
- [src/components/ui/tooltip.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/tooltip.tsx)
- [src/components/ui/dropdown-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/dropdown-menu.tsx)
- [src/components/ui/dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/dialog.tsx)
- [src/components/ui/sheet.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/sheet.tsx)
- [src/components/ui/button.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/button.tsx)
- [src/components/ui/badge.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/badge.tsx)
- [src/components/ui/tabs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/tabs.tsx)
- [src/components/ui/toggle.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/toggle.tsx)
- [src/components/ui/switch.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/ui/switch.tsx)
- [src/components/kitchen/kot-paper.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/kot-paper.ts)
- [src/components/kitchen/ticket-card.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/kitchen/ticket-card.tsx)
- [src/components/overview/order-pipeline.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/order-pipeline.tsx)
- [src/components/overview/overview-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/overview-screen.tsx)
- [src/components/overview/stat-cards.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/stat-cards.tsx)
- [src/components/stat-card-style.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/stat-card-style.ts)
- [src/components/overview/ops-insights.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/ops-insights.tsx)
- [src/components/overview/dashboard-vendors.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/dashboard-vendors.tsx)
- [src/components/overview/dashboard-upcoming.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/dashboard-upcoming.tsx)
- [src/components/expenses/top-vendors.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/top-vendors.tsx)
- [src/components/expenses/top-categories.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/top-categories.tsx)
- [src/components/expenses/expense-side.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expense-side.tsx)
- [src/components/expenses/expenses-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/expenses/expenses-store.tsx)
- [src/components/dashboard/topbar.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/topbar.tsx)
- [src/components/dashboard/notifications-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/notifications-menu.tsx)
- [src/components/dashboard/account-menu.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/account-menu.tsx)
- [src/components/dashboard/kitchen-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/kitchen-store.tsx)
- [src/components/dashboard/dashboard-context.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/dashboard/dashboard-context.tsx)
- [src/components/side-nav.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/side-nav.tsx)
- [src/components/scroll-rail.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/scroll-rail.tsx)
- [src/server/services/expenses.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/server/services/expenses.ts)
- [tests/slice-09-expenses.test.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/tests/slice-09-expenses.test.ts)

### Added
- [src/components/overview/segmented-control.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/overview/segmented-control.tsx)
- [DASHBOARD-UI-UX-CHANGES.md](file:///home/ahmer/Downloads/Restaurant-POS-main/DASHBOARD-UI-UX-CHANGES.md)
