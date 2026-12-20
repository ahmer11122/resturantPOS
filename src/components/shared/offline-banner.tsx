"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Trash2, WifiOff } from "lucide-react";
import type { OutboxItem } from "@/lib/offline/db";
import {
  discardOutboxItem,
  flushOutbox,
  listOutboxItems,
  retryOutboxItem,
  subscribeOutbox,
} from "@/lib/offline/queue";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

function useIsOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => (typeof navigator !== "undefined" ? navigator.onLine : true),
    () => true,
  );
}

/**
 * Surfaces explicit `OFFLINE`, `Pending Sync`, and failed outbox status across the POS shell
 * with 1-tap Retry and Discard controls for blocked offline order mutations.
 */
export function OfflineBanner() {
  const online = useIsOnline();
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  const reload = useCallback(() => {
    void listOutboxItems().then(setItems);
  }, []);

  useEffect(() => {
    reload();
    return subscribeOutbox(reload);
  }, [reload]);

  const failedItems = items.filter((i) => i.status === "failed");
  const pausedItems = items.filter((i) => i.status === "paused");
  const pendingItems = items.filter((i) => i.status === "pending" || i.status === "syncing");

  if (online && items.length === 0) {
    return null;
  }

  const handleSyncNow = async () => {
    if (!online || syncingAll) return;
    setSyncingAll(true);
    try {
      const res = await flushOutbox({ force: true });
      if (res.synced.length > 0) {
        toast.success(`Synced ${res.synced.length} queued ${res.synced.length === 1 ? "order" : "orders"}`);
      } else if (res.failedCount > 0) {
        setExpanded(true);
      }
    } finally {
      setSyncingAll(false);
    }
  };

  const handleRetry = async (item: OutboxItem) => {
    setBusyId(item.id);
    try {
      const res = await retryOutboxItem(item.id);
      if (res.synced.some((s) => s.id === item.id)) {
        toast.success(`Synced ${item.label}`);
      } else {
        toast.error(`Still unable to sync ${item.label}`);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscard = async (item: OutboxItem) => {
    setBusyId(item.id);
    try {
      await discardOutboxItem(item.id);
      toast(`Discarded queued ${item.label}`);
    } finally {
      setBusyId(null);
    }
  };

  const hasFailures = failedItems.length > 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 w-[min(420px,calc(100vw-2rem))] print:hidden"
    >
      <div
        className={cn(
          "overflow-hidden rounded-2xl border shadow-[0_14px_34px_-14px_rgba(28,25,23,0.45)] backdrop-blur-md transition-colors duration-200",
          hasFailures
            ? "border-destructive/40 bg-[#fff5f5]/95 text-[#7f1d1d] dark:border-destructive/50 dark:bg-[#2a1515]/95 dark:text-red-100"
            : !online
              ? "border-amber-500/40 bg-[#1f1a17]/95 text-white"
              : "border-amber-500/35 bg-card/95 text-foreground",
        )}
      >
        <div className="flex items-center gap-3 px-4 py-3">
          <span
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-full",
              hasFailures
                ? "bg-destructive/15 text-destructive dark:bg-destructive/25 dark:text-red-300"
                : !online
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
            )}
          >
            {hasFailures ? (
              <AlertTriangle className="size-4" />
            ) : !online ? (
              <WifiOff className="size-4" />
            ) : (
              <RefreshCw className={cn("size-4", (syncingAll || pendingItems.some((i) => i.status === "syncing")) && "animate-spin")} />
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {!online && (
                <span className="rounded-md bg-amber-500 px-1.5 py-0.5 text-[10.5px] font-bold tracking-wide text-[#1c1917] uppercase">
                  OFFLINE
                </span>
              )}
              {pendingItems.length > 0 && (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums",
                    !online
                      ? "bg-white/15 text-white"
                      : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                  )}
                >
                  Pending Sync · {pendingItems.length}
                </span>
              )}
              {hasFailures && (
                <span className="rounded-md bg-destructive px-1.5 py-0.5 text-[10.5px] font-semibold text-white tabular-nums">
                  {failedItems.length} failed{pausedItems.length ? ` · ${pausedItems.length} paused` : ""}
                </span>
              )}
            </div>
            <p
              className={cn(
                "mt-1 text-[12px] leading-4",
                !online && !hasFailures ? "text-white/75" : hasFailures ? "text-[#991b1b] dark:text-red-200/85" : "text-muted-foreground",
              )}
            >
              {hasFailures
                ? "Some offline orders need attention before syncing."
                : !online
                  ? "Order creation queues locally. Payments, refunds & shifts require the server."
                  : "Replaying queued orders to the POS server…"}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {online && pendingItems.length > 0 && (
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={syncingAll}
                className="h-8 rounded-lg border border-current/20 px-2.5 text-[12px] font-medium transition-transform duration-150 hover:bg-black/5 active:scale-[0.97] disabled:opacity-50 dark:hover:bg-white/10"
              >
                Sync
              </button>
            )}
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                aria-label={expanded ? "Hide queued orders" : "Show queued orders"}
                className="grid size-8 place-items-center rounded-lg border border-current/20 transition-transform duration-150 hover:bg-black/5 active:scale-[0.97] dark:hover:bg-white/10"
              >
                {expanded ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
              </button>
            )}
          </div>
        </div>

        {(expanded || hasFailures) && items.length > 0 && (
          <ul className="max-h-60 divide-y divide-current/10 overflow-y-auto border-t border-current/10 px-4 py-1 text-[12.5px]">
            {items.map((item) => {
              const busy = busyId === item.id;
              return (
                <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {item.label}
                      <span className="ml-1.5 text-[11px] font-normal uppercase opacity-75">
                        · {item.status}
                      </span>
                    </p>
                    {item.lastError && (
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] opacity-80">{item.lastError}</p>
                    )}
                  </div>
                  {(item.status === "failed" || item.status === "pending") && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {online && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRetry(item)}
                          className="h-7 rounded-lg bg-foreground px-2.5 text-[11.5px] font-medium text-background transition-transform duration-150 hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                        >
                          Retry
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDiscard(item)}
                        aria-label={`Discard ${item.label}`}
                        className="grid size-7 place-items-center rounded-lg border border-current/20 transition-transform duration-150 hover:bg-black/5 active:scale-[0.97] disabled:opacity-50 dark:hover:bg-white/10"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
