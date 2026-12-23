"use client";

import { useState } from "react";
import { Check, ClipboardCheck, Loader2, RotateCcw, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { catOf, payLabel, type ExpenseRequest } from "@/lib/expenses-data";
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

/** Expenses waiting for a manager decision: approve & pay, approve unpaid, or reject with a required reason. */
export function PendingApprovals({
  requests,
  rejected = [],
  now,
  busyId,
  onApprove,
  onReject,
  onRestore,
}: {
  requests: ExpenseRequest[];
  rejected?: ExpenseRequest[];
  now: number;
  busyId?: string | null;
  onApprove: (r: ExpenseRequest, opts?: { payNow?: number }) => void;
  onReject: (r: ExpenseRequest, reason: string) => void;
  onRestore?: (r: ExpenseRequest) => void;
}) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const total = requests.reduce((a, r) => a + r.amount, 0);

  const openReject = (id: string) => {
    setRejectingId(id);
    setReason("");
  };

  const submitReject = (r: ExpenseRequest) => {
    const trimmed = reason.trim();
    if (!trimmed) return;
    onReject(r, trimmed);
    setRejectingId(null);
    setReason("");
  };

  return (
    <div className="space-y-5">
      <section id="pending-approvals" className={cn(CARD, "scroll-mt-6 px-[22px] py-5")} aria-label="Pending approvals">
        <div className="flex items-start gap-3">
          <div className="mr-auto min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em]">
              Pending approvals
              {requests.length > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ea580c] px-1.5 text-[11.5px] font-semibold text-white tabular-nums">
                  {requests.length}
                </span>
              )}
            </h2>
            <p className={cn("text-[12.5px]", MUTED)}>Expenses waiting for a manager decision</p>
          </div>
          {requests.length > 0 && (
            <span className="inline-flex h-6 items-center rounded-full bg-[#fff1e8] px-2.5 text-[12px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
              {rs(total)}
            </span>
          )}
        </div>

        {requests.length ? (
          <ul className="mt-3">
            {requests.map((r) => {
              const busy = busyId === r.id;
              const isRejecting = rejectingId === r.id;
              return (
                <li
                  key={r.id}
                  className="border-b border-[#f4f1ee] py-3.5 first:pt-2 last:border-b-0 last:pb-0 dark:border-white/[0.05]"
                >
                  <div className="flex items-start gap-3">
                    <Person name={r.by} size="size-9" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-3">
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14px] leading-5 font-semibold tracking-[-0.01em]">{r.what}</span>
                          <span className={cn("mt-0.5 block truncate text-[12.5px]", MUTED)}>
                            {r.vendor} · {catOf(r.cat).name} · {payLabel(r)}
                            {r.repeat ? " · repeats monthly" : ""}
                          </span>
                        </span>
                        <b className="text-[14px] font-semibold tabular-nums">{rs(r.amount)}</b>
                      </div>

                      {r.note && (
                        <p
                          title={`Requested via ${payLabel(r)}`}
                          className={cn(
                            "mt-1.5 rounded-[10px] bg-[#faf8f5] px-2.5 py-1.5 text-[12.5px] leading-[1.45] dark:bg-white/[0.04]",
                            MUTED,
                          )}
                        >
                          {r.note}
                        </p>
                      )}

                      {r.receiptUrl && (
                        <a
                          href={r.receiptUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-2 rounded-lg border border-[#ece8e4] p-1 pr-2.5 text-[12px] font-medium transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#f26b2a]/40 hover:bg-[#fff8f3] dark:border-white/10"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- server uploaded receipt image */}
                          <img src={r.receiptUrl} alt="Receipt preview" className="size-7 rounded object-cover" />
                          View receipt
                        </a>
                      )}

                      {isRejecting ? (
                        <form
                          className="mt-3 flex flex-wrap items-center gap-2"
                          onSubmit={(ev) => {
                            ev.preventDefault();
                            submitReject(r);
                          }}
                        >
                          <Input
                            autoFocus
                            value={reason}
                            onChange={(ev) => setReason(ev.target.value)}
                            placeholder="Reason for rejecting (required)"
                            aria-label="Rejection reason"
                            className="h-9 min-w-[200px] flex-1 rounded-full px-3.5 text-[12.5px]"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRejectingId(null);
                              setReason("");
                            }}
                            className={cn(OUTLINE_SM, "h-8 px-3 text-[12.5px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy || !reason.trim()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out)] outline-none hover:bg-[#b91c1c] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" strokeWidth={2.4} />}
                            Confirm reject
                          </button>
                        </form>
                      ) : (
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-2">
                          <span className={cn("min-w-0 flex-1 truncate text-[12px]", MUTED)}>
                            {firstName(r.by)} · {ago(r.at, now)}
                            {r.dueBy
                              ? ` · due ${new Date(r.dueBy).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
                              : ""}
                          </span>
                          <button
                            type="button"
                            disabled={busy || Boolean(busyId)}
                            onClick={() => openReject(r.id)}
                            className={cn(
                              OUTLINE_SM,
                              "h-8 px-3 text-[12.5px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#fca5a5] hover:text-[#b91c1c] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 dark:hover:text-[#fca5a5]",
                            )}
                          >
                            <X className="size-3.5" strokeWidth={2.4} /> Reject
                          </button>
                          <button
                            type="button"
                            disabled={busy || Boolean(busyId)}
                            onClick={() => onApprove(r, { payNow: 0 })}
                            className={cn(
                              OUTLINE_SM,
                              "h-8 px-3 text-[12.5px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#f2c3a5] hover:bg-[#fff8f3] hover:text-[#c2410c] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
                            )}
                          >
                            Approve unpaid
                          </button>
                          <button
                            type="button"
                            disabled={busy || Boolean(busyId)}
                            onClick={() => onApprove(r, { payNow: r.amount })}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#16a34a] px-3.5 text-[12.5px] font-semibold text-white transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out)] outline-none hover:bg-[#15803d] focus-visible:ring-3 focus-visible:ring-[#16a34a]/30 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" strokeWidth={2.6} />}
                            Approve &amp; pay
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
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

      {rejected.length > 0 && (
        <section className={cn(CARD, "px-[22px] py-5")} aria-label="Rejected requests">
          <div className="flex items-start gap-3">
            <div className="mr-auto min-w-0">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Rejected</h2>
              <p className={cn("text-[12.5px]", MUTED)}>Requests sent back by a manager</p>
            </div>
            <span className={cn("text-[12px] tabular-nums", MUTED)}>
              {rejected.length} {rejected.length === 1 ? "request" : "requests"}
            </span>
          </div>
          <ul className="mt-3">
            {rejected.map((r) => {
              const busy = busyId === r.id;
              return (
                <li
                  key={r.id}
                  className="flex flex-wrap items-start gap-3 border-b border-[#f4f1ee] py-3.5 first:pt-2 last:border-b-0 last:pb-0 dark:border-white/[0.05]"
                >
                  <Person name={r.by} size="size-8" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-semibold">{r.what}</span>
                        <span className={cn("block truncate text-[12.5px]", MUTED)}>
                          {r.vendor} · {catOf(r.cat).name} · {firstName(r.by)}
                          {r.decidedByName ? ` · rejected by ${firstName(r.decidedByName)}` : ""}
                        </span>
                      </span>
                      <b className="text-[13.5px] font-semibold tabular-nums">{rs(r.amount)}</b>
                    </div>
                    {r.note && (
                      <p className={cn("mt-1.5 rounded-[10px] bg-[#fef2f2] px-2.5 py-1.5 text-[12px] text-[#991b1b] dark:bg-red-500/10 dark:text-red-300")}>
                        {r.note}
                      </p>
                    )}
                  </div>
                  {onRestore && (
                    <button
                      type="button"
                      disabled={busy || Boolean(busyId)}
                      onClick={() => onRestore(r)}
                      className={cn(
                        OUTLINE_SM,
                        "h-8 px-3 text-[12.5px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
                      )}
                    >
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                      Restore
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
