"use client";

import type { Row } from "@/lib/report-defs";
import { change, fmtBig, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";

/** How customers paid: a ring of each method's share, then the money and number of payments for each. */
export function PaymentMix({ rows }: { rows: Row[] }) {
  const list = rows
    .map((r) => ({ id: r.id, label: r.label, color: r.dot ?? "#78716c", amount: Number(r.cells.amount) || 0, count: Math.round(Number(r.cells.count) || 0), before: r.prev?.amount }))
    .sort((a, z) => z.amount - a.amount);
  const total = list.reduce((a, x) => a + x.amount, 0);
  const most = [...list].sort((a, z) => z.count - a.count)[0];
  const R = 52,
    C = 2 * Math.PI * R;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Payment methods</h3>
        <span className="flex-1" />
        {total > 0 && most && (
          <span className="rounded-full bg-[#fff1e6] px-2.5 py-1 text-[12px] font-semibold text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
            Most used: {most.label} · {most.count.toLocaleString("en-PK")} payments
          </span>
        )}
      </div>
      {total > 0 ? (
        <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-8">
          <div className="relative shrink-0">
            <svg width={168} height={168} viewBox="0 0 128 128" role="img" aria-label="Share of takings by payment method">
              {list.map((x, i) => {
                const len = (x.amount / total) * C;
                const start = (list.slice(0, i).reduce((a, y) => a + y.amount, 0) / total) * C;
                return <circle key={x.id} cx={64} cy={64} r={R} fill="none" stroke={x.color} strokeWidth={18} strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`} strokeDashoffset={-start} transform="rotate(-90 64 64)" />;
              })}
            </svg>
            <div className="absolute inset-0 grid place-content-center text-center">
              <span className="text-[11.5px] text-muted-foreground">Total</span>
              <b className="text-[16px] tracking-[-0.03em] tabular-nums">{fmtBig(total, "money")}</b>
            </div>
          </div>
          <ul className="w-full min-w-0 flex-1">
            {list.map((x) => (
              <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_44px_96px_auto] items-center gap-3 border-t border-[#f4f1ee] py-2 text-[13.5px] first:border-t-0 dark:border-white/[0.05]">
                <span className="flex min-w-0 items-center gap-2">
                  <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: x.color }} />
                  <span className="truncate font-semibold">{x.label}</span>
                  <span className="hidden shrink-0 text-[12px] text-muted-foreground tabular-nums md:inline">{x.count.toLocaleString("en-PK")} payments</span>
                </span>
                <span className="text-right text-muted-foreground tabular-nums">{((x.amount / total) * 100).toFixed(0)}%</span>
                <span className="text-right font-semibold tabular-nums">{fmtValue(x.amount, "money")}</span>
                <span className="flex w-[62px] justify-end">{x.before !== undefined && <Delta value={change(x.amount, x.before)} />}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No payments in these dates.</p>
      )}
    </>
  );
}
