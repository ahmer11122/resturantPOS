"use client";

import { useRef, useState } from "react";
import { Camera, Check, FileCheck2, Loader2, Trash2, X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { branchLabel, catOf, clock, dueWords, owedOf, paidOf, PAY, type Expense, type PayId } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { CatIcon, OUTLINE, PayTag, Person, PRIMARY } from "./expense-bits";

const PAY_CHOICES: PayId[] = ["drawer", "petty", "bank", "jazz", "card"];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-4 border-t border-[#f4f1ee] px-4 py-2.5 text-[13.5px] first:border-t-0 dark:border-white/[0.06]">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right font-medium">{children}</span>
    </div>
  );
}

/** One expense in full: its receipt, who paid whom and how, with delete. */
export function ExpenseDetailSheet({
  expense: e,
  branchName,
  now,
  onClose,
  onAttach,
  onDelete,
  onSettle,
}: {
  expense: Expense;
  branchName?: string;
  now: number;
  onClose: () => void;
  onAttach: (e: Expense, f: File) => Promise<void> | void;
  onDelete: (e: Expense) => Promise<void> | void;
  onSettle: (e: Expense, amount: number, pay: PayId) => Promise<boolean | void> | boolean | void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"attach" | "delete" | "settle" | null>(null);
  const [give, setGive] = useState("");
  const [giveFocused, setGiveFocused] = useState(false);
  const [from, setFrom] = useState<PayId>("bank");
  const owed = owedOf(e);
  const paid = paidOf(e);
  const credit = e.payments !== undefined || owed > 0;
  const typed = parseMoney(give);
  const amount = give.trim() ? typed : owed;
  const bad = amount <= 0 || amount > owed;
  const when = e.dueBy && owed ? dueWords(e.dueBy, now) : null;
  const file = useRef<HTMLInputElement>(null);
  const c = catOf(e.cat);
  const date = new Date(e.at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="gap-0 p-0 data-[side=right]:w-[min(460px,100vw)] data-[side=right]:sm:max-w-none">
        <div className="flex items-start gap-3.5 border-b px-6 py-5">
          <CatIcon cat={e.cat} className="size-11 [&_svg]:size-[18px]" />
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate text-[18px] font-semibold tracking-[-0.02em]">{e.what}</SheetTitle>
            <SheetDescription className="mt-0.5 truncate text-[13px]">
              {e.vendor} · {c.name}
            </SheetDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="size-[18px]" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <p className="text-[32px] leading-none font-semibold tracking-[-0.04em] tabular-nums">{rs(e.amount)}</p>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {date} · {clock(e.at)}
          </p>

          {/* what is paid and what is still owed, for things bought on credit */}
          {credit && (
            <div className="mt-5 rounded-2xl p-4 ring-1 ring-[#ece8e4] dark:ring-white/[0.08]">
              <div className="flex items-center gap-2">
                <h3 className="mr-auto text-[14px] font-semibold tracking-[-0.01em]">Payment</h3>
                {owed ? (
                  when?.late ? (
                    <span className="rounded-full bg-[#fef2f2] px-2.5 py-0.5 text-[12px] font-semibold text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">{when.text}</span>
                  ) : (
                    <span className="rounded-full bg-[#fff7e6] px-2.5 py-0.5 text-[12px] font-semibold text-[#b45309] dark:bg-amber-500/15 dark:text-amber-300">{when ? when.text : "Part paid"}</span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfdf3] px-2.5 py-0.5 text-[12px] font-semibold text-[#15803d] dark:bg-green-500/15 dark:text-green-400">
                    <Check className="size-3" strokeWidth={3} /> Paid in full
                  </span>
                )}
              </div>
              <dl className="mt-3 grid grid-cols-3 divide-x divide-[#f1eeeb] rounded-xl bg-[#faf8f5] dark:divide-white/10 dark:bg-white/[0.04]">
                {[
                  { k: "Total", v: e.amount, tone: "" },
                  { k: "Paid", v: paid, tone: "text-[#15803d] dark:text-[#4ade80]" },
                  { k: "Remaining", v: owed, tone: owed ? "text-[#c2410c] dark:text-[#fdba74]" : "" },
                ].map((c) => (
                  <div key={c.k} className="min-w-0 px-3 py-2.5">
                    <dt className="text-[11.5px] font-medium text-muted-foreground">{c.k}</dt>
                    <dd className={cn("mt-0.5 truncate text-[14.5px] font-semibold tracking-[-0.01em] tabular-nums", c.tone)}>{rs(c.v)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#fde3d0] dark:bg-white/[0.08]" role="img" aria-label={`${Math.round((paid / e.amount) * 100)}% paid`}>
                <span className="block h-full rounded-full bg-[#16a34a]" style={{ width: `${(paid / e.amount) * 100}%` }} />
              </div>
              {e.dueBy && owed > 0 && <p className="mt-2 text-[12.5px] text-muted-foreground">Pay the rest by {new Date(e.dueBy).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}.</p>}

              {owed > 0 && (
                <form
                  className="mt-4 border-t border-[#f1eeeb] pt-4 dark:border-white/[0.06]"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    if (bad || busy) return;
                    setBusy("settle");
                    void Promise.resolve(onSettle(e, amount, from))
                      .then((res) => {
                        if (res !== false) setGive("");
                      })
                      .finally(() => setBusy(null));
                  }}
                >
                  <label htmlFor="pay-amount" className="text-[13px] font-semibold">
                    Record a payment
                  </label>
                  <div className="mt-2 flex items-center gap-2">
                    <div className={cn("flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border bg-white px-3 transition-[border-color,box-shadow] focus-within:border-[#ea580c] focus-within:shadow-[0_0_0_4px_rgba(234,88,12,0.12)] dark:bg-white/[0.03]", give.trim() && bad ? "border-[#ef4444]" : "border-[#e7e2dd] dark:border-white/10")}>
                      <span className="text-[13px] font-medium text-muted-foreground">Rs</span>
                      <input
                        id="pay-amount"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder={owed.toLocaleString("en-PK")}
                        value={giveFocused ? give : typed ? typed.toLocaleString("en-PK") : ""}
                        onFocus={() => setGiveFocused(true)}
                        onBlur={() => setGiveFocused(false)}
                        onChange={(ev) => setGive(cleanMoneyInput(ev.target.value, 9))}
                        className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold tabular-nums outline-none placeholder:text-[#c9c1b9]"
                      />
                    </div>
                    <button type="button" onClick={() => setGive(String(owed))} className="h-11 shrink-0 rounded-xl border border-[#ece8e4] px-3 text-[12.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:hover:bg-white/[0.05]">
                      Pay all
                    </button>
                  </div>
                  {give.trim() && amount > owed && <p className="mt-1.5 text-[12.5px] text-[#b91c1c] dark:text-[#fca5a5]">Only {rs(owed)} is left to pay.</p>}
                  <label htmlFor="pay-from" className="mt-3 block text-[12.5px] font-medium text-muted-foreground">
                    Paid from
                  </label>
                  <select id="pay-from" value={from} onChange={(ev) => setFrom(ev.target.value as PayId)} className="mt-1.5 h-11 w-full rounded-xl border border-input bg-transparent px-3 text-[14px] outline-none focus-visible:border-[#f26b2a] dark:bg-input/30">
                    {PAY_CHOICES.map((p) => (
                      <option key={p} value={p}>
                        {PAY[p].name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" disabled={bad || Boolean(busy)} className={cn(PRIMARY, "mt-3 w-full justify-center transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
                    {busy === "settle" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                    {busy === "settle" ? "Recording..." : bad ? "Record payment" : `Record payment \u00b7 ${rs(amount)}`}
                  </button>
                </form>
              )}

              {e.payments && e.payments.length > 0 && (
                <div className="mt-4 border-t border-[#f1eeeb] pt-3 dark:border-white/[0.06]">
                  <p className="text-[12px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">Payments made</p>
                  <ul className="mt-1.5">
                    {e.payments.map((p, i) => (
                      <li key={`${p.at}-${i}`} className="flex items-center gap-2 py-1.5 text-[13px]">
                        <span className="text-muted-foreground tabular-nums">{new Date(p.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
                        <span className="mr-auto min-w-0 truncate text-[#44403c] dark:text-white/75">{PAY[p.pay].name}</span>
                        <b className="font-semibold tabular-nums">{rs(p.amount)}</b>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* the receipt */}
          <div className="mt-5">
            {e.receiptUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- a local photo taken in this session
              <img src={e.receiptUrl} alt={`Receipt for ${e.what}`} className="max-h-[320px] w-full rounded-2xl bg-[#f7f3ef] object-contain dark:bg-white/[0.04] ring-1 ring-[#ece8e4] dark:ring-white/10" />
            ) : e.receipt ? (
              <div className="flex items-center gap-3 rounded-2xl bg-[#f7faf8] p-4 ring-1 ring-[#dcefe3] dark:bg-[#16a34a]/10 dark:ring-[#16a34a]/20">
                <span className="grid size-10 place-items-center rounded-xl bg-white text-[#15803d] ring-1 ring-[#dcefe3] dark:bg-white/5 dark:ring-0 dark:text-[#86efac]">
                  <FileCheck2 className="size-[18px]" />
                </span>
                <span>
                  <span className="block text-[13.5px] font-semibold">Receipt on file</span>
                  <span className="mt-0.5 block text-[12.5px] text-muted-foreground">Checked when it was added</span>
                </span>
              </div>
            ) : (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => file.current?.click()}
                className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-[#f3cf93] bg-[#fffbeb] p-4 text-left transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fef3c7] active:scale-[0.985] disabled:opacity-60 dark:border-[#d97706]/40 dark:bg-[#d97706]/10"
              >
                <span className="grid size-10 place-items-center rounded-xl bg-white text-[#b45309] ring-1 ring-[#fde68a] dark:bg-white/5 dark:ring-0 dark:text-[#fcd34d]">
                  {busy === "attach" ? <Loader2 className="size-[18px] animate-spin" /> : <Camera className="size-[18px]" />}
                </span>
                <span>
                  <span className="block text-[13.5px] font-semibold text-[#92400e] dark:text-[#fbbf24]">
                    {busy === "attach" ? "Uploading receipt..." : "No receipt yet"}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] text-[#a16207] dark:text-[#fbbf24]/70">Take or upload a photo (max 5 MB)</span>
                </span>
              </button>
            )}
            <input
              ref={file}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(ev) => {
                const f = ev.target.files?.[0];
                if (f) {
                  setBusy("attach");
                  void Promise.resolve(onAttach(e, f)).finally(() => setBusy(null));
                }
                ev.target.value = "";
              }}
            />
          </div>

          <div className="mt-5 overflow-hidden rounded-2xl ring-1 ring-[#ece8e4] dark:ring-white/[0.08]">
            <Row label="Category">
              <c.icon className="size-[15px] text-[#e2541b]" strokeWidth={1.9} />
              {c.name}
            </Row>
            <Row label="Branch">{branchLabel(e.branch, branchName)}</Row>
            <Row label="Paid from">
              <PayTag e={e} className="justify-end" />
            </Row>
            <Row label="Added by">
              <Person name={e.by} size="size-6" />
              {e.by}
            </Row>
            {e.repeat && <Row label="Repeats">Every month</Row>}
            {e.note && <Row label="Note">{e.note}</Row>}
          </div>
        </div>

        <div className="flex gap-2.5 border-t px-6 py-4">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => {
              if (!confirm) {
                setConfirm(true);
                return;
              }
              setBusy("delete");
              void Promise.resolve(onDelete(e)).finally(() => {
                setBusy(null);
                setConfirm(false);
              });
            }}
            onBlur={() => setConfirm(false)}
            className={cn(
              OUTLINE,
              "flex-1 justify-center transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50",
              confirm ? "border-[#dc2626] bg-[#dc2626] text-white hover:border-[#b91c1c] hover:bg-[#b91c1c]" : "hover:border-[#dc2626]/35 hover:bg-[#fff0f0] hover:text-[#b91c1c] dark:hover:bg-red-500/10 dark:hover:text-[#fca5a5]",
            )}
          >
            {busy === "delete" ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            {busy === "delete" ? "Deleting..." : confirm ? "Tap again to delete" : "Delete"}
          </button>
          <button type="button" onClick={onClose} className={cn(OUTLINE, "flex-1 justify-center border-[#1c1917] bg-[#1c1917] text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#292524] hover:bg-[#292524] active:scale-[0.97] dark:border-white dark:bg-white dark:text-[#1c1917]")}>
            Done
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
