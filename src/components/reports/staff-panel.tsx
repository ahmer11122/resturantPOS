"use client";

import type { Totals } from "@/lib/reports-data";
import { fmtValue } from "./report-format";

/** Staff and labour for these dates: who sold the most. */
export function StaffPanel({ cur }: { cur: Totals }) {
  const team = new Set(cur.list.flatMap((x) => x.ops.attendance).filter((p) => p.status !== "Day off").map((p) => p.name)).size;
  const sellers = [...cur.staff.values()].sort((a, z) => z.net - a.net).slice(0, 5);
  const max = sellers[0]?.net || 1;

  return (
    <>
      <div className="mb-3 flex items-baseline gap-2">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Staff & labour</h3>
        {team > 0 && <span className="text-[12.5px] text-muted-foreground">· {team} people on the rota</span>}
      </div>

      <p className="mb-1 text-[13px] font-semibold">Top staff by sales</p>
      {sellers.length ? (
        sellers.map((s, i) => (
          <div key={s.name} className="grid grid-cols-[32px_minmax(0,1fr)_minmax(0,1fr)_90px] items-center gap-3 border-t border-[#f4f1ee] py-2 text-[13.5px] first-of-type:border-t-0 dark:border-white/[0.05]">
            <span className="grid size-8 place-items-center rounded-full bg-[#f4f1ee] text-[11px] font-semibold dark:bg-white/[0.08]">{s.name.split(" ").map((w) => w[0]).join("")}</span>
            <span className="min-w-0">
              <span className="block truncate font-semibold">{s.name}</span>
              <span className="block truncate text-[12px] text-muted-foreground">
                {s.role} · {Math.round(s.orders)} orders
              </span>
            </span>
            <span className="h-[6px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
              <i className="block h-full rounded-full" style={{ width: `${(s.net / max) * 100}%`, background: i ? "#3f3a36" : "#ea580c" }} />
            </span>
            <span className="text-right font-semibold tabular-nums">{fmtValue(s.net, "money")}</span>
          </div>
        ))
      ) : (
        <p className="py-4 text-[13px] text-muted-foreground">No staff sales in these dates.</p>
      )}
    </>
  );
}
