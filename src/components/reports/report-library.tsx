"use client";

import { useState } from "react";
import { Boxes, ChefHat, ChevronDown, ChevronRight, IdCard, Landmark, Lock, ReceiptText, Search, ShieldAlert, Star, UsersRound, UtensilsCrossed, Wallet, X, type LucideIcon } from "lucide-react";
import { canAccessReport, CATEGORIES, REPORTS, type CategoryId } from "@/lib/report-defs";
import type { Perm } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";

export const CATEGORY_ICON: Record<CategoryId, LucideIcon> = {
  sales: ReceiptText,
  menu: UtensilsCrossed,
  payments: Wallet,
  audit: ShieldAlert,
  inventory: Boxes,
  staff: IdCard,
  operations: ChefHat,
  customers: UsersRound,
  finance: Landmark,
};

/** How often a pinned report is usually read, shown beside it. */
const CADENCE: Record<string, string> = { "kpi-dashboard": "Daily", "sales-summary": "Daily", "z-report": "Daily", "x-report": "Each shift", "item-sales": "Weekly", "stock-levels": "Daily", "tax-summary": "Monthly", pnl: "Monthly" };

/** The list of every report on the left: pinned ones first, then the catalogue by category. */
export function ReportLibrary({ current, pins, onPick, perms, className }: { current: string; pins: string[]; onPick: (id: string) => void; perms: readonly Perm[] | undefined; className?: string }) {
  const currentCat = REPORTS.find((r) => r.id === current)?.category ?? "sales";
  const [open, setOpen] = useState<Set<CategoryId>>(() => new Set([currentCat]));
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const found = query ? REPORTS.filter((r) => r.title.toLowerCase().includes(query) || r.description.toLowerCase().includes(query)) : [];
  const toggle = (c: CategoryId) => setOpen((s) => (s.has(c) ? new Set([...s].filter((x) => x !== c)) : new Set([...s, c])));

  const Kid = ({ id }: { id: string }) => {
    const r = REPORTS.find((x) => x.id === id)!;
    const on = id === current;
    return (
      <button
        type="button"
        onClick={() => onPick(id)}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex w-full items-center gap-2 rounded-[10px] px-2.5 py-[7px] text-left text-[13.5px] transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
          on ? "bg-[#fff3ea] font-semibold text-[#c2410c] shadow-[inset_0_0_0_1px_#fbd9c2] dark:bg-[#f26b2a]/15 dark:text-[#fdba74] dark:shadow-none" : "text-[#44403c] hover:bg-[#faf6f2] dark:text-white/75 dark:hover:bg-white/[0.05]",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{r.title}</span>
        {(r.locked || !canAccessReport(perms, r.id)) && <Lock className="size-3.5 shrink-0 text-[#c9c1ba]" aria-label="Not open to your role" />}
        {r.live ? (
          <span className="size-1.5 shrink-0 rounded-full bg-[#22c55e]" title="Live SQL data" aria-label="Live" />
        ) : (
          <span className="rounded-full bg-[#f5f5f4] px-1.5 py-px text-[10px] font-semibold text-[#78716c] dark:bg-white/10 dark:text-white/55">Soon</span>
        )}
      </button>
    );
  };

  return (
    <nav aria-label="Reports" className={cn("flex flex-col", className)}>
      <label className="relative block">
        <Search className={`${SEARCH_FIELD_ICON}`} />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQ("")}
          placeholder="Find a report"
          aria-label="Find a report"
          className={`${SEARCH_FIELD} h-10 pr-9`}
        />
        {q && (
          <button type="button" aria-label="Clear" onClick={() => setQ("")} className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.95]">
            <X className="size-3.5" />
          </button>
        )}
      </label>

      {query ? (
        <div className="mt-3 flex flex-col gap-0.5">
          <p className="mx-2 mb-1 text-[11.5px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">{found.length ? `${found.length} found` : "No report matches"}</p>
          {found.map((r) => (
            <Kid key={r.id} id={r.id} />
          ))}
        </div>
      ) : (
        <>
          {pins.length > 0 && (
            <>
              <p className="mx-2 mt-5 mb-1.5 text-[11.5px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">Pinned</p>
              {pins.map((id) => {
                const r = REPORTS.find((x) => x.id === id);
                if (!r) return null;
                return (
                  <button key={id} type="button" onClick={() => onPick(id)} className={cn("flex items-center gap-2.5 rounded-[11px] px-2 py-2 text-left text-[13.5px] font-medium transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf6f2] active:scale-[0.97] dark:hover:bg-white/[0.05]", id === current && "text-[#c2410c] dark:text-[#fdba74]")}>
                    <Star className="size-[15px] shrink-0 fill-[#fcd34d] text-[#f59e0b]" />
                    <span className="min-w-0 flex-1 truncate">{r.title}</span>
                    {CADENCE[id] && <span className="text-[11.5px] font-medium text-[#a8a29e]">{CADENCE[id]}</span>}
                  </button>
                );
              })}
            </>
          )}

          <p className="mx-2 mt-5 mb-1.5 flex text-[11.5px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase">
            All reports<span className="ml-auto font-medium tracking-normal normal-case">{REPORTS.length}</span>
          </p>
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICON[c.id];
            const list = REPORTS.filter((r) => r.category === c.id);
            const isOpen = open.has(c.id);
            return (
              <div key={c.id}>
                <button type="button" aria-expanded={isOpen} onClick={() => toggle(c.id)} className="flex w-full items-center gap-[11px] rounded-[12px] px-2 py-[6px] text-left text-[14px] font-[550] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf6f2] active:scale-[0.98] dark:hover:bg-white/[0.04]">
                  <span className={cn("grid size-8 shrink-0 place-items-center rounded-full border text-[#c2410c] dark:text-[#fdba74]", isOpen ? "border-[#fbd9c2] bg-[#fff3ea] dark:border-[#f26b2a]/30 dark:bg-[#f26b2a]/15" : "border-[#ece8e4] bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]")}>
                    <Icon className="size-[15px]" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <span className="text-[12px] font-medium text-muted-foreground">{list.length}</span>
                  {isOpen ? <ChevronDown className="size-[15px] text-[#a8a29e]" /> : <ChevronRight className="size-[15px] text-[#a8a29e]" />}
                </button>
                {isOpen && (
                  <div className="my-1 ml-6 flex flex-col gap-0.5 border-l border-[#ece8e4] pl-3.5 dark:border-white/10">
                    {list.map((r) => (
                      <Kid key={r.id} id={r.id} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </nav>
  );
}
