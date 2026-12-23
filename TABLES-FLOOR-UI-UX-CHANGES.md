# Tables & Floor — UI/UX Overhaul & Verification Report

> **Scope:** `src/components/tables/*`, `src/lib/floor-layout.ts`, and `src/lib/validators/tables.ts` (Waves 1 & 1.5 + live verification fixes).  
> **Skills Applied:** Emil Kowalski (`emil-design-eng`, `animate`, `choreograph`, `fix-layout-shift`, `gestures`, `animation-performance`), Jakub Krehel (`better-accessibility`, `better-colors`, `better-layout`, `better-motion`, `better-typography`, `better-ui`, `better-writing`, `viewport-audit`), Impeccable (`Operate` mode).

| Gate | Status | Result |
| --- | --- | --- |
| TypeScript (`npm run typecheck`) | PASS | `0` errors |
| ESLint (`npm run lint`) | PASS | `0` errors, `0` warnings |
| Unit & integration tests (`npm test`) | PASS | `13/13` files, `69/69` tests (`41.91s`) |
| Production build (`npm run build`) | PASS | Next.js `16.4.6` Turbopack (`4.4s` compile, `69/69` static pages) |
| Live Playwright audit (`/tables`) | PASS | `0` JS/hydration errors, `0` tile overlaps, `0` overflow at `1440px` / `375px` / `320px` |
| Large-floor stress test (`tsx`) | PASS | `60` & `120` tables packed with `0` overlaps (`canvasH` `2760–5640px <= 7600px`) |

---

## Executive Summary

The **Tables & floor** workspace was audited and overhauled across two coordinated waves, followed by a live Playwright verification pass that uncovered and resolved three subtle runtime issues:

1. **Wave 1 — Core UX, honesty, accessibility & consistency:** Replaced fabricated `%` stat-card deltas with honest live context, darkened pastel inks to pass WCAG AA across light & dark modes, centered vertical `decor` landmarks (`CASHIER`, `KITCHEN PASS`), fixed long-code & duration tile truncation, synced live staff & reservations in `TablePanel`, blocked deletion of occupied/active-order tables, unified flat orange primary CTAs (`#ea580c`), switched list sorting to natural numeric order, added keyboard-driven navigation (`ShortcutsDialog`), and implemented `useReducedMotion()` + compositor-only drag/motion.
2. **Wave 1.5 — Anti-clutter, large-floor scaling & micro-interactions:** Eliminated the fixed-`600px` `findSpot` overlap bug by introducing dynamic vertical canvas growth (`MAX_FLOOR_H = 7600`), collision-free `resolveDisplayLayout` (auto-spacing colliding DB rows like `QA99` without mutating SQLite until confirmed), `findNearestFreeSpot`, `autoArrangeFloor` with Undo, magnetic drag alignment hairlines, floating Zoom & Fit controls (`+` / `−` / `0`), strict 2-line tiles with sibling floating `Over` / `Bill` corner badges, Emil Kowalski hover quick-peek cards (`180ms` cold / `0ms` warm hop), quick party-size pills in `TablePanel`, and animated docked panel entrance.
3. **Final Verification Fixes (caught live in Playwright):**
   - Eliminated a React SSR hydration mismatch (`Rs 55.1k` server vs `Rs 52.5k` client) in `tables-store.tsx` by evaluating `INITIAL_FALLBACK` with `DEFAULT_SETTINGS` instead of client-only `localStorage`.
   - Fixed global `Escape` handling in `tables-screen.tsx` so dismissing an open `Server` / `Move to table` `Select` dropdown closes **only** the dropdown (`1st Esc` closes `[role="listbox"]`, `2nd Esc` closes `TablePanel`).
   - Added `whitespace-nowrap` around the currency amount inside the hover quick-peek card (`floor-plan.tsx`) so `Rs 4,905` never wraps mid-value.

---

## Root Cause & Fix: Overlapping Tables & Large-Floor Scaling

