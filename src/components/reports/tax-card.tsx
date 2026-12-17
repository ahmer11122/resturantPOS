"use client";

import { profitAndLoss } from "@/lib/report-catalog/finance";
import { METHODS, type Totals } from "@/lib/reports-data";
import { change, fmtBig, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";

/** Sales tax to file, split by rate, then the books: revenue down to net profit. */
export function TaxCard({ cur, prev }: { cur: Totals; prev: Totals | null }) {
  const taxable = METHODS.reduce((a, m) => a + cur.taxable[m.id], 0);
  const high = (cur.taxable.Cash + cur.taxable.Credit) * 0.16;
  const pl = profitAndLoss(cur);
  const d = prev ? change(cur.tax, prev.tax) : null;

  const groups = [
    {
      title: "Sales tax",
      lines: [
        { label: "Taxable sales", value: taxable },
        { label: "Cash & credit · 16%", value: high },
        { label: "Card, wallet & other", value: cur.tax - high },
      ],
    },
    {
      title: "Accounting",
      lines: [
        { label: "Revenue", value: pl.revenue },
        { label: "Food & packaging cost", value: pl.cogs },
        { label: "Running costs", value: pl.opex },
        { label: "Net profit", value: pl.profit },
      ],
    },
  ];

  return (
    <>
      <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Tax & accounting</h3>

      <div className="mt-3 flex items-center gap-2">
        <b className="text-[22px] leading-none tracking-[-0.03em] tabular-nums">{fmtBig(cur.tax, "money")}</b>
        {d !== null && <Delta value={d} good="none" />}
      </div>
      <p className="mt-1.5 text-[12.5px] text-muted-foreground">Sales tax payable · file by the 15th of next month</p>

      {groups.map((g) => (
        <div key={g.title} className="mt-4">
          <p className="mb-1 text-[13px] font-semibold">{g.title}</p>
          <dl>
            {g.lines.map((x) => (
              <div key={x.label} className="flex items-center gap-2 border-t border-[#f4f1ee] py-[6px] text-[13px] first:border-t-0 dark:border-white/[0.05]">
                <dt className="truncate">{x.label}</dt>
                <dd className="ml-auto shrink-0 font-semibold tabular-nums">{fmtValue(x.value, "money")}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </>
  );
}
