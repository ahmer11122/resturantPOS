"use client";

import { INVENTORY } from "@/lib/report-catalog/inventory";
import type { ReportCtx } from "@/lib/report-core";
import type { ReportFilter, Totals } from "@/lib/reports-data";
import { cn } from "@/lib/utils";
import { change, fmtBig } from "./report-format";
import { Delta } from "./report-kpis";

const foodCost = (t: Totals) => [...t.items.values()].reduce((a, x) => a + x.cost, 0);
const share = (t: Totals) => (t.net ? (foodCost(t) / t.net) * 100 : 0);
const stockReport = INVENTORY.find((r) => r.id === "stock-levels")!;

/** Food cost for these dates, then the shelf as it stands now: its value and what is running out. */
export function InventoryCard({ cur, prev, now, filter }: { cur: Totals; prev: Totals | null; now: Date; filter: ReportFilter }) {
  // the same figures as the stock report, which only needs today and the branch filter
  const stock = stockReport.build!({ now, filter } as ReportCtx);
  const kpi = (id: string) => stock.kpis.find((k) => k.id === id)?.value ?? 0;
  const short = stock.rows.filter((r) => r.cells.status === "Low" || r.cells.status === "Out of stock");
  const d = prev ? change(share(cur), share(prev)) : null;

  return (
    <>
      <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Inventory & food cost</h3>

      <div className="mt-3 flex items-center gap-2">
        <b className="text-[22px] leading-none tracking-[-0.03em] tabular-nums">{share(cur).toFixed(1)}%</b>
        {d !== null && <Delta value={d} good="down" />}
      </div>
      <p className="mt-1.5 text-[12.5px] text-muted-foreground">Food cost of sales · {fmtBig(foodCost(cur), "money")}</p>

      <div className="mt-3.5 grid grid-cols-3 gap-2">
        {[
          { label: "Stock value", value: fmtBig(kpi("value"), "money"), tone: "" },
          { label: "Low stock", value: String(kpi("low")), tone: "text-[#b45309] dark:text-[#fbbf24]" },
          { label: "Out of stock", value: String(kpi("out")), tone: "text-[#b91c1c] dark:text-[#f87171]" },
        ].map((x) => (
          <div key={x.label} className="min-w-0 rounded-[12px] bg-[#faf8f5] px-2.5 py-2 dark:bg-white/[0.04]">
            <p className="truncate text-[11.5px] text-muted-foreground">{x.label}</p>
            <p className={cn("mt-0.5 truncate text-[14px] font-bold tabular-nums", x.tone)}>{x.value}</p>
          </div>
        ))}
      </div>

      <p className="mt-4 mb-1 text-[13px] font-semibold">Order now</p>
      {short.length ? (
        <ul>
          {short.slice(0, 5).map((r) => {
            const out = r.cells.status === "Out of stock";
            return (
              <li key={r.id} className="flex items-center gap-2 border-t border-[#f4f1ee] py-[7px] text-[13px] first:border-t-0 dark:border-white/[0.05]">
                <i className="size-2 shrink-0 rounded-full" style={{ background: out ? "#c94a4a" : "#e8912d" }} />
                <span className="truncate">{r.label}</span>
                <span className="ml-auto shrink-0 text-[12px] text-muted-foreground tabular-nums">{out ? "Out" : `${r.cells.onHand} left`}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-2 text-[13px] text-muted-foreground">Nothing is running low.</p>
      )}
    </>
  );
}
