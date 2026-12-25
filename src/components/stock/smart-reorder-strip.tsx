"use client";

import { useState } from "react";
import { Check, CheckCircle2, ChevronDown, ChevronUp, ClipboardPlus, PackageCheck, Sparkles, Truck, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useApprovePurchaseOrder, useGenerateSmartDrafts, useSmartReorder } from "@/hooks/use-insights";
import { ApiClientError, apiPost } from "@/lib/api-client";
import { rs } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";

export function SmartReorderStrip({ canWrite, className }: { canWrite: boolean; className?: string }) {
  const query = useSmartReorder();
  const generateDrafts = useGenerateSmartDrafts();
  const approvePo = useApprovePurchaseOrder();
  const qc = useQueryClient();

  const [expanded, setExpanded] = useState(true);
  const [busyPoId, setBusyPoId] = useState<string | null>(null);
  const [busySupId, setBusySupId] = useState<string | null>(null);

  if (query.isLoading) {
    return (
      <div className={cn("rounded-[22px] bg-white p-4 ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]", className)} aria-busy="true">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-48 rounded-full" />
          <Skeleton className="h-9 w-36 rounded-full" />
        </div>
      </div>
    );
  }

  const data = query.data;
  if (!data) return null;

  const hasDrafts = data.draftOrders.length > 0;
  const hasSuggestions = data.supplierGroups.length > 0;
  const hasUnassigned = data.unassignedItems.length > 0;
  const totalActions = data.draftOrders.length + data.supplierGroups.length;

  const handleDraftAll = async () => {
    if (generateDrafts.isPending) return;
    setBusySupId("all");
    try {
      const res = await generateDrafts.mutateAsync(undefined);
      if (res.created.length > 0) {
        toast.success(`Created ${res.created.length} draft purchase order${res.created.length === 1 ? "" : "s"}`, {
          description: "Review and approve in one tap when ready.",
        });
      } else {
        toast.success("All low items are already covered by open POs");
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not create draft POs");
    } finally {
      setBusySupId(null);
    }
  };

  const handleDraftSupplier = async (supplierId: string, supplierName: string) => {
    if (generateDrafts.isPending) return;
    setBusySupId(supplierId);
    try {
      const res = await generateDrafts.mutateAsync(supplierId);
      if (res.created.length > 0) {
        toast.success(`Draft ${res.created[0]!.poNo} created for ${supplierName}`);
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not create draft PO");
    } finally {
      setBusySupId(null);
    }
  };

  const handleApprove = async (poId: string, poNo: string) => {
    if (approvePo.isPending) return;
    setBusyPoId(poId);
    try {
      await approvePo.mutateAsync(poId);
      toast.success(`${poNo} approved & marked ordered`);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not approve PO");
    } finally {
      setBusyPoId(null);
    }
  };

  const handleCancelDraft = async (poId: string, poNo: string) => {
    setBusyPoId(poId);
    try {
      await apiPost(`/api/purchase-orders/${encodeURIComponent(poId)}/cancel`, { reason: "Dismissed smart draft" });
      await qc.invalidateQueries({ queryKey: ["stock"] });
      await qc.invalidateQueries({ queryKey: ["insights", "smart-reorder"] });
      toast.success(`Draft ${poNo} cancelled`);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not cancel draft PO");
    } finally {
      setBusyPoId(null);
    }
  };

  if (!hasDrafts && !hasSuggestions && !hasUnassigned) {
    return (
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-[20px] bg-white px-4 py-3 ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]",
          className,
        )}
      >
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-[#4ade80]">
            <CheckCircle2 className="size-4" />
          </span>
          <div>
            <p className="text-[13.5px] font-semibold text-foreground">Stock levels look healthy</p>
            <p className="text-[12px] text-muted-foreground">
              Smart reorder watches recipe usage and prepares draft POs automatically before you run out.
              {data.coveredCount > 0 ? ` (${data.coveredCount} item${data.coveredCount === 1 ? "" : "s"} already on open POs.)` : ""}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Smart reorder"
      className={cn("overflow-hidden rounded-[22px] bg-white ring-1 ring-[#ece7e1] dark:bg-card dark:ring-white/[0.07]", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#fff3eb] text-[#c2410c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
            <Sparkles className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14.5px] font-semibold tracking-[-0.01em]">Smart reorder</h2>
              {totalActions > 0 && (
                <span className="rounded-full bg-[#fff3eb] px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#ea580c]/15 dark:text-[#fdba74]">
                  {data.draftOrders.length > 0 ? `${data.draftOrders.length} draft${data.draftOrders.length === 1 ? "" : "s"}` : ""}
                  {data.draftOrders.length > 0 && data.supplierGroups.length > 0 ? " · " : ""}
                  {data.supplierGroups.length > 0 ? `${data.supplierGroups.length} supplier${data.supplierGroups.length === 1 ? "" : "s"} low` : ""}
                </span>
              )}
            </div>
            <p className="text-[12px] text-muted-foreground">
              Recipe-based daily usage checks what will run out before the next delivery.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canWrite && hasSuggestions && (
            <button
              type="button"
              disabled={busySupId !== null}
              onClick={() => void handleDraftAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#dc520b] active:scale-[0.97] disabled:opacity-50"
            >
              <ClipboardPlus className="size-3.5" />
              {busySupId === "all" ? "Drafting…" : "Draft all POs"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse smart reorder" : "Expand smart reorder"}
            className="grid size-9 place-items-center rounded-full border border-[#ece7e1] text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f6] hover:text-foreground active:scale-[0.97] dark:border-white/10"
          >
            {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-[#efebe6] px-4 py-4 sm:px-5 dark:border-white/[0.06]">
          {/* Draft POs ready for 1-tap approval */}
          {hasDrafts && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold tracking-wide text-[#57534e] uppercase dark:text-white/60">
                Ready for 1-tap approval
              </p>
              <div className="grid gap-2.5 lg:grid-cols-2">
                {data.draftOrders.map((po) => (
                  <div
                    key={po.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f2c3a5] bg-[#fffaf6] p-3.5 dark:border-[#ea580c]/30 dark:bg-[#ea580c]/[0.07]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[12px] font-semibold text-[#c2410c] dark:text-[#fdba74]">{po.poNo}</span>
                        <span className="truncate text-[13.5px] font-semibold">{po.supplierName}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#78716c] ring-1 ring-black/[0.05] dark:bg-white/10 dark:text-white/70">
                          Draft
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[12px] text-muted-foreground tabular-nums">
                        {po.lines.length} item{po.lines.length === 1 ? "" : "s"} · {rs(po.totalAmount)} ·{" "}
                        {po.lines.slice(0, 3).map((l) => `${l.name} (${l.qty} ${l.unit})`).join(", ")}
                        {po.lines.length > 3 ? ` +${po.lines.length - 3}` : ""}
                      </p>
                    </div>
                    {canWrite && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyPoId === po.id}
                          onClick={() => void handleCancelDraft(po.id, po.poNo)}
                          aria-label={`Cancel draft ${po.poNo}`}
                          className="grid size-9 place-items-center rounded-full border border-[#e7e1da] bg-white text-muted-foreground transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fef2f2] hover:text-[#b42318] active:scale-[0.95] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05]"
                        >
                          <X className="size-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busyPoId === po.id}
                          onClick={() => void handleApprove(po.id, po.poNo)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#15803d] px-4 text-[12.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#166534] active:scale-[0.97] disabled:opacity-50"
                        >
                          <Check className="size-3.5" strokeWidth={2.5} />
                          {busyPoId === po.id ? "Approving…" : "Approve & order"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Suggested supplier groups */}
          {hasSuggestions && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold tracking-wide text-[#57534e] uppercase dark:text-white/60">
                Suggested reorders by supplier
              </p>
              <div className="grid gap-2.5 lg:grid-cols-2">
                {data.supplierGroups.map((g) => (
                  <div
                    key={g.supplierId}
                    className="flex flex-col gap-2.5 rounded-2xl bg-[#faf8f6] p-3.5 ring-1 ring-[#ece7e1] dark:bg-white/[0.03] dark:ring-white/[0.06]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Truck className="size-4 shrink-0 text-[#78716c]" />
                        <span className="truncate text-[13.5px] font-semibold">{g.supplierName}</span>
                        <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                          every {g.deliveryEveryDays}d
                        </span>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          disabled={busySupId !== null}
                          onClick={() => void handleDraftSupplier(g.supplierId, g.supplierName)}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#e7e1da] bg-white px-3 text-[12px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f3efeb] active:scale-[0.97] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.06]"
                        >
                          <PackageCheck className="size-3.5" />
                          {busySupId === g.supplierId ? "Creating…" : "Create draft PO"}
                        </button>
                      )}
                    </div>
                    <ul className="divide-y divide-[#ece7e1] text-[12.5px] dark:divide-white/[0.06]">
                      {g.items.slice(0, 4).map((it) => (
                        <li key={it.stockItemId} className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                          <span className="min-w-0 truncate">
                            <b className="font-medium text-foreground">{it.name}</b>
                            <span className="ml-1.5 text-muted-foreground tabular-nums">
                              {it.daysLeft !== null ? `${it.daysLeft}d left` : "Low"}
                              {it.dailyBurn > 0 ? ` · ${it.dailyBurn}/day` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold whitespace-nowrap tabular-nums">
                            Order {it.suggestedQty} {it.unit}
                          </span>
                        </li>
                      ))}
                      {g.items.length > 4 && (
                        <li className="pt-1.5 text-[11.5px] text-muted-foreground">+{g.items.length - 4} more item(s)</li>
                      )}
                    </ul>
                    <p className="text-[12px] font-medium text-[#57534e] tabular-nums dark:text-white/65">
                      Est. {rs(g.estimatedTotal)} · {g.itemCount} item{g.itemCount === 1 ? "" : "s"}
                      {g.urgentCount > 0 ? ` (${g.urgentCount} urgent)` : ""}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasUnassigned && (
            <p className="text-[12px] text-[#b45309] dark:text-[#fcd34d]">
              {data.unassignedItems.length} low item{data.unassignedItems.length === 1 ? " has" : "s have"} no supplier assigned yet (
              {data.unassignedItems.slice(0, 3).map((i) => i.name).join(", ")}
              {data.unassignedItems.length > 3 ? "…" : ""}). Edit them to assign a supplier for automatic draft POs.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
