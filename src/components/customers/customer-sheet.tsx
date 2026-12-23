"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Award,
  Check,
  Loader2,
  MapPin,
  Pencil,
  Phone,
  ReceiptText,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPatch, apiPost, clearStableIdemKey, getStableIdemKey } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { billCode, useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import type { CustomerPickerItem } from "./customer-picker";

type RepayMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank";
type DetailTab = "visits" | "khata" | "loyalty";

interface CustomerVisit {
  id: string;
  billNo: number;
  serviceType: string;
  status: string;
  businessDate: string;
  subtotal: number;
  discountAmount: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: number;
  loyaltyPointsEarned: number;
  total: number;
  closedAt: number | null;
  openedAt: number;
}

interface CreditPayment {
  id: string;
  amount: number;
  method: RepayMethod;
  note: string;
  createdAt: number;
}

interface LoyaltyTx {
  id: string;
  orderId: string | null;
  kind: "earn" | "redeem" | "refund_reverse" | "adjust";
  pointsDelta: number;
  balanceAfter: number;
  rupeeValue: number;
  note: string;
  createdAt: number;
}

interface CustomerDetailResponse {
  customer: CustomerPickerItem & {
    address: string;
    notes: string;
    createdAt: number;
    updatedAt: number;
  };
  orders: CustomerVisit[];
  creditPayments: CreditPayment[];
  loyaltyTransactions: LoyaltyTx[];
}

const REPAY_METHODS: RepayMethod[] = ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"];

const LOYALTY_BADGE: Record<LoyaltyTx["kind"], { label: string; cls: string }> = {
  earn: {
    label: "Earned",
    cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  redeem: {
    label: "Redeemed",
    cls: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  },
  refund_reverse: {
    label: "Reversed",
    cls: "bg-destructive/10 text-destructive",
  },
  adjust: {
    label: "Adjusted",
    cls: "bg-muted text-muted-foreground",
  },
};

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export interface CustomerSheetProps {
  customerId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: (customer: CustomerPickerItem) => void;
}

/**
 * Side sheet displaying a customer's profile (editable), visit history, Khata repayment form + ledger,
 * and loyalty points ledger.
 */
export function CustomerSheet({ customerId, open, onOpenChange, onUpdated }: CustomerSheetProps) {
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DetailTab>("visits");
  const [editing, setEditing] = useState(false);
  const [payingKhata, setPayingKhata] = useState(false);

  // Edit state
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editArea, setEditArea] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editLimit, setEditLimit] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Khata repayment state
  const [repayAmount, setRepayAmount] = useState("");
  const [repayMethod, setRepayMethod] = useState<RepayMethod>("Cash");
  const [repayNote, setRepayNote] = useState("");
  const [savingRepay, setSavingRepay] = useState(false);
  const [repayError, setRepayError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ["customers", "detail", customerId],
    queryFn: () => apiGet<CustomerDetailResponse>(`/api/customers/${encodeURIComponent(customerId!)}`),
    enabled: Boolean(open && customerId),
    staleTime: 10_000,
  });

  const detail = detailQuery.data;
  const customer = detail?.customer;

  const startEdit = () => {
    if (!customer) return;
    setEditName(customer.name);
    setEditPhone(customer.phone);
    setEditArea(customer.area);
    setEditAddress(customer.address ?? "");
    setEditNotes(customer.notes ?? "");
    setEditLimit(String(customer.creditLimit));
    setEditError(null);
    setEditing(true);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || savingEdit) return;
    if (!editName.trim()) {
      setEditError("Name is required.");
      return;
    }
    if (editPhone.trim().length < 5) {
      setEditError("Valid phone number is required.");
      return;
    }
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await apiPatch<{ customer: CustomerPickerItem }>(
        `/api/customers/${encodeURIComponent(customer.id)}`,
        {
          name: editName.trim(),
          phone: editPhone.trim(),
          area: editArea.trim(),
          address: editAddress.trim(),
          notes: editNotes.trim(),
          creditLimit: parseMoney(editLimit),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      onUpdated?.(res.customer);
      setEditing(false);
      toast.success("Customer updated");
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Could not update customer.");
    } finally {
      setSavingEdit(false);
    }
  };

  const startKhataPay = () => {
    if (!customer) return;
    setRepayAmount(String(customer.creditBalance));
    setRepayMethod("Cash");
    setRepayNote("");
    setRepayError(null);
    setPayingKhata(true);
    setTab("khata");
  };

  const submitKhataPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || savingRepay) return;
    const amount = parseMoney(repayAmount);
    if (amount <= 0) {
      setRepayError("Enter an amount greater than 0.");
      return;
    }
    if (amount > customer.creditBalance) {
      setRepayError(`Amount cannot exceed balance ${rs(customer.creditBalance)}.`);
      return;
    }
    const payload = {
      amount,
      method: repayMethod,
      note: repayNote.trim(),
    };
    const idemScope = `pay-credit:${customer.id}`;
    const idempotencyKey = getStableIdemKey(idemScope, payload);

    setSavingRepay(true);
    setRepayError(null);
    try {
      const res = await apiPost<{ customer: CustomerPickerItem }>(
        `/api/customers/${encodeURIComponent(customer.id)}/pay-credit`,
        payload,
        { idempotencyKey },
      );
      clearStableIdemKey(idemScope, payload);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["customers"] }),
        queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
      ]);
      onUpdated?.(res.customer);
      setPayingKhata(false);
      setRepayAmount("");
      setRepayNote("");
      toast.success(`Recorded ${rs(amount)} repayment`, {
        description: `Remaining balance: ${rs(res.customer.creditBalance)}`,
      });
    } catch (err) {
      setRepayError(err instanceof Error ? err.message : "Could not record repayment.");
    } finally {
      setSavingRepay(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setEditing(false);
          setPayingKhata(false);
          setEditError(null);
          setRepayError(null);
        }
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[460px]"
      >
        <div className="border-b px-5 pt-5 pr-12 pb-4">
          <SheetTitle className="truncate text-[18px] font-semibold tracking-[-0.015em]">
            {customer ? customer.name : "Customer"}
          </SheetTitle>
          <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] tabular-nums">
            {customer ? (
              <>
                <span className="inline-flex items-center gap-1">
                  <Phone className="size-3.5" />
                  {customer.phone}
                </span>
                {customer.area && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-3.5" />
                    {customer.area}
                  </span>
                )}
              </>
            ) : (
              "Visit history, khata balance and loyalty ledger"
            )}
          </SheetDescription>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [scrollbar-width:thin]">
          {detailQuery.isLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2.5">
                <Skeleton className="h-[72px] rounded-[14px]" />
                <Skeleton className="h-[72px] rounded-[14px]" />
                <Skeleton className="h-[72px] rounded-[14px]" />
              </div>
              <Skeleton className="h-10 rounded-[12px]" />
              <Skeleton className="h-24 rounded-[14px]" />
              <Skeleton className="h-24 rounded-[14px]" />
            </div>
          ) : detailQuery.isError || !detail || !customer ? (
            <div className="flex flex-col items-center py-14 text-center">
              <span className="grid size-11 place-items-center rounded-full bg-destructive/10 text-destructive">
                <AlertCircle className="size-5" />
              </span>
              <p className="mt-3 text-[14px] font-semibold">Could not load customer</p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                {detailQuery.error instanceof Error ? detailQuery.error.message : "Please try again."}
              </p>
              <button
                type="button"
                onClick={() => void detailQuery.refetch()}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-4 text-[12.5px] font-semibold text-background transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
              >
                <RefreshCw className="size-3.5" />
                Retry
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Summary metrics */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-[14px] border bg-card px-3 py-2.5">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <Wallet className="size-3" />
                    Khata due
                  </span>
                  <p className={cn("mt-1 text-[16px] font-semibold tabular-nums", customer.creditBalance > 0 && "text-destructive")}>
                    {rs(customer.creditBalance)}
                  </p>
                  <p className="text-[11px] text-muted-foreground tabular-nums">
                    of {rs(customer.creditLimit)}
                  </p>
                </div>

                <div className="rounded-[14px] border bg-card px-3 py-2.5">
                  <span className="text-[11px] font-medium text-muted-foreground">Available</span>
                  <p className="mt-1 text-[16px] font-semibold tabular-nums">
                    {rs(customer.availableCredit)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">credit left</p>
                </div>

                <div className="rounded-[14px] border bg-card px-3 py-2.5">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <Award className="size-3" />
                    Loyalty
                  </span>
                  <p className="mt-1 text-[16px] font-semibold tabular-nums">
                    {customer.loyaltyPoints.toLocaleString("en-PK")}
                  </p>
                  <p className="text-[11px] text-muted-foreground">points</p>
                </div>
              </div>

              {/* Actions */}
              {!editing && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={startEdit}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3.5 text-[12.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                  >
                    <Pencil className="size-3.5" />
                    Edit details
                  </button>
                  {customer.creditBalance > 0 && (
                    <button
                      type="button"
                      onClick={startKhataPay}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-brand px-3.5 text-[12.5px] font-semibold text-brand-foreground transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
                    >
                      <Wallet className="size-3.5" />
                      Receive khata payment
                    </button>
                  )}
                </div>
              )}

              {/* Address / notes info */}
              {!editing && (customer.address || customer.notes) && (
                <div className="space-y-1.5 rounded-[14px] border bg-muted/30 px-3.5 py-3 text-[12.5px]">
                  {customer.address && (
                    <p className="text-foreground">
                      <span className="font-medium text-muted-foreground">Address: </span>
                      {customer.address}
                    </p>
                  )}
                  {customer.notes && (
                    <p className="text-foreground">
                      <span className="font-medium text-muted-foreground">Notes: </span>
                      {customer.notes}
                    </p>
                  )}
                </div>
              )}

              {/* Inline edit form */}
              {editing && (
                <form
                  onSubmit={(e) => void saveEdit(e)}
                  className="space-y-3 rounded-[16px] border bg-muted/25 p-3.5"
                >
                  <p className="text-[13px] font-semibold">Edit customer profile</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground">Name</label>
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-9 rounded-[10px] text-[13px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground">Phone</label>
                      <Input
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        inputMode="tel"
                        className="h-9 rounded-[10px] text-[13px] tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground">Area</label>
                      <Input
                        value={editArea}
                        onChange={(e) => setEditArea(e.target.value)}
                        className="h-9 rounded-[10px] text-[13px]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground">
                        Credit limit (Rs)
                      </label>
                      <Input
                        value={editLimit}
                        onChange={(e) => setEditLimit(cleanMoneyInput(e.target.value, 8))}
                        inputMode="numeric"
                        className="h-9 rounded-[10px] text-[13px] tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-muted-foreground">Address</label>
                    <Input
                      value={editAddress}
                      onChange={(e) => setEditAddress(e.target.value)}
                      className="h-9 rounded-[10px] text-[13px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium text-muted-foreground">Notes</label>
                    <Textarea
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      className="min-h-[60px] resize-none rounded-[10px] text-[13px]"
                    />
                  </div>
                  {editError && <p className="text-[12px] font-medium text-destructive">{editError}</p>}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="h-9 rounded-[10px] border bg-background px-3 text-[12.5px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-3.5 text-[12.5px] font-semibold text-background transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                    >
                      {savingEdit ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                      Save changes
                    </button>
                  </div>
                </form>
              )}

              {/* Tabs */}
              <div className="inline-flex w-full rounded-[12px] border bg-muted/40 p-1" role="tablist">
                {(
                  [
                    { id: "visits", label: `Visits (${detail.orders.length})` },
                    { id: "khata", label: `Khata (${detail.creditPayments.length})` },
                    { id: "loyalty", label: `Loyalty (${detail.loyaltyTransactions.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={cn(
                      "flex-1 rounded-[9px] px-2.5 py-1.5 text-[12.5px] font-semibold whitespace-nowrap tabular-nums transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-out)]",
                      tab === t.id
                        ? "bg-background text-foreground shadow-[0_1px_2px_rgba(28,25,23,0.12)]"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Tab: Visits */}
              {tab === "visits" && (
                detail.orders.length === 0 ? (
                  <div className="rounded-[14px] border border-dashed py-10 text-center">
                    <ReceiptText className="mx-auto size-5 text-muted-foreground" />
                    <p className="mt-2 text-[13px] font-medium">No closed visits yet</p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      Orders linked to this customer appear here.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y rounded-[14px] border bg-card">
                    {detail.orders.map((o) => (
                      <li key={o.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-semibold tabular-nums">
                            {billCode(o.billNo, settings)}
                            <span className="ml-2 text-[11.5px] font-medium text-muted-foreground capitalize">
                              {o.serviceType}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
                            {formatDateTime(o.closedAt ?? o.openedAt)}
                          </p>
                          {(o.loyaltyPointsEarned > 0 || o.loyaltyPointsRedeemed > 0) && (
                            <p className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-medium tabular-nums">
                              {o.loyaltyPointsEarned > 0 && (
                                <span className="text-emerald-700 dark:text-emerald-300">
                                  +{o.loyaltyPointsEarned} pts
                                </span>
                              )}
                              {o.loyaltyPointsRedeemed > 0 && (
                                <span className="text-amber-700 dark:text-amber-300">
                                  −{o.loyaltyPointsRedeemed} pts redeemed
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 text-[13.5px] font-semibold tabular-nums">
                          {rs(o.total)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              )}

              {/* Tab: Khata */}
              {tab === "khata" && (
                <div className="space-y-3">
                  {payingKhata && customer.creditBalance > 0 && (
                    <form
                      onSubmit={(e) => void submitKhataPay(e)}
                      className="space-y-3 rounded-[16px] border border-brand/30 bg-brand-soft/30 p-3.5 dark:bg-brand/10"
                    >
                      <p className="text-[13px] font-semibold">Record khata repayment</p>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <label className="text-[11.5px] font-medium text-muted-foreground">
                            Amount (Rs)
                          </label>
                          <Input
                            value={repayAmount}
                            onChange={(e) => setRepayAmount(cleanMoneyInput(e.target.value, 8))}
                            inputMode="numeric"
                            className="h-9 rounded-[10px] bg-background text-[13px] tabular-nums"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11.5px] font-medium text-muted-foreground">
                            Method
                          </label>
                          <select
                            value={repayMethod}
                            onChange={(e) => setRepayMethod(e.target.value as RepayMethod)}
                            className="h-9 w-full rounded-[10px] border border-input bg-background px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                          >
                            {REPAY_METHODS.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <Input
                        value={repayNote}
                        onChange={(e) => setRepayNote(e.target.value)}
                        placeholder="Note (optional)"
                        className="h-9 rounded-[10px] bg-background text-[13px]"
                      />
                      {repayMethod === "Cash" && (
                        <p className="text-[11.5px] text-muted-foreground">
                          Requires an open shift so cash reconciles in the Z-report.
                        </p>
                      )}
                      {repayError && (
                        <p className="text-[12px] font-medium text-destructive">{repayError}</p>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPayingKhata(false)}
                          className="h-9 rounded-[10px] border bg-background px-3 text-[12.5px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingRepay}
                          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-brand px-3.5 text-[12.5px] font-semibold text-brand-foreground transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                        >
                          {savingRepay && <Loader2 className="size-3.5 animate-spin" />}
                          Confirm payment
                        </button>
                      </div>
                    </form>
                  )}

                  {detail.creditPayments.length === 0 ? (
                    <div className="rounded-[14px] border border-dashed py-10 text-center">
                      <Wallet className="mx-auto size-5 text-muted-foreground" />
                      <p className="mt-2 text-[13px] font-medium">No khata repayments yet</p>
                    </div>
                  ) : (
                    <ul className="divide-y rounded-[14px] border bg-card">
                      {detail.creditPayments.map((p) => (
                        <li key={p.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold">{p.method}</p>
                            <p className="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
                              {formatDateTime(p.createdAt)}
                            </p>
                            {p.note && (
                              <p className="mt-0.5 text-[12px] text-muted-foreground">{p.note}</p>
                            )}
                          </div>
                          <span className="shrink-0 text-[13.5px] font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                            +{rs(p.amount)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Tab: Loyalty */}
              {tab === "loyalty" && (
                detail.loyaltyTransactions.length === 0 ? (
                  <div className="rounded-[14px] border border-dashed py-10 text-center">
                    <Award className="mx-auto size-5 text-muted-foreground" />
                    <p className="mt-2 text-[13px] font-medium">No loyalty activity yet</p>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                      Points earned and redeemed on paid orders show here.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y rounded-[14px] border bg-card">
                    {detail.loyaltyTransactions.map((tx) => {
                      const badge = LOYALTY_BADGE[tx.kind];
                      const positive = tx.pointsDelta > 0;
                      return (
                        <li key={tx.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", badge.cls)}>
                                {badge.label}
                              </span>
                              <span className="text-[11.5px] text-muted-foreground tabular-nums">
                                {formatDateTime(tx.createdAt)}
                              </span>
                            </div>
                            {tx.note && (
                              <p className="mt-1 text-[12px] text-muted-foreground">{tx.note}</p>
                            )}
                          </div>
                          <div className="shrink-0 text-right tabular-nums">
                            <p
                              className={cn(
                                "text-[13.5px] font-semibold",
                                positive ? "text-emerald-700 dark:text-emerald-300" : "text-destructive",
                              )}
                            >
                              {positive ? `+${tx.pointsDelta}` : tx.pointsDelta} pts
                            </p>
                            <p className="text-[11px] text-muted-foreground">bal {tx.balanceAfter}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
