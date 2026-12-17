"use client";

import { CUSTOMERS_REPORTS } from "@/lib/report-catalog/customers";
import type { ReportCtx } from "@/lib/report-core";
import type { Totals } from "@/lib/reports-data";
import { change, fmtBig, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";

const report = CUSTOMERS_REPORTS.find((r) => r.id === "top-customers")!;

/** The customer report in brief: how many came, how many came back, and the five who spent most. */
export function CustomerCard({ cur, prev, now }: { cur: Totals; prev: Totals | null; now: Date }) {
  // the same figures as the full report, which only needs these dates, the ones before and today
  const data = report.build!({ cur, before: prev, now } as ReportCtx);
  const kpi = (id: string) => data.kpis.find((k) => k.id === id)!;
  const n = kpi("n");
  const d = prev ? change(n.value, n.prev) : null;

  return (
    <>
      <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Customer report</h3>

      <div className="mt-3 flex items-center gap-2">
        <b className="text-[22px] leading-none tracking-[-0.03em] tabular-nums">{fmtValue(n.value, "count")}</b>
        {d !== null && <Delta value={d} />}
      </div>
      <p className="mt-1.5 text-[12.5px] text-muted-foreground">Known customers in these dates</p>

      <div className="mt-3.5 grid grid-cols-2 gap-2">
        {[
          { label: "Came back", value: `${kpi("repeat").value.toFixed(0)}%` },
          { label: "Spend per customer", value: fmtBig(kpi("avg").value, "money") },
        ].map((x) => (
          <div key={x.label} className="min-w-0 rounded-[12px] bg-[#faf8f5] px-2.5 py-2 dark:bg-white/[0.04]">
            <p className="truncate text-[11.5px] text-muted-foreground">{x.label}</p>
            <p className="mt-0.5 truncate text-[14px] font-bold tabular-nums">{x.value}</p>
          </div>
        ))}
      </div>

      <p className="mt-4 mb-1 text-[13px] font-semibold">Top customers</p>
      {data.rows.length ? (
        <ul>
          {data.rows.slice(0, 5).map((r) => (
            <li key={r.id} className="flex items-center gap-2 border-t border-[#f4f1ee] py-[7px] text-[13px] first:border-t-0 dark:border-white/[0.05]">
              <span className="truncate">{r.label}</span>
              <span className="ml-auto shrink-0 text-[12px] text-muted-foreground tabular-nums">{String(r.cells.orders)} orders</span>
              <span className="w-[76px] shrink-0 text-right font-semibold tabular-nums">{fmtValue(r.cells.spend, "money")}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2 text-[13px] text-muted-foreground">No known customers in these dates.</p>
      )}
    </>
  );
}
