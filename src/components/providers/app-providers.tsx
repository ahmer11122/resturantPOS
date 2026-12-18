"use client";

import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { RealtimeBridge } from "@/hooks/use-realtime";
import { apiGet } from "@/lib/api-client";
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
    <QueryClientProvider client={queryClient}>
      <SettingsHydrator />
      <RealtimeBridge />
      {children}
    </QueryClientProvider>
  );
}
