"use client";

import { useEffect, useState, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { RealtimeBridge } from "@/hooks/use-realtime";
import { apiGet } from "@/lib/api-client";
import { flushOutbox, listOutboxItems, subscribeOutbox } from "@/lib/offline/queue";
import { useSession } from "@/lib/session";
import { hydrateSettingsFromServer, type ServerSettingsSnapshot } from "@/lib/settings";

function SettingsHydrator() {
  const session = useSession();
  const enabled = Boolean(session && !session.locked);

  const query = useQuery({
    queryKey: ["settings", session?.branchId ?? "default"],
    queryFn: () => apiGet<ServerSettingsSnapshot>("/api/settings"),
    enabled,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (query.data) {
      hydrateSettingsFromServer(query.data);
    }
  }, [query.data]);

  return null;
}

/**
 * Replays queued Dexie order mutations (`POST /api/orders` & `/send-round` only)
 * whenever the tablet is authenticated and online, invalidating TanStack Query caches on sync.
 */
function OfflineSyncBridge() {
  const session = useSession();
  const queryClient = useQueryClient();
  const enabled = Boolean(session && !session.locked);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    const triggerFlush = (force = false) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      void flushOutbox({
        force,
        onSynced: () => {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
          void queryClient.invalidateQueries({ queryKey: ["bills"] });
        },
      });
    };

    const handleOnline = () => triggerFlush(true);

    triggerFlush(false);
    window.addEventListener("online", handleOnline);

    const interval = setInterval(() => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      void listOutboxItems().then((items) => {
        if (items.some((i) => i.status === "pending")) {
          triggerFlush(false);
        }
      });
    }, 10_000);

    const unsub = subscribeOutbox(() => {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        void listOutboxItems().then((items) => {
          if (items.some((i) => i.status === "pending" && i.attempts === 0)) {
            triggerFlush(false);
          }
        });
      }
    });

    return () => {
      window.removeEventListener("online", handleOnline);
      clearInterval(interval);
      unsub();
    };
  }, [enabled, queryClient]);

  return null;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <MotionConfig reducedMotion="user" transition={{ ease: [0.23, 1, 0.32, 1], duration: 0.24 }}>
      <QueryClientProvider client={queryClient}>
        <SettingsHydrator />
        <RealtimeBridge />
        <OfflineSyncBridge />
        {children}
      </QueryClientProvider>
    </MotionConfig>
  );
}
