"use client";

import { expensesOf } from "@/lib/report-catalog/finance";
import type { Totals } from "@/lib/reports-data";
import { change, fmtBig, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";

const COLORS = ["#ea580c", "#3b7ddd", "#8b5cc7", "#2f9e63", "#a8a29e"];
const sum = (l: { amount: number }[]) => l.reduce((a, x) => a + x.amount, 0);

/** The expense report in brief: the total, then the four biggest costs and everything else. */
export function ExpenseCard({ cur, prev }: { cur: Totals; prev: Totals | null }) {
  const all = [...expensesOf(cur)].sort((a, z) => z.amount - a.amount);
  const total = sum(all);
  const rest = sum(all.slice(4));
  const lines = [...all.slice(0, 4), ...(rest > 0 ? [{ id: "rest", label: "Everything else", amount: rest }] : [])];
  const d = prev ? change(total, sum(expensesOf(prev))) : null;

  return (
    <>
      <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Expense report</h3>
      <div className="mt-2.5 flex items-center gap-2">
        <b className="text-[22px] leading-none tracking-[-0.03em] tabular-nums">{fmtBig(total, "money")}</b>
        {d !== null && <Delta value={d} good="down" />}
      </div>
      {total > 0 && (
        <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full">
          {lines.map((x, i) => (
            <i key={x.id} style={{ width: `${(x.amount / total) * 100}%`, background: COLORS[i] }} />
          ))}
        </div>
      )}
      <ul className="mt-2">
        {lines.map((x, i) => (
          <li key={x.id} className="flex items-center gap-2 border-t border-[#f4f1ee] py-[7px] text-[13px] first:border-t-0 dark:border-white/[0.05]">
            <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: COLORS[i] }} />
            <span className="truncate">{x.label}</span>
            <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">{total ? ((x.amount / total) * 100).toFixed(0) : 0}%</span>
            <span className="w-[86px] shrink-0 text-right font-semibold tabular-nums">{fmtValue(x.amount, "money")}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
