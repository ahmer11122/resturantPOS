# Restaurant POS

A point-of-sale and back-office system for multi-branch restaurants, built with Next.js, React, TypeScript and
Tailwind CSS. The demo restaurant is **Spice Route** (three branches in Lahore, prices in PKR).

> **Status:** front-end in progress. All figures are demo data (`src/lib/*-data.ts`), generated around the current
> date; they will be replaced with API calls once the backend exists. Most changes live in memory and reset on reload;
> settings, report pins and the signed-in session are kept in the browser.

## Sign in

The app opens on a PIN pad. Enter **1234** (the demo PIN) and press **Login**: you are signed in as the manager and
every screen is open. The team list beside the pad is for reference only; names are not tapped.

## Modules

| Route | Module | What it does |
|---|---|---|
| `/` | Dashboard | Live orders, sales today, top dishes, expenses, kitchen and floor at a glance |
| `/pos` | Order (POS terminal) | Order queues, menu with photos and offers, cart, dine-in / takeaway / delivery, promo codes, payment |
| `/bills` | Bills | Bill history, details, edit and reprint |
| `/tables` | Tables & floor | Floor plan by area, table status, seat / move / bill / clean, layout editor |
| `/kitchen` | Kitchen display (KDS) | Tickets by station, prep timers, New → Cooking → Ready board |
| `/reservations` | Reservations | Day list, timeline and calendar, deposits, no-shows |
| `/menu`, `/items` | Menu & items | Sections, dishes, sizes, add-ons and deals |
| `/stock` | Stock | Stock levels, days left, low stock & reorder, add / receive stock |
| `/expenses` | Expenses | Ledger, categories, vendor dues and upcoming bills |
| `/reports` | Reports | 40+ reports (sales, menu, payments, audit, inventory, staff, customers, tax) with filters, comparison, Excel / CSV / PDF / thermal export and scheduled emails |
| `/staff` | Staff | Team, shifts, roles and permissions, PIN reset |
| `/settings` | Settings | Restaurant profile, orders, billing, tax and service charges, printers, security and more |

## Getting started

Requires Node.js 20 or later.

```bash
npm install
npm run dev        # http://localhost:3000
```

## Commands

```bash
npm run dev        # development server
npm run build      # production build
npm run start      # serve the production build
npm run typecheck  # TypeScript (tsc)
npm run lint       # ESLint
```

## Stack

| Library | Used for |
|---|---|
| Next.js 16 (App Router, Turbopack) | App framework, routing and build |
| React 19 | UI |
| TypeScript | Type checking (see note below) |
| Tailwind CSS 4 | Styling; theme tokens in `src/app/globals.css` |
| shadcn/ui (Radix) | Base components in `src/components/ui` |
| Lucide | Icons |
| Motion, GSAP | Animations and number count-ups |
| Three.js + React Three Fiber | 3D touches on the dashboard |
| Recharts | Charts |

## Project structure

```
src/app/(app)/            routes; layout.tsx is the shared shell (top bar, side nav, providers, sign-in gate)
src/components/<screen>/  one folder per screen: bills, dashboard, expenses, items, kitchen, login, menu,
                          overview, pos, reports, reservations, settings, staff, stock, tables, terminal
src/components/ui/        shadcn components
src/components/           shell pieces: app-shell, side-nav, screen-heading, scroll-rail, pager
src/lib/                  demo data (*-data.ts), menu and charges, report definitions (report-catalog/),
                          settings, session, formatting helpers
```

Screens share state through the shell, so the branch, live sales, kitchen tickets, table status and the open order
survive moving between them: tickets sent from the POS appear in the kitchen, the first ticket for a table seats it on
the floor plan, and paying the bill sends the table to cleaning.

Charges (service charge, delivery fee, sales tax, discount presets) live in `CHARGES` in `src/lib/menu-data.ts` and can
be changed in Settings. The tax rate is a placeholder: set it to your province's rules before going live.

## TypeScript note

TypeScript 7 ships without a programmatic API, which typescript-eslint and Next.js still need. `package.json` therefore
aliases `@typescript/native` → `typescript@7` (the `tsc` command) and `typescript` → `@typescript/typescript6` (the API
for ESLint and Next.js).

## Windows note

If a tool that runs `npm install` internally (create-next-app, `shadcn add`) fails with `spawn cmd.exe ENOENT`, run it
from Git Bash with:

```bash
export npm_config_script_shell="C:\\Program Files\\Git\\bin\\bash.exe"
export PATHEXT=";.COM;.EXE;.BAT;.CMD"
npx shadcn@4.23.0 add <component>
```
