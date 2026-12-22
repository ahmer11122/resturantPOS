"use client";

import { Check, ClipboardCheck, X } from "lucide-react";
import { BRANCH_SHORT, catOf, payLabel, type ExpenseRequest } from "@/lib/expenses-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CARD, OUTLINE_SM, Person, firstName } from "./expense-bits";

const MUTED = "text-muted-foreground";

/** "2 h ago", "Yesterday": how long a request has been waiting. */
function ago(at: number, now: number) {
  const mins = Math.max(1, Math.round((now - at) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}

/** Expenses the team asked to spend, waiting for a manager: approve turns one into an expense, reject sends it back. */
export function PendingApprovals({ requests, now, onApprove, onReject }: { requests: ExpenseRequest[]; now: number; onApprove: (r: ExpenseRequest) => void; onReject: (r: ExpenseRequest) => void }) {
  const total = requests.reduce((a, r) => a + r.amount, 0);
  return (
    <section id="pending-approvals" className={cn(CARD, "scroll-mt-6 px-[22px] py-5")} aria-label="Pending approvals">
      <div className="flex items-start gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em]">
            Pending approvals
            {requests.length > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ea580c] px-1.5 text-[11.5px] font-semibold text-white tabular-nums">{requests.length}</span>}
          </h2>
          <p className={cn("text-[12.5px]", MUTED)}>Expenses the team asked to spend</p>
        </div>
        {requests.length > 0 && <span className="inline-flex h-6 items-center rounded-full bg-[#fff1e8] px-2.5 text-[12px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">{rs(total)}</span>}
      </div>

      {requests.length ? (
        <ul className="mt-3">
          {requests.map((r) => (
            <li key={r.id} className="border-b border-[#f4f1ee] py-3.5 first:pt-2 last:border-b-0 last:pb-0 dark:border-white/[0.05]">
              <div className="flex items-start gap-3">
                <Person name={r.by} size="size-9" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] leading-5 font-semibold tracking-[-0.01em]">{r.what}</span>
                      <span className={cn("mt-0.5 block truncate text-[12.5px]", MUTED)}>
                        {r.vendor} · {catOf(r.cat).name} · {payLabel(r)}
                      </span>
                    </span>
                    <b className="text-[14px] font-semibold tabular-nums">{rs(r.amount)}</b>
                  </div>
                  <p title={`Paid from ${payLabel(r)} · ${BRANCH_SHORT[r.branch]}`} className={cn("mt-1.5 rounded-[10px] bg-[#faf8f5] px-2.5 py-1.5 text-[12.5px] leading-[1.45] dark:bg-white/[0.04]", MUTED)}>{r.note}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
                    <span className={cn("min-w-0 flex-1 truncate text-[12px]", MUTED)}>
                      {firstName(r.by)} · {ago(r.at, now)}
                    </span>
                    <button type="button" onClick={() => onReject(r)} className={cn(OUTLINE_SM, "h-8 px-3 text-[12.5px] font-semibold hover:border-[#fca5a5] hover:text-[#b91c1c] dark:hover:text-[#fca5a5]")}>
                      <X className="size-3.5" strokeWidth={2.4} /> Reject
                    </button>
                    <button type="button" onClick={() => onApprove(r)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#16a34a] px-3.5 text-[12.5px] font-semibold text-white transition-colors outline-none hover:bg-[#15803d] focus-visible:ring-3 focus-visible:ring-[#16a34a]/30">
                      <Check className="size-3.5" strokeWidth={2.6} /> Approve &amp; pay
                    </button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center px-4 py-9 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#ecfdf3] text-[#16a34a] dark:bg-[#16a34a]/15">
            <ClipboardCheck className="size-5" />
          </span>
          <p className="mt-3 text-[14px] font-medium">You are all caught up</p>
          <p className={cn("mt-1 text-[12.5px]", MUTED)}>New requests from the team show up here.</p>
        </div>
      )}
    </section>
  );
}