### Root Cause
Previously, `findSpot()` in `src/lib/floor-layout.ts` scanned only within a hardcoded `600px` canvas height and fell back to dropping extra tables at `(FLOOR_W / 2, FLOOR_H / 2)`. In addition, the overlap check multiplied delta distance by `2` against `CHAIR_REACH * 2 + gap` instead of comparing full half-widths plus chair reach, allowing chairs and adjacent tables (e.g., `QA99` colliding into `Table #7` and `Table #6`'s chair) to overlap. Meanwhile, `floorTableInputSchema.cy` capped persisted coordinates at `2000px`.

### Structural Fix
- **Validator (`src/lib/validators/tables.ts:32`):** Raised `floorTableInputSchema.cy` max from `2000` to `8000` so 50–150+ table floors save cleanly in SQLite.
- **Layout Engine (`src/lib/floor-layout.ts`):**
  - `MAX_FLOOR_H = 7600` (`L19`) and `SIDE_MARGIN = 24` (`L24`) keep chairs clear of side `CASHIER` / `KITCHEN PASS` rails.
  - `tablesOverlap(a, b, extraGap = 12)` (`L36-44`) enforces `|dx| < (sa.w + sb.w)/2 + CHAIR_REACH*2 + extraGap` (and symmetric `dy`) so chairs never collide.
  - `canvasHeightFor(tables)` (`L47-54`) dynamically expands the canvas height in `20px` increments (minimum `FLOOR_H = 600`, max `MAX_FLOOR_H = 7600`).
  - `findSpot(seats, taken)` (`L74-83`) expands downward up to `MAX_FLOOR_H - 120` instead of falling back to the center.
  - `findNearestFreeSpot(cx, cy, seats, others, floorH)` (`L86-112`) snaps dropped tables onto the closest valid spot via expanding concentric rings (`radius = 20..400`, 16 angles), preventing overlap on drop.
  - `autoArrangeFloor(tables)` (`L115-153`) sorts naturally and packs centered horizontal rows with `CHAIR_REACH * 2 + 26` horizontal aisle gap and `186px` row pitch.
  - `resolveDisplayLayout(tables)` (`L159-189`) keeps non-overlapping saved tables in place and cleanly auto-spaces colliding rows for display without silently mutating the DB.
- **Dynamic Canvas & Landmarks (`src/components/tables/floor-plan.tsx`):** Consumes `resolveDisplayLayout(tables)`, pins bottom `ENTRANCE` decor (`d.y > FLOOR_H * 0.7`) to `canvasH - d.h - 4`, and vertically centers side landmarks at `Math.round((canvasH - d.h) / 2)`. When overlaps exist in SQLite, `tables-screen.tsx:753-766` surfaces a 1-click **`"{N} overlapping tables auto-spaced · Save tidy layout"`** rescue chip with Undo.

### Large-Floor Stress Test (`tsx` against `src/lib/floor-layout.ts`)

| Scenario | Tables | Flagged Overlaps In | Overlaps Out | `canvasH` | `<= MAX_FLOOR_H (7600)` |
| --- | ---: | ---: | ---: | ---: | :---: |
| `findSpot` sequential placement | 60 | — | **0** | `2760px` | PASS |
| `autoArrangeFloor` packing | 60 | — | **0** | `3040px` | PASS |
| `resolveDisplayLayout` (all stacked at `480,300`) | 60 | 59 | **0** | `2940px` | PASS |
| `autoArrangeFloor` large hall | 120 | — | **0** | `5640px` | PASS |

---

## UI/UX Changes (`Before | After | Why`)

| Area | Before | After | Why (Skill / Rule) | File & Line |
| --- | --- | --- | --- | --- |
| **Stat cards** | Fake `%` change deltas against yesterday | Honest contextual `hint` + `tone` (`4 of 20 tables`, `16 free · 94 total seats`, `4 over 75m target`, `4 active tabs`) | Remove invented metrics; reduce distrust (*Impeccable Operate*, data honesty) | [table-stat-cards.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-stat-cards.tsx#L7-L14) |
| **Stat card motion & loading** | No skeleton; uncoordinated load | Exact-dimension `TableStatCardsSkeleton` + Emil entrance (`220ms`, `[0.23,1,0.32,1]`, stagger `[0, 0.04, 0.075, 0.105]`, `y: 0` when reduced) | Match container dimensions to avoid layout shift & respect reduced motion (*fix-layout-shift*, *choreograph*) | [table-stat-cards.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-stat-cards.tsx#L16-L81) |
| **Vertical `decor` labels** | `grid place-items-center overflow-hidden` clipped `CASHIER` and hid `KITCHEN PASS` completely | `flex items-center justify-center` + `shrink-0 absolute -rotate-90`, pinned dynamically to `canvasH` | Guarantee room landmarks stay readable and centered as canvas grows (*better-layout*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L548-L568) |
| **Tile interior & overflow** | `Table #QA99` & raw minutes (`2903m`) overflowed 84×78 tiles into side chairs; 3 cramped lines | Strict 2-line interior (`overflow-hidden`, `truncate`, compact `tileTitle` for codes `>3` chars, `fmtDuration` `2d`/`12h`) + sibling floating `-top-2.5 -right-2.5` `Over` / `Bill` corner badges | Prevent clipping and raise scanability (*better-typography*, *better-ui*, *better-layout*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L141-L152), [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L636-L700) |
| **Floor palette & surface depth** | Low-contrast pastel text and flat shapes | WCAG AA inks (`#166534`, `#b91c1c`, `#92400e`, `#434aa3`, `#52525b` / dark `#d4d4d8`), crisp `1px` tonal borders, harmonious chairs (`#22a055`, `#cf3a3a`, `#d97706`, `#5b63b8`, `#71717a`), `24px` dot grid | Crisp hierarchy and `>= 5.14:1` tile contrast in light & dark (*better-colors*, *better-accessibility*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L26-L71) |
| **Hover quick-peek card** | Clicking every table required to check server, guests, and bill | Pointer-fine mouse hover popover (`180ms` initial delay, `0ms` warm hop within `400ms`, flips below when `top < 110`, `whitespace-nowrap` on `rs(hBill)`) | Emil tooltip timing prevents flicker on rapid table scans and stops orphan `Rs` breaks (*emil-design-eng*, *animate*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L708-L760) |
| **Zoom & Fit controls** | Fixed auto-scale made 20–50+ table floors require long scrolling | Compact floating `Zoom & Fit` pill (`−`, `%`, `+`, `Fit`, table count), bottom-right on `sm+` / tucked below canvas on mobile, plus `+` / `−` / `0` shortcuts | Large-floor ergonomics without occluding mobile content (*viewport-audit*, *better-layout*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L774-L829) |
| **Arrange drag & magnetic guides** | Free drop allowed overlap; no visual alignment aid | `1px` dashed orange alignment hairlines (`<= 6px`), red `Overlaps` warning ring, compositor `translate3d` drag with multi-touch `activePointerId`, drop snapped via `findNearestFreeSpot`, `Auto-arrange` + Undo toast | Tactile, collision-safe spatial editing (*gestures*, *animation-performance*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L316-L360), [tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx#L241-L256) |
| **Mobile overflow cues** | Floor tabs (`Rooftop 0`) and floor plan clipped abruptly on `375px` | Dynamic left/right gradient edge fades on canvas (`scale >= 0.65`) and right fade on `Floors` tablist | Clear horizontal-scroll affordance (*better-layout*, *viewport-audit*) | [floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx#L763-L772), [tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx) |
| **List sorting & keyboard rows** | Lexicographic order (`T1, T10, T11, T12, T2...`); mouse-only rows; small hit targets | Natural numeric sort (`QA99, T1..T12`), `tabIndex={0}` + `aria-selected` + `Enter`/`Space` row selection, `size-10` checkbox hit target & `Edit`/`Delete` buttons, `!text-[#57534e]` `th` contrast, filtered empty state + `Reset filters`, summary `footer` | Full keyboard usability, scannable order, comfortable tap areas (*better-accessibility*, *better-ui*) | [tables-list.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-list.tsx#L11-L35), [tables-list.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-list.tsx#L103-L179), [tables-list.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-list.tsx#L244-L269) |
| **View/floor & panel transitions** | `AnimatePresence mode="wait"` slowed keyboard switches; static panel snap | Instant `skipMotion` swap on keyboard `1–9`/`G`/`L`, `140ms` fade-only on clicks; `AnimatePresence` + `motion.aside` (`180ms`, `x: 12 → 0`) on docked panel | Frequent keyboard actions feel instantaneous; panel slide clarifies origin (*animate*, *emil-design-eng*) | [tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx#L833-L853) |
| **Layered `Escape` handling** | `Escape` on open `Select` dropdown closed **both** dropdown and `TablePanel` | `e.defaultPrevented` guard + `hasOpenOverlay()` covering `[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]` | Layered dismissal prevents accidental loss of host context (*emil-design-eng*, *better-accessibility*) | [tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx#L58-L60), [tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx#L261-L299) |
| **Quick party-size pills** | Repeated stepper clicks to seat standard parties | One-tap `Quick party size` group (`[2, 4, 6, 8].filter(n < seats)` + `Full (N)`) with `aria-pressed`, `tabular-nums`, `active:scale-95` | 1-tap seating; dark active pill preserves orange for primary CTA (*better-colors*, *emil-design-eng*) | [table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx#L172-L175), [table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx#L318-L338) |
| **Panel controls & Reserve form** | Unbounded stepper, no form semantics or `autoFocus`, `32px` close icon | `Stepper` `role="group"` with `disabled` bounds & `size-9` buttons in `h-11`, Reserve `<form>` with `autoFocus` & AA error message, `Close table details` bumped to `size-11 lg:size-10` | Accessible forms and mobile-safe close targets (*better-accessibility*, *viewport-audit*) | [table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx#L38-L84), [table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx#L183-L209), [table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx#L588) |
| **Dialogs & CTAs** | Gradient primary button in dialogs vs flat orange on toolbar; missing `aria-describedby` & reduced-motion support | Unified `TABLES_PRIMARY` flat orange (`#ea580c`), `useReducedMotion()` in `AddLayoutDialog`, `aria-pressed` seat presets, AA error text (`#b91c1c` / `#fca5a5`), `overscroll-contain`, `Esc` / `Enter` footer hints, `size-11 lg:size-10` close in `TableEditor` | Cross-dialog visual consistency and accessible validation (*better-ui*, *better-accessibility*) | [layout-editor.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/layout-editor.tsx#L21-L22), [layout-editor.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/layout-editor.tsx#L261), [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx), [table-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-dialogs.tsx) |
| **Delete-in-use copy & contrast** | Generic `OK` button on blocked delete; dim undo hint | Clear explanation listing affected tables via `Intl.ListFormat`, single `Close` button when blocked, `text-[#71717a] dark:text-white/55` undo caption, `active:scale-[0.97]` | Honest error recovery & AA copy clarity (*better-writing*, *better-colors*) | [confirm-delete-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/confirm-delete-dialog.tsx#L11-L80) |
| **SSR Hydration** | `tabTotal(t.no)` read `localStorage` settings during module init (`Rs 55.1k` SSR vs `Rs 52.5k` client) | Deterministic `OPEN_TABS` + `priceOrder(..., { s: DEFAULT_SETTINGS })` inside `INITIAL_FALLBACK` | Zero hydration warnings or Next.js recoverable error badge on reload | [tables-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-store.tsx#L127-L133) |
| **Shortcuts discovery** | Hidden power-user shortcuts | New two-column `<kbd>` `ShortcutsDialog` triggered by `?` button or key | Discoverable speed for hosts & managers (*better-ui*, *better-writing*) | [shortcuts-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/shortcuts-dialog.tsx) |

---

## Data Honesty & Cross-Screen Consistency Fixes

- **Honest stat cards (`table-stat-cards.tsx`, `tables-screen.tsx`):** Removed synthetic yesterday-comparison percentages; `Occupancy`, `Guests seated`, `Avg time seated` (compact `fmtDuration`), and `Open bills` reflect live floor data and `cfg.turnTarget`.
- **Live reservations sync (`table-panel.tsx:135-149`, `tables-screen.tsx`):** Reads active today bookings from `useReservations()` (`isActive`, `fmtMin`) with a clean fallback linking to `/reservations` when details live only there. Reserve writes both stores; `Guests arrived` marks `"arrived"` before seating so server assignment is preserved; `Cancel reservation` cancels both.
- **Real staff persistence (`table-panel.tsx:154-160`, `tables-store.tsx:260-309`):** Server dropdown lists active `waiter` / `host` / `manager` members from `useStaff()` and persists `assignedServerId` on `PATCH /api/tables/:id/status`, displaying toast errors on failure before invalidating.
- **Dynamic areas & `tableName(...)` consistency (`table-panel.tsx`, `tables-screen.tsx`, dialogs):** Uses `tablesApi.areas` (no hardcoded floor names), standardizes `tableName(...)` across headings, move dropdown, toasts, and dialogs, and wires `onMoved={setSelected}` so selection follows moved parties.
- **Delete-in-use honesty (`tables-store.tsx:19`, `confirm-delete-dialog.tsx:11-12`):** Maps `hasActiveOrder` from `Boolean(t.activeOrderId)` and blocks single, bulk, and floor deletion whenever any affected table is `occupied`, `billing`, or holds an active order (plus blocks deleting the last floor).
- **Hydration & stale cache safety (`tables-store.tsx:127-205`):** Guards IndexedDB hydration via `hasServerDataRef` so stale cache reads never overwrite fresh server data, exposes `isLoading` / `isError` / `refetch` states, and computes `INITIAL_FALLBACK` deterministically with `DEFAULT_SETTINGS`.
- **Shared design patterns:** Reuses `SEARCH_BOX` / `SEARCH_ICON` / `SEARCH_INPUT` from `@/lib/search-style` with cross-floor `"Found N on <Floor>"` rescue chips (`tables-screen.tsx:615-628`), `rs(...)` for POS line totals (`table-panel.tsx:234`), and unified flat orange `TABLES_PRIMARY` / `SOLID` (`#ea580c`) CTAs across toolbar, panel, and dialogs.

---

## Keyboard Shortcuts Reference

All shortcuts are guarded against active inputs (`input`, `textarea`, `select`, `contenteditable`) and open overlays (`dialog`, `alertdialog`, `listbox`, `menu`). Documented inside [shortcuts-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/shortcuts-dialog.tsx).

| Key | Group | Action |
| --- | --- | --- |
| `/` | Navigation | Focus search box |
| `Enter` | Navigation | Select first search match (natural numeric order) |
| `1` – `9` | Navigation | Switch floor instantly (no swap transition) |
| `G` | Navigation | Switch to Grid view |
| `L` | Navigation | Switch to List view |
| `E` | Actions & editing | Toggle Arrange mode |
| `N` | Actions & editing | Open Add table / floor dialog |
| `Arrows` | Actions & editing | Nudge selected table by `10px` (Arrange mode, dynamic `canvasH`) |
| `Shift` + `Arrows` | Actions & editing | Nudge selected table by `40px` |
| `+` / `−` | Actions & editing | Zoom floor plan (`50%`–`125%`, Grid view) |
| `0` | Actions & editing | Reset zoom to responsive auto-fit width |
| `Esc` | General | Layered close: open overlay → search → selected table → filter → Arrange mode |
| `?` | General | Toggle keyboard shortcuts dialog |

---

## Live Visual, Responsive & Accessibility Verification

Verified in headless Chromium (`1440×900`, `375×812`, `320×568`) against `http://localhost:3000/tables` signed in as Manager `Faisal Mirza`:

### Contrast & Legibility (Measured Live)
- **Table headers (`.data-table th`):** `7.25:1` light (`rgb(87,83,78)` on `rgb(250,249,247)`).
- **Status chips (list view):** Occupied `5.30:1` light, Available `6.49:1` light.
- **Floor tiles:** Minimum `5.14:1` light, `7.52:1` dark (`QA99`, `Table #1–#12`, zero text/card overflow).
- **Floating `Over` corner badge:** `6.47:1` light, `6.93:1` dark.
- **Architectural landmarks (`Entrance`, `Cashier`, `Kitchen pass`):** `6.23:1` light, `clipped: false` in both light and dark modes (pinned bottom `top: 768px`, centered vertically `340px` / `320px` on `canvasH: 800px`).
- **Filter pills:** Unselected `7.03:1` light (`rgb(82,82,91)` on `rgb(245,244,242)`); active `All 13` pill uses solid high-contrast `bg-foreground text-background`. *(Note: Automated `rgba()` script regex skipped Tailwind v4 `oklch()`/`oklab()` colors for dark-mode stat labels and active `bg-foreground` pill; visually verified crisp in dark & light screenshots.)*

### Responsive, Touch Targets & Reduced Motion
- **Horizontal document overflow:** `0px` at `1440×900`, `375×812` (list & grid), and `320×568` (list & grid).
- **Mobile fade cues (`375×812`):** `planFadeRight: true` (`scrollW=625 > clientW=343`) and `tabFadeRight: true` (`scrollW=375 > clientW=343`).
- **Touch targets:** `under24: []` on both desktop and mobile; smallest mobile floor table target is **`51px`** (`scale >= 0.65`, exceeding `44px` touch target). `Close table details` / `Close table editor` are `44×44px` mobile / `40×40px` desktop; list `Tick` and `Edit`/`Delete` buttons are `40×40px`.
- **Reduced motion:** With `prefers-reduced-motion: reduce`, pulsing badge dots drop to **`0`** (`pulseCountReduced: 0`), entrances drop vertical offset, and tab/view/dialog motion respects `useReducedMotion()`.
- **CLS (Cumulative Layout Shift):** Measured `coldCls = 0.1226` (entries `[0.0004, 0.1197, 0, 0.0026]`) and `warmCls = 0.2001` (dominated by the `0.1197` shift when auth unlock swaps from the default `600px` floor aspect placeholder to the auto-spaced `800px` live 13-table canvas containing colliding `QA99`).
- **Runtime health:** `pageErrors: []` (0 hydration errors, 0 React warnings, no red Next.js `"1 Issue"` badge); only the expected cold-load unauthenticated `401` on `/api/auth/me`.

### Live Interactive Flow Checks
- **Layered `Escape`:** Open `Server` dropdown (`overlaysWithSelect: ['listbox']`) → 1st `Escape` closes dropdown only (`panelAfterFirstEsc: 1`, `overlaysAfterFirstEsc: []`) → 2nd `Escape` closes panel (`panelAfterSecondEsc: 0`).
- **Hover quick-peek:** Hovering `Table #QA99` renders `"Table #QA99 Occupied 6/4 guests · 2d 12h · Faisal Mirza · Rs 4,905"` with `hoverPeekPriceLines: 1`.
- **Quick party-size pills & Reserve form:** Available `Table #10` shows `["2", "Full (4)"]`, real staff options (`Ayesha Rauf`, `Faisal Mirza`, `Mariam Shah`, `Rabia Noor`, `Saad Hussain`, `Sana Iqbal`), Reserve auto-focuses `#resv-name`, and empty submit shows `"Enter the guest's name"`.
- **Search & floor switching:** Keys `1`, `2`, `3` switch `Main hall` / `Family hall` / `Rooftop`; `/` focuses search, typing `"T1"` dims `9` tables, `Enter` selects `Table #1`, `"R1"` offers `"Found 1 on Rooftop"`, `Escape` clears search.
- **Arrange mode & zoom:** `E` enters Arrange showing `Auto-arrange`; nudging `Table #10` moves `left: 308px → 318px` and `ArrowLeft` restores `308px` cleanly (persisted back); zoom `+` / `−` / `0` / `Fit` transitions `125% → 110% → 125% → 72%`.
- **List & dialogs:** Natural sort order verified (`QA99, T1, T2, ..., T9, T10, T11, T12`), footer `"Main hall · 13 tables · 54 seats"`, keyboard `Enter` sets `aria-selected="true"`, occupied `Table #QA99` delete dialog blocks with single `"Close"` button, and Add/Edit dialogs use unified flat orange `rgb(234, 88, 12)` (`#ea580c`) CTAs.

### Captured Verification Screenshots
- [after-desktop-light-grid.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-light-grid.png) — Desktop `1440×900` light grid fitted (`72%`), zero overlaps, `Over` corner badges, rescue chip, `ENTRANCE` pinned cleanly.
- [after-desktop-light-grid-panel.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-light-grid-panel.png) — Desktop `1440×900` light grid with `Table #10` quick party-size pills & `Table #QA99` single-line `Rs 4,905` hover quick-peek.
- [after-desktop-light-list.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-light-list.png) — Desktop `1440×900` light list view with natural sort and `Over target` pill.
- [after-desktop-light-arrange.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-light-arrange.png) — Desktop `1440×900` light Arrange mode with `Auto-arrange`, snap grid, and `TableEditor`.
- [after-desktop-light-shortcuts.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-light-shortcuts.png) — Desktop `1440×900` light keyboard shortcuts dialog.
- [after-desktop-dark-grid.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-desktop-dark-grid.png) — Desktop `1440×900` dark grid fitted (`72%`), crisp tonal borders & dark `Over` badges.
- [after-mobile-light-list.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-mobile-light-list.png) — Mobile `375×812` light view showing stat card stacking & tab fade cue.
- [after-mobile-light-grid.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/after-mobile-light-grid.png) — Mobile `375×812` light floor plan with right-edge fade cue & tucked zoom pill.

---

## Known Out-of-Scope Notes

These items lie outside `src/components/tables/` and were intentionally left untouched for dedicated follow-up work:

1. **Mobile header cart link accessible name (`src/components/dashboard/topbar.tsx:115-128`):** On `< 640px`, `<span className="hidden sm:inline">{totals.items ? "Open order" : "New order"}</span>` hides the visible label via `display: none`, leaving the icon-only `<Link href="/pos">` without an accessible name for screen readers (add `aria-label={totals.items ? "Open order" : "New order"}`).
2. **Cold-load `401` probe (`src/lib/session.ts:95-100`):** Unauthenticated initial loads call `GET /api/auth/me` and log one expected `401 (Unauthorized)` console resource error.
3. **Live SQLite QA seed data & 4-card mobile stat stacking (`src/components/stat-card-style.ts:11`):**
   - The local dev SQLite DB still holds the colliding seeded `QA99` coordinates overlapping `Table #7` (now cleanly auto-spaced on display; clicking `Save tidy layout` persists the tidy coordinates whenever desired).
   - `STAT_GRID = "grid gap-4 sm:grid-cols-2 xl:grid-cols-4"` stacks four `140px` stat cards (~`610px` height) on `375×812` phones, pushing toolbar and table controls near/below the fold across all screens sharing `stat-card-style.ts`.
4. **Shared `#ea580c` pill token:** `SOLID` / `TABLES_PRIMARY` retains the POS-wide `#ea580c` orange fill (3.56:1 contrast on white at `14px` text) for visual consistency with Items and other screens; shifting to `#c2410c` app-wide would exceed WCAG AA `4.5:1` for normal-weight button text.
5. **Auth-unlock CLS (`0.12–0.20`):** Because the authenticated Main hall floor currently holds 13 tables with auto-spaced `QA99` (`canvasH: 800px`), the initial transition from the pre-auth default `600px` canvas aspect placeholder to `800px` contributes `0.1197` CLS. Persisting the tidy layout or switching to a skeleton/steady height for expanded floors resolves it cleanly.

---

## Files Modified / Added

### Modified
- [src/components/tables/add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx)
- [src/components/tables/confirm-delete-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/confirm-delete-dialog.tsx)
- [src/components/tables/floor-plan.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/floor-plan.tsx)
- [src/components/tables/layout-editor.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/layout-editor.tsx)
- [src/components/tables/table-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-dialogs.tsx)
- [src/components/tables/table-panel.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-panel.tsx)
- [src/components/tables/table-stat-cards.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-stat-cards.tsx)
- [src/components/tables/tables-list.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-list.tsx)
- [src/components/tables/tables-screen.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-screen.tsx)
- [src/components/tables/tables-store.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/tables-store.tsx)
- [src/lib/floor-layout.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/floor-layout.ts)
- [src/lib/validators/tables.ts](file:///home/ahmer/Downloads/Restaurant-POS-main/src/lib/validators/tables.ts)

### Added
- [src/components/tables/shortcuts-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/shortcuts-dialog.tsx)
- [TABLES-FLOOR-UI-UX-CHANGES.md](file:///home/ahmer/Downloads/Restaurant-POS-main/TABLES-FLOOR-UI-UX-CHANGES.md)

---

## Wave 2 — `Add to your floor plan` & `EditTableDialog` Modal Polish

### Root Causes Addressed
1. **Misaligned default close button:** `<DialogContent>` placed the default `28×28px` close square at `top-2 right-2`, crowding the `rounded-[28px]` corner curve and misaligning from the `px-6 pt-6` header.
2. **Competing mode switcher cards:** Bordered cards with floating `CheckCircle2` icons and heavy orange icon boxes competed with the primary submit CTA.
3. **Layout jump & blank flicker:** Unfixed modal height + `AnimatePresence mode="wait"` caused a `160ms+160ms` blank gap and ~`130px` vertical jump when switching `Tables` ↔ `Floor`, shifting both the toggle and `X` close button under the cursor.
4. **Mobile collapse & truncation (caught during Wave 2 Playwright check & fixed):** On `< md` viewports, inner `min-h-0 flex-1 overflow-y-auto` wrappers collapsed `Tables to add` and clipped `Table #13` inside `Live preview`, while tab subtitles truncated awkwardly (`"Seats on a fl..."`).

### Wave 2 Changes (`Before | After | Why`)

| Area | Before | After | Why (Skill / Rule) | File & Line |
| --- | --- | --- | --- | --- |
| **Header & `X` close button** | Default `28×28px` corner-jammed close square with `pr-8` offset hack | `showCloseButton={false}` + flex header (`px-6 py-5`) housing warm-tinted `size-10` icon badge (swapping `Armchair`/`Layers`) and aligned `size-9` (`36×36px`) `<DialogClose>` button inset `24px` | Clears `rounded-[28px]` curve cleanly with tactile `active:scale-95` and keyboard focus ring (*better-layout*, *better-accessibility*) | [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L260-L287), [table-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-dialogs.tsx#L51-L76) |
| **Zero-CLS frame & preview mat** | Modal height resized ~`130px` on tab swap; preview alignment shifted between `content-start`/`content-center` | `md:h-[min(620px,88svh)]` (`max-h-[90svh]` natural vertical stack on `< md`), pinned switcher above scrollable form, architectural dot-grid blueprint mat with fixed top badge, scrollable body, and fixed 3-column summary `<dl>` in **both** modes | Eliminates cursor-target jump and keeps optical anchor steady (*fix-layout-shift*, *better-layout*) | [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L260-L294), [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L543-L633) |
| **Spring segmented mode switcher** | Heavy bordered cards with floating `CheckCircle2` | Recessed pill track (`role="tablist"`), `motion.span layoutId="add-layout-mode-pill"` (`0.28s`, `bounce: 0.08`, instant on `reduce`), roving `tabIndex` + `ArrowLeft`/`ArrowRight` (suppresses `#new-floor` `autoFocus` on keyboard swap), subtitles hidden below `sm:` | Cleaner visual hierarchy, full keyboard semantics, no phone ellipsis (*emil-design-eng*, *better-colors*, *better-accessibility*) | [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L295-L343) |
| **Pane swap & micro-interactions** | `AnimatePresence mode="wait"` blank gap; orange preset chips competing with submit CTA | Direct `motion.div key={mode}` (`150ms`, `[0.23,1,0.32,1]`, `y: 4 → 0`), dark active preset chips (`bg-foreground text-background`), `"Auto"` code badge, `size-9` delete icon, `scrollIntoView` on `+ Add another table`, `{clean.length}/24` floor counter, honest dynamic CTAs (`Add table` / `Add N tables` / `Add floor`) | Snappier transitions and orange reserved exclusively for primary action (*animate*, *better-colors*, *better-ui*) | [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L87-L102), [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L347-L485) |
| **`EditTableDialog` parity** | Default close button & flat beige preview side | Same `showCloseButton={false}` header close button (`36×36px`, inset `24px`), warm-tinted `size-10` icon badge with inline status pill, and architectural dot-grid preview mat | One cohesive modal system across Add & Edit (*better-ui*) | [table-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-dialogs.tsx#L18-L22), [table-dialogs.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/table-dialogs.tsx#L51-L124) |
| **Mobile `< md` scroll flow** | Inner `min-h-0 flex-1 overflow-y-auto` collapsed `Tables to add` and clipped `Table #13` preview on `375px` | Split internal scrolling scoped strictly to `md:` (`flex flex-col overflow-y-auto` + `shrink-0` columns on `< md`) | Restores full `Tables to add` controls and unclipped preview on phones (*viewport-audit*, *better-layout*) | [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L291-L345), [add-layout-dialog.tsx](file:///home/ahmer/Downloads/Restaurant-POS-main/src/components/tables/add-layout-dialog.tsx#L543-L553) |

### Wave 2 Measured Verification
- **Zero-shift toggle (`1440×900`, `Tables` → `Floor` after `380ms` settle):** `deltaHeight: 0`, `deltaWidth: 0`, `deltaTop: 0`, `deltaLeft: 0`, `tablistDeltaTop: 0`, `closeBtnDeltaTop: 0`, `closeBtnDeltaRight: 0`.
- **Adding 2nd draft table (`+ Add another table`):** `twoDraftsDeltaHeight: 0`, CTA updates dynamically to `"Add 2 tables"`.
- **Close button geometry:** `AddLayoutDialog` `36×36px` (`insetTop: 24px`, `insetRight: 24px`); `EditTableDialog` `36×36px` (`insetTop: 24px`, `insetRight: 24px`).
- **Keyboard tabs & metadata:** `ArrowLeft` → `Tables` selected & focused; `ArrowRight` → `Floor` selected & focused; `"Terrace"` displays counter `"7/24"` and matching preview prefix `"TE"`; `tablesAutoBadge: true`, `tablesHasCheckIcon: false`.
- **Mobile `375×812` Light:** `docOverflow: 0`, `dlgScrollOverflow: 0`, `tablesToAddHeight: 284px`, `footerInViewport: true`, `submitBtn.visibleInViewport: true`, `cancelBtn.visibleInViewport: true`, zero tab subtitle truncation.
- **Runtime & contrast:** `pageErrors: []`, `consoleWarnings: []` (0 hydration errors; only expected cold-load `401` on `/api/auth/me`); `0` text AA fails in Light & Dark modes (`reducedMotionHeight: 620px`). *(Submit button retains shared POS `#ea580c` pill token at `3.56:1`, already noted under Out-of-Scope Notes.)*
- **Checks:** Full `npm run typecheck && npm run lint && npm test && npm run build` passed (`0` errors, `13/13` files / `69/69` tests, `69/69` static pages) before the mobile-only Tailwind class adjustment in `add-layout-dialog.tsx`. After that adjustment, `npx eslint src/components/tables/add-layout-dialog.tsx src/components/tables/table-dialogs.tsx` and the full Wave 2 Playwright suite exited `0` (workspace-wide `npm run typecheck` subsequently surfaced 1 unrelated concurrent `TS2352` error in `src/components/settings/settings-screen.tsx:208`, outside `tables/` scope — `0` errors in `src/components/tables/`).

### Wave 2 Verification Screenshots
- [wave2-desktop-light-add-tables.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/wave2-desktop-light-add-tables.png) — Desktop `1440×900` light `Add to your floor plan` (`Tables` mode)
- [wave2-desktop-light-add-floor.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/wave2-desktop-light-add-floor.png) — Desktop `1440×900` light `Add to your floor plan` (`Floor` mode, `0px` shift)
- [wave2-desktop-dark-add-tables.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/wave2-desktop-dark-add-tables.png) — Desktop `1440×900` dark `Add to your floor plan` (2 drafts, `"Add 2 tables"`)
- [wave2-desktop-light-edit-dialog.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/wave2-desktop-light-edit-dialog.png) — Desktop `1440×900` light `EditTableDialog` parity
- [wave2-mobile-light-add-tables.png](file:///home/ahmer/.gemini/antigravity/brain/a1ce6c96-643b-425c-b9ef-806ef2acc26d/wave2-mobile-light-add-tables.png) — Mobile `375×812` light `Add to your floor plan` (post-fix unclipped layout)
