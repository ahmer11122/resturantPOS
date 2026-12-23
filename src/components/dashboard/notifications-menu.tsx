"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover } from "radix-ui";
import {
  Bell,
  BellOff,
  Bike,
  Boxes,
  CalendarClock,
  CalendarX2,
  CheckCheck,
  ChevronRight,
  Clock3,
  ConciergeBell,
  DatabaseBackup,
  QrCode,
  ReceiptText,
  type LucideIcon,
} from "lucide-react";
import { apiGet, apiPost } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import { notifiesInApp, useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";

interface ServerNotificationDto {
  id: string;
  kind: string;
  severity: "info" | "warn" | "urgent";
  title: string;
  body: string;
  href: string;
  createdAt: number;
  read: boolean;
}

interface NotificationsResponse {
  notifications: ServerNotificationDto[];
  unreadCount: number;
}

const ICON_BY_KIND: Record<string, LucideIcon> = {
  late: Clock3,
  ready: ConciergeBell,
  stock: Boxes,
  expense: ReceiptText,
  qr: QrCode,
  booking: CalendarClock,
  rider: Bike,
  "staff-late": Clock3,
  absent: CalendarX2,
  backup: DatabaseBackup,
};

function formatRelativeTime(createdAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - createdAt) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * The bell in the top bar backed by per-user persistent `/api/notifications` + `notification_reads`.
 * Works for all authenticated roles (zero dependency on `/api/reports/overview`).
 */
export function NotificationsMenu({ buttonClass }: { buttonClass: string }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const s = useSettings();
  const enabled = Boolean(session && !session.locked);
  const queryKey = ["notifications", session?.branchId ?? "default", session?.memberId ?? "anon"] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => apiGet<NotificationsResponse>("/api/notifications"),
    enabled,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/api/notifications/${encodeURIComponent(id)}/read`, {}),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });
      const prev = queryClient.getQueryData<NotificationsResponse>(queryKey);
      if (prev) {
        const nextList = prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n));
        queryClient.setQueryData<NotificationsResponse>(queryKey, {
          notifications: nextList,
          unreadCount: nextList.filter((n) => !n.read).length,
        });
      }
      return { prev };
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(queryKey, ctx.prev);
      toast.error(err instanceof Error ? err.message : "Could not mark notification read");
    },
    onSettled: invalidate,
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiPost("/api/notifications/read-all", {}),
    onSuccess: invalidate,
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not mark all notifications read");
    },
  });

  const clearReadMutation = useMutation({
    mutationFn: () => apiPost("/api/notifications/clear-read", {}),
    onSuccess: invalidate,
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not clear read notifications");
    },
  });

  const list = useMemo(() => {
    const raw = query.data?.notifications ?? [];
    const kindSetting: Record<string, keyof typeof s.notify | undefined> = {
      late: "late",
      stock: "stock",
      booking: "reservations",
    };
    return raw.filter((n) => {
      const key = kindSetting[n.kind];
      return !key || notifiesInApp(key, s);
    });
  }, [query.data?.notifications, s]);

  const unread = list.filter((n) => !n.read).length;
  const readCount = list.length - unread;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
          className={buttonClass}
        >
          <Bell className="size-[19px]" strokeWidth={1.9} />
          {unread > 0 && (
            <span className="absolute top-2 right-2.5 size-2 rounded-full bg-[#ea580c] ring-2 ring-[#fdfbf9] dark:ring-card" />
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={10}
          collisionPadding={12}
          aria-label="Notifications"
          className="z-50 flex max-h-[min(480px,calc(100svh-90px))] w-[min(340px,calc(100vw-1.5rem))] origin-(--radix-popover-content-transform-origin) flex-col overflow-hidden rounded-[18px] bg-white text-foreground shadow-[0_24px_60px_-18px_rgba(43,29,22,0.28)] ring-1 ring-[#efe4dc] duration-[160ms] ease-[var(--ease-out)] outline-none data-[state=closed]:pointer-events-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-[120ms] dark:bg-popover dark:ring-white/10"
        >
          {/* header */}
          <div className="flex items-start gap-3 border-b border-[#f3ece6] px-4 pt-3 pb-2.5 dark:border-white/[0.07]">
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold tracking-[-0.015em] text-[#2b1d16] dark:text-white">
                Notifications
              </p>
              <p className="text-[11.5px] text-[#8a7466] tabular-nums dark:text-white/50">
                {unread ? `${unread} new` : "All caught up"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => markAllMutation.mutate()}
              disabled={!unread || markAllMutation.isPending}
              className="-mr-1.5 inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold text-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fff3ea] active:scale-[0.97] disabled:pointer-events-none disabled:text-[#c9bcb2] dark:text-[#fdba74] dark:hover:bg-white/[0.06] dark:disabled:text-white/25"
            >
              <CheckCheck className="size-3.5" /> Mark all read
            </button>
          </div>

          {/* list */}
          {list.length ? (
            <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-y-contain p-1.5 [scrollbar-width:thin]">
              {list.map((n) => {
                const Icon = ICON_BY_KIND[n.kind] ?? Bell;
                const isNew = !n.read;
                const isUrgent = n.severity === "urgent" || n.kind === "late" || n.kind === "absent";
                const body = (
                  <>
                    <span
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-[10px] border",
                        isNew
                          ? "border-[#f6d5c0] bg-white dark:border-[#f26b2a]/30 dark:bg-white/[0.04]"
                          : "border-[#efe8e2] bg-[#faf8f6] dark:border-white/10 dark:bg-white/[0.03]",
                        isUrgent
                          ? "text-[#b91c1c] dark:text-[#f87171]"
                          : "text-[#e2541b] dark:text-[#ff8a4c]",
                      )}
                    >
                      <Icon className="size-[15px]" strokeWidth={1.8} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start gap-2">
                        <span
                          className={cn(
                            "min-w-0 flex-1 text-[12.5px] leading-[18px] tracking-[-0.01em] text-[#2b1d16] dark:text-white",
                            isNew ? "font-semibold" : "font-medium",
                          )}
                        >
                          {n.title}
                        </span>
                        {isNew && (
                          <span
                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#ea580c]"
                            aria-label="Unread"
                          />
                        )}
                      </span>
                      {n.body && (
                        <span className="block text-[11.5px] leading-4 text-[#78716c] dark:text-white/55">
                          {n.body}
                        </span>
                      )}
                      <span className="mt-1 block text-[9.5px] font-semibold tracking-[0.08em] text-[#a8a29e] uppercase tabular-nums dark:text-white/40">
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </span>
                  </>
                );
                const cls = cn(
                  "flex w-full items-start gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40 active:scale-[0.985]",
                  isNew
                    ? "bg-[#fff6f0] hover:bg-[#fff0e6] dark:bg-[#f26b2a]/[0.08] dark:hover:bg-[#f26b2a]/[0.12]"
                    : "hover:bg-[#faf8f6] dark:hover:bg-white/[0.04]",
                );
                const onSelect = () => {
                  if (isNew) markReadMutation.mutate(n.id);
                };
                return (
                  <li key={n.id}>
                    {n.href ? (
                      <Popover.Close asChild>
                        <Link href={n.href} onClick={onSelect} className={cls}>
                          {body}
                        </Link>
                      </Popover.Close>
                    ) : (
                      <button type="button" onClick={onSelect} className={cls}>
                        {body}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center px-6 py-12 text-center">
              <span className="grid size-12 place-items-center rounded-2xl bg-[#faf8f6] text-[#a8a29e] dark:bg-white/[0.05]">
                <BellOff className="size-5" />
              </span>
              <p className="mt-3 text-[14px] font-medium">No notifications</p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                {query.isError
                  ? "Could not load alerts right now."
                  : "New alerts from the kitchen, stock, expenses and staff show here."}
              </p>
            </div>
          )}

          {/* footer */}
          <div className="flex h-10 items-center border-t border-[#f3ece6] bg-[#fdfbf9] px-4 dark:border-white/[0.07] dark:bg-white/[0.02]">
            <span className="text-[11.5px] text-[#8a7466] tabular-nums dark:text-white/50">
              {list.length} active
            </span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => clearReadMutation.mutate()}
              disabled={!readCount || clearReadMutation.isPending}
              className="-mr-2 inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold text-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fff3ea] active:scale-[0.97] disabled:pointer-events-none disabled:text-[#c9bcb2] dark:text-[#fdba74] dark:hover:bg-white/[0.06] dark:disabled:text-white/25"
            >
              Clear read <ChevronRight className="size-3.5" />
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
