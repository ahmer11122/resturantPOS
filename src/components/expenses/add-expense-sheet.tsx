"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, Camera, Check, ChevronDown, ChevronRight, Info, Loader2, Lock, NotebookPen, Plus, Repeat, ShieldAlert, UserRound, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cleanMoneyInput, parseMoney, rs, rupeesInWords } from "@/lib/format";
import { CATEGORIES, catOf, isCash, paidOf, PAY, type CatId, type Expense, type ExpenseBranch, type PayId } from "@/lib/expenses-data";
import { useServerSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import { expenseErrorMessage, useExpenses } from "./expenses-store";
import { OUTLINE, PRIMARY } from "./expense-bits";
import { MAX_RECEIPT_BYTES, uploadReceiptPhoto } from "./upload-receipt";

const LABEL = "text-[13px] font-semibold text-[#44403c] dark:text-white/80";
const EYEBROW = "text-[11px] font-semibold tracking-[0.1em] text-[#a8a29e] uppercase dark:text-white/40";
const ERROR = "mt-1.5 text-[12.5px] text-[#b91c1c] dark:text-[#f87171]";
const PILL =
  "relative inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border border-[#e7e2dd] bg-white px-3.5 text-[13.5px] whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#dcd5cf] active:scale-[0.98] dark:border-white/10 dark:bg-white/[0.03] dark:hover:border-white/20";
const CHIP =
  "h-7 rounded-full border px-2.5 text-[12px] transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75";
const CHIP_OFF = "border-[#ece8e4] bg-white text-[#44403c] hover:border-[#f26b2a]/40 hover:bg-[#fff4ed] hover:text-[#9a3412] dark:border-white/10 dark:bg-transparent dark:text-white/75 dark:hover:bg-[#f26b2a]/10 dark:hover:text-[#fdba74]";
const CHIP_ON = "border-[#f7b98f] bg-[#fff3ea] font-semibold text-[#9a3412] dark:border-[#f26b2a]/50 dark:bg-[#f26b2a]/15 dark:text-[#fdba74]";
const SCROLLBAR =
  "[&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-[2.5px] [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-[#d6cfc8] [&::-webkit-scrollbar-thumb]:bg-clip-padding [&::-webkit-scrollbar-thumb:hover]:bg-[#a8a29e] dark:[&::-webkit-scrollbar-thumb]:bg-white/25";

const PAY_CHOICES: PayId[] = ["drawer", "petty", "bank", "jazz", "card"];
const DAY = 86_400_000;
const SHARES = [0, 25, 50, 75];
const DUE_IN = [7, 15, 30];

const SOURCE: Record<PayId, { bg: string; light: boolean; sub: string }> = {
  drawer: { bg: "linear-gradient(140deg,#fb923c 0%,#ea580c 55%,#c2410c 100%)", light: true, sub: "till" },
  petty: { bg: "linear-gradient(140deg,#fffdf9 0%,#efe5d8 100%)", light: false, sub: "Petty cash box" },
  bank: { bg: "linear-gradient(140deg,#57504a 0%,#1c1917 100%)", light: true, sub: "Business account" },
  jazz: { bg: "linear-gradient(140deg,#fcd34d 0%,#f59e0b 100%)", light: false, sub: "Mobile wallet" },
  card: { bg: "linear-gradient(140deg,#7196f2 0%,#2747a8 100%)", light: true, sub: "Debit card" },
};

const TONES = [
  "bg-[#fde7d6] text-[#9a3412] dark:bg-[#f26b2a]/20 dark:text-[#fdba74]",
  "bg-[#dcfce7] text-[#166534] dark:bg-[#22c55e]/15 dark:text-[#86efac]",
  "bg-[#e0f2fe] text-[#075985] dark:bg-[#38bdf8]/15 dark:text-[#7dd3fc]",
  "bg-[#fce7f3] text-[#9d174d] dark:bg-[#ec4899]/15 dark:text-[#f9a8d4]",
  "bg-[#ede9fe] text-[#5b21b6] dark:bg-[#8b5cf6]/15 dark:text-[#c4b5fd]",
];
const toneOf = (name: string) => TONES[[...name.toLowerCase()].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % TONES.length];
const initials = (name: string) =>
  name
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

const isoDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const noon = (iso: string) => new Date(`${iso}T12:00`);
const shortDay = (iso: string) => noon(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
function dayLabel(iso: string, today: string) {
  const ago = Math.round((noon(today).getTime() - noon(iso).getTime()) / DAY);
  if (ago === 0) return `Today, ${shortDay(iso)}`;
  if (ago === 1) return `Yesterday, ${shortDay(iso)}`;
  return noon(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function Flow({ credit }: { credit?: boolean }) {
  const c = credit ? "#f0b46b" : "#ea580c";
  const dash = credit ? 4 : 8;
  const step = credit ? 7 : 14;
  return (
    <div aria-hidden className="flex w-full items-center">
      <span className="size-2 shrink-0 rounded-full" style={{ background: c }} />
      <span
        className="h-[2px] flex-1 animate-[expense-flow_0.9s_linear_infinite] motion-reduce:animate-none"
        style={{ backgroundImage: `repeating-linear-gradient(90deg,${c} 0 ${dash}px,transparent ${dash}px ${step}px)`, backgroundSize: "14px 2px" }}
      />
      <ChevronRight className="-ml-2 size-[18px] shrink-0" style={{ color: c }} strokeWidth={2.5} />
    </div>
  );
}

function SourceCard({ p, sub, style }: { p: PayId; sub: string; style?: CSSProperties }) {
  const s = SOURCE[p];
  const P = PAY[p];
  return (
    <div
      aria-hidden
      className={cn(
        "absolute inset-x-0 h-[128px] origin-top overflow-hidden rounded-[18px] p-4 shadow-[0_14px_24px_-14px_rgba(28,25,23,0.55)] ring-1 transition-[top,transform,opacity] duration-200 ease-[var(--ease-out)]",
        s.light ? "text-white ring-black/10" : "text-[#1c1917] ring-black/[0.07]",
      )}
      style={{ background: s.bg, ...style }}
    >
      <span className="absolute -top-12 -right-10 size-36 rounded-full bg-white/[0.13]" />
      <span className="absolute -right-3 -bottom-16 size-28 rounded-full bg-white/[0.09]" />
      <div className="relative flex items-start justify-between">
        <span className={cn("grid size-9 place-items-center rounded-[11px]", s.light ? "bg-white/15" : "bg-black/[0.06]")}>
          <P.icon className="size-[18px]" />
        </span>
        {(p === "bank" || p === "card") && <span className="h-6 w-8 rounded-[5px] bg-gradient-to-br from-[#f6e3b4] to-[#c9a75a]" />}
      </div>
      <p className="relative mt-5 truncate text-[15px] font-semibold tracking-[-0.01em]">{P.name}</p>
      <p className={cn("relative truncate text-[11.5px]", s.light ? "text-white/70" : "text-[#78716c]")}>{sub}</p>
    </div>
  );
}

function ModeSwitch({ part, disabled, onChange, className }: { part: boolean; disabled?: boolean; onChange: (part: boolean) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Payment" className={cn("grid grid-cols-2 rounded-full bg-[#f3efea] p-[3px] dark:bg-white/[0.06]", disabled && "opacity-60", className)}>
      {[
        { on: !part, set: false, label: "Paid in full", short: "Paid in full" },
        { on: part, set: true, label: "Part paid or on credit", short: "Part paid / credit" },
      ].map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          disabled={disabled}
          aria-checked={o.on}
          aria-label={o.label}
          onClick={() => onChange(o.set)}
          className={cn(
            "h-9 rounded-full px-3 text-[13px] font-medium whitespace-nowrap text-[#78716c] transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:text-[#1c1917] disabled:cursor-not-allowed sm:px-4 dark:text-white/55 dark:hover:text-white",
            o.on && "bg-white font-semibold text-[#1c1917] shadow-[0_1px_3px_rgba(28,25,23,0.14)] dark:bg-white/[0.12] dark:text-white",
          )}
        >
          <span className="sm:hidden">{o.short}</span>
          <span className="hidden sm:inline">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function resolveExpenseAt(day: string, existingAt?: number): number {
  const now = Date.now();
  if (existingAt !== undefined && day === isoDay(existingAt)) return existingAt;
  return day === isoDay(now) ? now : new Date(`${day}T12:00`).getTime();
}

export function AddExpenseSheet({
  defaultBranch,
  onClose,
  onSaved,
  editing,
}: {
  defaultBranch?: ExpenseBranch;
  onClose: () => void;
  onSaved: (id: string) => void;
  editing?: Expense;
}) {
  const { branch } = useDashboard();
  const serverSettings = useServerSettings();
  const { add, update, vendors, expenses, canManage, isGeneralUploader } = useExpenses();

  const ed = editing;
  const activeBranchId = ed?.branch ?? defaultBranch ?? branch.id;
  const activeBranchName = branch.name || "Main branch";
  const alreadyPaid = ed ? paidOf(ed) : 0;
  const lockPayment = Boolean(ed && alreadyPaid > 0);

  const prefs = (serverSettings.data?.prefs ?? {}) as { expenseApprovalAbove?: unknown };
  const rawThreshold = Number(prefs.expenseApprovalAbove);
  const approvalThreshold = Number.isFinite(rawThreshold) && rawThreshold > 0 ? rawThreshold : 0;

  const [amount, setAmount] = useState(ed ? String(ed.amount) : "");
  const [amountFocused, setAmountFocused] = useState(false);
  const [paidFocused, setPaidFocused] = useState(false);
  const [cat, setCat] = useState<CatId | null>(ed?.cat ?? null);
  const [what, setWhat] = useState(ed?.what ?? "");
  const [vendor, setVendor] = useState(ed && ed.vendor !== "Not given" ? ed.vendor : "");
  const [maxDay] = useState(() => isoDay(Date.now()));
  const [monthStart] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  });
  const [day, setDay] = useState(ed ? isoDay(ed.at) : maxDay);
  const [pay, setPay] = useState<PayId>(ed?.pay ?? "drawer");
  const [note, setNote] = useState(ed?.note ?? "");
  const [noteOpen, setNoteOpen] = useState(Boolean(ed?.note));
  const [isRecurring, setIsRecurring] = useState(Boolean(ed?.repeat));
  const [needsApprovalOverride, setNeedsApprovalOverride] = useState<boolean | null>(null);

  const existingServerUrl =
    ed?.receiptUrl && !ed.receiptUrl.startsWith("blob:") ? ed.receiptUrl : null;
  const [uploadedReceiptUrl, setUploadedReceiptUrl] = useState<string | null>(existingServerUrl);
  const [previewUrl, setPreviewUrl] = useState<string | null>(existingServerUrl);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const localBlobRef = useRef<string | null>(null);

  const edPart = Boolean(ed && ed.paid !== undefined && ed.paid < ed.amount);
  const [part, setPart] = useState(edPart);
  const [paidNow, setPaidNow] = useState(edPart && ed ? String(ed.paid) : "");
  const [dueDay, setDueDay] = useState(ed?.dueBy ? isoDay(ed.dueBy) : "");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const vendorRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (localBlobRef.current) {
        URL.revokeObjectURL(localBlobRef.current);
        localBlobRef.current = null;
      }
    };
  }, []);

  const clearPhoto = () => {
    if (localBlobRef.current) {
      URL.revokeObjectURL(localBlobRef.current);
      localBlobRef.current = null;
    }
    setUploadedReceiptUrl(null);
    setPreviewUrl(null);
  };

  const handlePhotoPick = async (file: File) => {
    if (file.size > MAX_RECEIPT_BYTES) {
      toast.error("Receipt photo too large", { description: "Please pick an image that is 5 MB or smaller." });
      return;
    }
    if (localBlobRef.current) {
      URL.revokeObjectURL(localBlobRef.current);
    }
    const preview = URL.createObjectURL(file);
    localBlobRef.current = preview;
    setPreviewUrl(preview);
    setUploadedReceiptUrl(null);
    setUploadingPhoto(true);
    try {
      const serverUrl = await uploadReceiptPhoto(file, { isGeneralUploader });
      setUploadedReceiptUrl(serverUrl);
    } catch (err) {
      clearPhoto();
      toast.error("Could not upload receipt photo", {
        description: expenseErrorMessage(err, "Try a smaller JPEG, PNG, or WebP image."),
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const value = parseMoney(amount);
  const shown = amountFocused ? amount : value ? value.toLocaleString("en-PK") : "";
  const who = vendor.trim();
  const picks = useMemo(() => {
    const forCat = cat ? [...new Set(expenses.filter((e) => e.cat === cat).map((e) => e.vendor))] : [];
    return [...new Set([...forCat, ...vendors])].filter((v) => v.toLowerCase() !== who.toLowerCase() && v !== "Not given").slice(0, 4);
  }, [cat, expenses, vendors, who]);
  const vendorNote = useMemo(() => {
    if (!who) return "Shop, supplier or person";
    const key = who.toLowerCase();
    const n = expenses.filter((e) => e.vendor.toLowerCase() === key && e.at >= monthStart).length;
    if (n) return `${n} ${n === 1 ? "bill" : "bills"} this month`;
    return vendors.some((v) => v.toLowerCase() === key) ? "No bills this month" : "New vendor";
  }, [who, expenses, vendors, monthStart]);

  const exceedsThreshold = !ed && canManage && approvalThreshold > 0 && value > approvalThreshold;
  const needsApproval = !ed && (!canManage || (needsApprovalOverride ?? exceedsThreshold));

  const paidVal = needsApproval ? 0 : part ? parseMoney(paidNow) : value;
  const owing = Math.max(0, value - paidVal);
  const nothingPaid = needsApproval || (part && paidVal === 0);
  const missing = {
    amount: !value,
    cat: !cat,
    vendor: (part || isRecurring) && !who,
    paid: !ed && !needsApproval && part && value > 0 && paidVal >= value,
  };
  const behind = [2, 1].map((k) => PAY_CHOICES[(PAY_CHOICES.indexOf(pay) + k) % PAY_CHOICES.length]);
  const subOf = (p: PayId) => (p === "drawer" ? `${activeBranchName} till` : SOURCE[p].sub);
  const dayWords = day === maxDay ? "today" : dayLabel(day, maxDay).startsWith("Yesterday") ? "yesterday" : `on ${dayLabel(day, maxDay)}`;

  const impact = needsApproval ? (
    <>Sent for manager approval first. Nothing is paid from any account until approved.</>
  ) : lockPayment ? (
    <>Amount and payment method are locked because <b className="font-semibold text-foreground tabular-nums">{rs(alreadyPaid)}</b> is already paid.</>
  ) : nothingPaid ? (
    <>Nothing is paid now, so the cash count at day close does not change.</>
  ) : isCash(pay) ? (
    <>
      Day close will expect <b className="font-semibold text-foreground tabular-nums">{paidVal ? rs(paidVal) : "this much"}</b> less in the {PAY[pay].name.toLowerCase()}.
    </>
  ) : (
    <>Paid from {PAY[pay].name}, so the cash count at day close does not change.</>
  );

  const save = async () => {
    setTried(true);
    if (saving || uploadingPhoto) return;
    if (missing.amount || missing.cat || missing.vendor || missing.paid || !cat) return;

    const at = resolveExpenseAt(day, ed?.at);
    const dueBy = (part || isRecurring || Boolean(dueDay)) && dueDay ? new Date(`${dueDay}T12:00`).getTime() : undefined;
    const fields = {
      at,
      amount: ed && lockPayment ? ed.amount : value,
      cat,
      what: what.trim() || catOf(cat).name,
      vendor: who || "Not given",
      branch: activeBranchId,
      pay: ed && lockPayment ? ed.pay : pay,
      note: note.trim() || undefined,
      repeat: isRecurring,
      dueBy,
      receipt: Boolean(uploadedReceiptUrl || ed?.receipt),
      receiptUrl: uploadedReceiptUrl ?? (ed?.receiptUrl && !ed.receiptUrl.startsWith("blob:") ? ed.receiptUrl : ""),
      ...(part && !ed && !needsApproval ? { paid: paidVal } : {}),
    };

    setSaving(true);
    try {
      if (ed) {
        const updated = await update(ed.id, fields, { lockPayment });
        toast.success("Expense updated", { description: `${updated.what} · ${rs(updated.amount)}` });
        onSaved(updated.id);
        onClose();
        return;
      }

      const created = await add({
        ...fields,
        needsApproval: canManage ? (needsApprovalOverride ?? (exceedsThreshold ? true : false)) : true,
        ...(canManage && exceedsThreshold && needsApprovalOverride === false ? { requestApproval: false } : {}),
      });
      if (!created) return; // manager approval prompt cancelled

      if (created.status === "pending") {
        toast.success("Submitted for manager approval", {
          description: `${created.what} · ${rs(created.amount)} will stay unpaid until approved.`,
        });
      } else {
        const due = dueBy ? ` Due by ${new Date(dueBy).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}.` : "";
        toast.success(part ? `${rs(created.amount)} added · ${rs(owing)} still to pay` : `${rs(created.amount)} added to expenses`, {
          description: part
            ? `${who}: ${paidVal ? `${rs(paidVal)} paid now from ${PAY[pay].name}` : "nothing paid yet"}.${due}`
            : isCash(pay)
              ? `${catOf(cat).name} · paid from the ${PAY[pay].name.toLowerCase()}, so day close will expect ${rs(created.amount)} less.`
              : `${catOf(cat).name} · paid from ${PAY[pay].name}.`,
        });
      }
      onSaved(created.id);
      onClose();
    } catch (err) {
      toast.error(ed ? "Could not update expense" : "Could not save expense", {
        description: expenseErrorMessage(err, "Check your connection, fields, and shift status."),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(880px,calc(100dvh-2rem))] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-[26px] p-0 shadow-[0_40px_90px_-30px_rgba(28,25,23,0.45)] ring-0 sm:max-w-[840px]"
      >
        <div className="flex flex-wrap items-start gap-3 px-5 pt-5 pb-5 sm:px-7 sm:pt-6">
          <div className="min-w-0 flex-1">
            <DialogTitle className="font-sans text-[19px] leading-6 font-semibold tracking-[-0.02em]">{ed ? "Edit expense" : "New expense"}</DialogTitle>
            <DialogDescription className="mt-1 text-[13px]">
              {activeBranchName} · where the money came from, and who it went to.
            </DialogDescription>
          </div>
          {!ed && !needsApproval && <ModeSwitch className="order-last w-full sm:order-none sm:w-auto" part={part} onChange={setPart} />}
          {ed && <ModeSwitch className="order-last w-full sm:order-none sm:w-auto" disabled={lockPayment} part={part} onChange={setPart} />}
          <button type="button" disabled={saving} onClick={onClose} aria-label="Close" className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.96] disabled:opacity-50">
            <X className="size-[18px]" />
          </button>
        </div>

        <form
          id="add-expense"
          onSubmit={(ev) => {
            ev.preventDefault();
            void save();
          }}
          className={cn("min-h-0 flex-1 overflow-y-auto px-5 pb-6 sm:px-7", SCROLLBAR)}
        >
          {lockPayment && (
            <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-[#f7c9ad] bg-[#fff7f1] px-4 py-3 text-[13px] text-[#9a3412] dark:border-[#f26b2a]/30 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
              <Lock className="mt-0.5 size-4 shrink-0" />
              <p>
                <b className="font-semibold">Amount and payment method are locked</b> because{" "}
                <span className="tabular-nums font-semibold">{rs(alreadyPaid)}</span> has already been paid. You can still update the title, vendor, category, recurring setting, due date, receipt, or note.
              </p>
            </div>
          )}

          {!canManage && !ed && (
            <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-[13px] text-[#92400e] dark:border-[#d97706]/30 dark:bg-[#d97706]/10 dark:text-[#fcd34d]">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <p>Your request will be sent to a manager for approval before any payment is recorded.</p>
            </div>
          )}

          {/* from → how much → to */}
          <div className="rounded-[22px] bg-[#faf7f3] px-5 py-5 ring-1 ring-[#f0eae3] sm:px-6 dark:bg-white/[0.03] dark:ring-white/[0.06]">
            <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 lg:grid-cols-[208px_minmax(0,1fr)_208px] lg:gap-6">
              <div className={cn("transition-opacity", (nothingPaid || lockPayment) && "opacity-60")}>
                <p className={cn(EYEBROW, "text-center")}>{part ? "Paid now from" : "From"}</p>
                <div className="relative mx-auto mt-3 h-[150px] w-full max-w-[208px]">
                  {behind.map((p, i) => (
                    <SourceCard key={p} p={p} sub={subOf(p)} style={{ top: i * 9, transform: `scale(${0.86 + i * 0.06})`, opacity: 0.45 + i * 0.25 }} />
                  ))}
                  <SourceCard key={pay} p={pay} sub={subOf(pay)} style={{ top: 20 }} />
                </div>
                <div role="radiogroup" aria-label={part ? "Paid now from" : "Paid from"} className="mt-3 flex justify-center gap-1.5">
                  {PAY_CHOICES.map((p) => {
                    const P = PAY[p];
                    return (
                      <button
                        key={p}
                        type="button"
                        role="radio"
                        disabled={lockPayment}
                        aria-checked={p === pay}
                        aria-label={P.name}
                        title={lockPayment ? "Locked after payment" : P.name}
                        onClick={() => setPay(p)}
                        className={cn(
                          "grid size-8 place-items-center rounded-full transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.95] disabled:cursor-not-allowed",
                          p === pay ? "bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]" : "bg-white text-[#78716c] ring-1 ring-[#ebe4dc] hover:text-[#1c1917] dark:bg-white/[0.06] dark:text-white/60 dark:ring-white/10 dark:hover:text-white",
                        )}
                      >
                        <P.icon className="size-[15px]" />
                      </button>
                    );
                  })}
                </div>
                {lockPayment ? (
                  <p className="mt-2 text-center text-[11.5px] text-muted-foreground">Locked (already paid)</p>
                ) : nothingPaid ? (
                  <p className="mt-2 text-center text-[11.5px] text-muted-foreground">{needsApproval ? "Paid after approval" : "Nothing paid yet"}</p>
                ) : null}
              </div>

              <div className="order-first flex min-w-0 flex-col items-center sm:col-span-2 lg:order-none lg:col-span-1">
                <label htmlFor="exp-amount" className={EYEBROW}>
                  {part ? "Bill total" : "Amount"}
                </label>
                <div className={cn("mt-3 flex max-w-full items-baseline gap-1.5 border-b-2 pb-1", tried && missing.amount ? "border-[#ef4444]" : "border-transparent")}>
                  <span className="text-[18px] font-medium text-[#a8a29e] dark:text-white/40">Rs</span>
                  <input
                    id="exp-amount"
                    autoFocus={!lockPayment}
                    disabled={lockPayment}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    aria-invalid={tried && missing.amount}
                    value={shown}
                    onFocus={() => setAmountFocused(true)}
                    onBlur={() => setAmountFocused(false)}
                    onChange={(ev) => setAmount(cleanMoneyInput(ev.target.value, 9))}
                    style={{ width: `${Math.max(1, shown.length) * 0.6}em` }}
                    className={cn(
                      "max-w-full min-w-0 bg-transparent leading-none font-semibold tracking-[-0.045em] tabular-nums caret-[#ea580c] outline-none placeholder:text-[#d6cfc8] disabled:cursor-not-allowed disabled:opacity-70 dark:placeholder:text-white/20",
                      shown.length > 9 ? "text-[36px]" : "text-[44px]",
                    )}
                  />
                </div>
                {tried && missing.amount ? (
                  <p className={ERROR}>Enter the total amount of the bill.</p>
                ) : (
                  <p className="mt-2 min-h-4 max-w-full truncate text-center text-[11.5px] text-[#a8a29e] dark:text-white/40">
                    {value ? rupeesInWords(value) : "Type the total on the bill"}
                  </p>
                )}

                {part && !needsApproval ? (
                  <div className="mt-4 w-full max-w-[340px] space-y-3">
                    {!ed && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px]">
                          <label htmlFor="exp-paid" className="text-[#78716c] dark:text-white/55">
                            Paid now
                          </label>
                          <div className={cn("flex h-8 w-[132px] items-center gap-1 rounded-lg border bg-white px-2 dark:bg-white/[0.04]", tried && missing.paid ? "border-[#ef4444]" : "border-[#e7e2dd] dark:border-white/10")}>
                            <span className="text-[11.5px] text-[#a8a29e]">Rs</span>
                            <input
                              id="exp-paid"
                              inputMode="decimal"
                              autoComplete="off"
                              placeholder="0"
                              aria-invalid={tried && missing.paid}
                              value={paidFocused ? paidNow : paidVal ? paidVal.toLocaleString("en-PK") : ""}
                              onFocus={() => setPaidFocused(true)}
                              onBlur={() => setPaidFocused(false)}
                              onChange={(ev) => setPaidNow(cleanMoneyInput(ev.target.value, 9))}
                              className="min-w-0 flex-1 bg-transparent text-right text-[13.5px] font-semibold text-[#067647] tabular-nums outline-none placeholder:text-[#d6cfc8] dark:text-[#4ade80] dark:placeholder:text-white/25"
                            />
                          </div>
                        </div>
                        <div className={cn("transition-opacity", nothingPaid && "opacity-30")}>
                          <Flow />
                        </div>
                      </div>
                    )}
                    <div>
                      <p className="mb-1.5 flex items-center justify-between gap-2 text-[12px]">
                        <span className="truncate text-[#78716c] dark:text-white/55">On credit{dueDay ? ` · due ${shortDay(dueDay)}` : ""}</span>
                        <b className="font-semibold text-[#b54708] tabular-nums dark:text-[#fdba74]">{rs(ed ? Math.max(0, value - alreadyPaid) : owing)}</b>
                      </p>
                      <Flow credit />
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 w-full max-w-[340px] sm:mt-6">
                    <div className="hidden sm:block">
                      <Flow credit={needsApproval} />
                    </div>
                    <p className="mt-2.5 text-center text-[12px] text-[#78716c] dark:text-white/55">
                      {needsApproval ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#fffbeb] px-2.5 py-0.5 font-semibold text-[#92400e] dark:bg-amber-500/15 dark:text-amber-300">
                          <ShieldAlert className="size-3" strokeWidth={2.4} /> Pending approval
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfdf3] px-2 py-0.5 font-semibold text-[#067647] dark:bg-[#22c55e]/15 dark:text-[#4ade80]">
                          <Check className="size-3" strokeWidth={3} /> Paid in full
                        </span>
                      )}{" "}
                      {dayWords}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex min-w-0 flex-col items-center text-center">
                <label htmlFor="exp-vendor" className={EYEBROW}>
                  {part ? "Owed to" : "To"}
                </label>
                <span
                  className={cn(
                    "mt-4 grid size-[76px] place-items-center rounded-full text-[24px] font-semibold tracking-[-0.02em] shadow-[0_12px_22px_-14px_rgba(28,25,23,0.5)] ring-4 ring-white dark:ring-popover",
                    who ? TONES[0] : "bg-white text-[#c4bcb4] dark:bg-white/[0.06] dark:text-white/30",
                  )}
                >
                  {who ? initials(who) : <UserRound className="size-7" strokeWidth={1.6} />}
                </span>
                <input
                  id="exp-vendor"
                  ref={vendorRef}
                  value={vendor}
                  onChange={(ev) => setVendor(ev.target.value)}
                  placeholder="Who was paid?"
                  autoComplete="off"
                  aria-invalid={tried && missing.vendor}
                  className={cn(
                    "mt-2.5 h-9 w-full rounded-lg border bg-transparent px-2 text-center text-[15px] font-semibold tracking-[-0.01em] outline-none placeholder:font-medium placeholder:text-[#b8b0a8] hover:border-[#e7e2dd] focus:bg-white dark:placeholder:text-white/30 dark:hover:border-white/10 dark:focus:bg-white/[0.04]",
                    tried && missing.vendor ? "border-[#ef4444]" : "border-transparent",
                  )}
                />
                {tried && missing.vendor ? <p className={ERROR}>Enter the vendor or payee name.</p> : <p className="mt-0.5 text-[11.5px] text-[#78716c] dark:text-white/50">{vendorNote}</p>}
                {picks.length > 0 && (
                  <div className="mt-3 flex items-center">
                    {picks.map((v) => (
                      <button
                        key={v}
                        type="button"
                        title={v}
                        aria-label={`Paid to ${v}`}
                        onClick={() => setVendor(v)}
                        className={cn("-ml-1.5 grid size-8 place-items-center rounded-full text-[10.5px] font-semibold ring-2 ring-[#faf7f3] transition-transform duration-150 ease-[var(--ease-out)] first:ml-0 hover:z-10 hover:-translate-y-0.5 active:scale-[0.95] dark:ring-popover", toneOf(v))}
                      >
                        {initials(v)}
                      </button>
                    ))}
                    <button
                      type="button"
                      title="Someone else"
                      aria-label="Someone else"
                      onClick={() => {
                        setVendor("");
                        vendorRef.current?.focus();
                      }}
                      className="-ml-1.5 grid size-8 place-items-center rounded-full bg-white text-[#78716c] ring-2 ring-[#faf7f3] transition-[color,transform] duration-150 ease-[var(--ease-out)] hover:text-[#c2410c] active:scale-[0.95] dark:bg-white/10 dark:text-white/60 dark:ring-popover"
                    >
                      <Plus className="size-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {((part && !needsApproval && !ed) || isRecurring || part) && (
              <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-dashed border-[#e7ded3] pt-4 dark:border-white/10">
                {part && !needsApproval && !ed && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[12px] font-medium text-[#78716c] dark:text-white/55">Paid now</span>
                    {SHARES.map((n) => {
                      const v = Math.round((value * n) / 100);
                      return (
                        <button key={n} type="button" disabled={!value} aria-pressed={value > 0 && paidVal === v} onClick={() => setPaidNow(n ? String(v) : "")} className={cn(CHIP, value > 0 && paidVal === v ? CHIP_ON : CHIP_OFF)}>
                          {n ? `${n}%` : "Nothing now"}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <label htmlFor="exp-due" className="mr-1 text-[12px] font-medium text-[#78716c] dark:text-white/55">
                    Due date <span className="font-normal text-[#a8a29e]">optional</span>
                  </label>
                  <input
                    id="exp-due"
                    type="date"
                    value={dueDay}
                    onChange={(ev) => setDueDay(ev.target.value)}
                    className="h-8 rounded-lg border border-[#e7e2dd] bg-white px-2 text-[12.5px] outline-none dark:border-white/10 dark:bg-white/[0.04] dark:[color-scheme:dark]"
                  />
                  {DUE_IN.map((n) => {
                    const d = isoDay(noon(maxDay).getTime() + n * DAY);
                    return (
                      <button key={n} type="button" aria-pressed={dueDay === d} onClick={() => setDueDay(d)} className={cn(CHIP, dueDay === d ? CHIP_ON : CHIP_OFF)}>
                        In {n} days
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {tried && missing.paid && <p className={ERROR}>Paid now has to be less than the total. Choose “Paid in full” if nothing is left.</p>}
          </div>

          <div className="mt-6">
            <p id="exp-cat-label" className={LABEL}>
              What was it for?
            </p>
            <div role="radiogroup" aria-labelledby="exp-cat-label" className="mt-3 grid grid-cols-4 gap-x-1 gap-y-3 sm:grid-cols-6 lg:grid-cols-12">
              {CATEGORIES.map((c) => {
                const on = cat === c.id;
                return (
                  <button key={c.id} type="button" role="radio" aria-checked={on} aria-label={c.name} title={c.hint} onClick={() => setCat(c.id)} className="group flex min-w-0 flex-col items-center gap-1.5 rounded-xl py-0.5 outline-none transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40">
                    <span
                      className={cn(
                        "grid size-11 place-items-center rounded-full transition-[background-color,box-shadow,color] duration-150 ease-[var(--ease-out)]",
                        on
                          ? "bg-[#ea580c] text-white shadow-[0_0_0_4px_#fde3d0] dark:shadow-[0_0_0_4px_rgba(242,107,42,0.25)]"
                          : "bg-[#f5f1ec] text-[#78716c] group-hover:bg-[#efe8e0] group-hover:text-[#1c1917] dark:bg-white/[0.06] dark:text-white/60 dark:group-hover:bg-white/10 dark:group-hover:text-white",
                        !on && tried && missing.cat && "ring-1 ring-[#fca5a5] dark:ring-[#f87171]/50",
                      )}
                    >
                      <c.icon className="size-[19px]" strokeWidth={1.8} />
                    </span>
                    <span className={cn("max-w-full truncate text-[11px]", on ? "font-semibold text-foreground" : "text-[#78716c] dark:text-white/55")}>
                      {c.name.replace(" & water", "").replace(" & wages", "").replace(" fees", "")}
                    </span>
                  </button>
                );
              })}
            </div>
            {tried && missing.cat && <p className={ERROR}>Pick a category.</p>}
          </div>

          {/* the details: what, when, repeating, approval, receipt and note */}
          <div className="mt-6 flex flex-wrap gap-2">
            <label htmlFor="exp-what" className="sr-only">
              What did you buy? (optional)
            </label>
            <Input
              id="exp-what"
              value={what}
              onChange={(ev) => setWhat(ev.target.value)}
              placeholder={`What did you buy? e.g. ${cat ? catOf(cat).hint.split(",")[0] : "Chicken, 40 kg"}`}
              className="h-11 min-w-[220px] flex-1 basis-full rounded-xl px-3.5 text-[14px] sm:basis-0"
            />
            <label className={cn(PILL, "cursor-pointer")}>
              <CalendarDays className="size-4 text-[#a8a29e]" />
              {dayLabel(day, maxDay)}
              <ChevronDown className="size-3.5 text-[#a8a29e]" />
              <input
                id="exp-day"
                type="date"
                aria-label="Date"
                value={day}
                max={maxDay}
                onChange={(ev) => setDay(ev.target.value || maxDay)}
                onClick={(ev) => {
                  try {
                    ev.currentTarget.showPicker();
                  } catch {
                    // older browsers open the picker on their own
                  }
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>

            <button
              type="button"
              role="switch"
              aria-checked={isRecurring}
              onClick={() => setIsRecurring((r) => !r)}
              className={cn(
                PILL,
                "font-medium",
                isRecurring && "border-[#f7b98f] bg-[#fff3ea] text-[#9a3412] dark:border-[#f26b2a]/50 dark:bg-[#f26b2a]/15 dark:text-[#fdba74]",
              )}
            >
              <Repeat className={cn("size-4", isRecurring ? "text-[#ea580c]" : "text-[#a8a29e]")} />
              Repeats monthly
            </button>

            {canManage && !ed && (
              <button
                type="button"
                role="switch"
                aria-checked={needsApproval}
                onClick={() => setNeedsApprovalOverride(!needsApproval)}
                title={exceedsThreshold ? `Over approval threshold (${rs(approvalThreshold)})` : "Submit to Pending approvals before paying"}
                className={cn(
                  PILL,
                  "font-medium",
                  needsApproval && "border-[#fde68a] bg-[#fffbeb] text-[#92400e] dark:border-[#d97706]/40 dark:bg-[#d97706]/15 dark:text-[#fcd34d]",
                )}
              >
                <ShieldAlert className={cn("size-4", needsApproval ? "text-[#d97706]" : "text-[#a8a29e]")} />
                Needs approval
              </button>
            )}

            {previewUrl ? (
              <span className={cn(PILL, "gap-2 px-1.5")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview while uploading, then server URL */}
                <img src={previewUrl} alt="Receipt" className="size-8 rounded-lg object-cover ring-1 ring-black/[0.06]" />
                {uploadingPhoto ? (
                  <span className="flex items-center gap-1 text-[13px] font-medium text-[#78716c]">
                    <Loader2 className="size-3.5 animate-spin" /> Uploading...
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[13px] font-medium text-[#15803d] dark:text-[#4ade80]">
                    <Check className="size-3.5" /> Receipt
                  </span>
                )}
                <button type="button" aria-label="Remove receipt photo" disabled={uploadingPhoto} onClick={clearPhoto} className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
                  <X className="size-3.5" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                title="Take or upload a photo of the receipt (max 5 MB)"
                onClick={() => fileRef.current?.click()}
                className={cn(PILL, "border-dashed border-[#e5d7cc] bg-[#fffcfa] font-medium hover:border-[#f2b48c] dark:border-white/15 dark:bg-white/[0.02]")}
              >
                <Camera className="size-4 text-[#ea580c]" /> Receipt
              </button>
            )}

            <button
              type="button"
              aria-label={noteOpen ? "Hide note" : "Add a note"}
              title="Note for the manager"
              aria-expanded={noteOpen}
              onClick={() => setNoteOpen((o) => !o)}
              className={cn(PILL, "relative w-11 justify-center px-0 text-[#a8a29e] hover:text-foreground", (noteOpen || note.trim()) && "border-[#f7b98f] text-[#ea580c] dark:border-[#f26b2a]/50")}
            >
              <NotebookPen className="size-4" />
              {note.trim() && !noteOpen && <span className="absolute top-2 right-2 size-1.5 rounded-full bg-[#ea580c]" />}
            </button>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(ev) => {
                const f = ev.target.files?.[0];
                if (f) void handlePhotoPick(f);
                ev.target.value = "";
              }}
            />
          </div>

          {exceedsThreshold && needsApproval && (
            <p className="mt-2 text-[12px] text-[#92400e] dark:text-[#fcd34d]">
              Above your {rs(approvalThreshold)} approval limit — will be sent to Pending approvals.
            </p>
          )}

          {noteOpen && (
            <div className="mt-2">
              <label htmlFor="exp-note" className="sr-only">
                Note (optional)
              </label>
              <Input id="exp-note" autoFocus value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="Note for the manager (optional)" className="h-11 rounded-xl px-3.5 text-[14px]" />
            </div>
          )}

          <p className="mt-4 flex items-start gap-2 text-[12.5px] text-[#57534e] sm:hidden dark:text-white/60">
            <Info className="mt-px size-4 shrink-0 text-[#a8a29e]" />
            <span>{impact}</span>
          </p>
        </form>

        <div className="flex items-center gap-2.5 border-t bg-[#faf8f5]/60 px-5 py-4 sm:px-7 dark:bg-transparent">
          <p className="mr-auto hidden min-w-0 items-center gap-2 text-[12.5px] text-[#57534e] sm:flex dark:text-white/60">
            <Info className="size-4 shrink-0 text-[#a8a29e]" />
            <span className="truncate">{impact}</span>
          </p>
          <button type="button" disabled={saving} onClick={onClose} className={cn(OUTLINE, "flex-1 justify-center transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:flex-none")}>
            Cancel
          </button>
          <button
            type="submit"
            form="add-expense"
            disabled={saving || uploadingPhoto}
            className={cn(PRIMARY, "flex-[2] justify-center transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:min-w-[200px] sm:flex-none")}
          >
            {saving || uploadingPhoto ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {uploadingPhoto
              ? "Uploading receipt..."
              : saving
                ? "Saving..."
                : ed
                  ? lockPayment
                    ? "Save changes"
                    : value
                      ? `Save changes · ${rs(value)}`
                      : "Save changes"
                  : needsApproval
                    ? value
                      ? `Submit for approval · ${rs(value)}`
                      : "Submit for approval"
                    : value
                      ? `Save · ${rs(value)}`
                      : "Save expense"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
