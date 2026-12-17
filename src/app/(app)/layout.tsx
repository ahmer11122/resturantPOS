import { AppProviders } from "@/components/providers/app-providers";
import { AppShell } from "@/components/app-shell";
import { DashboardProvider } from "@/components/dashboard/dashboard-context";
import { KitchenProvider } from "@/components/dashboard/kitchen-store";
import { PosProvider } from "@/components/pos/pos-store";
import { MenuProvider } from "@/components/menu/menu-store";
import { TablesProvider } from "@/components/tables/tables-store";
import { ReservationsProvider } from "@/components/reservations/reservations-store";
import { BillsProvider } from "@/components/bills/bills-store";
import { StaffProvider } from "@/components/staff/staff-store";
import { QrProvider } from "@/components/qr/qr-store";
import { ExpensesProvider } from "@/components/expenses/expenses-store";

/* Shared shell for every signed-in screen. Providers live here so state (branch, live bills,
   kitchen tickets) survives navigating between the dashboard and the POS terminal. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      <DashboardProvider>
        <KitchenProvider>
          <TablesProvider>
          <ReservationsProvider>
          <MenuProvider>
          <BillsProvider>
          <PosProvider>
          <StaffProvider>
          <ExpensesProvider>
            <QrProvider>
              <AppShell>{children}</AppShell>
            </QrProvider>
          </ExpensesProvider>
          </StaffProvider>
          </PosProvider>
          </BillsProvider>
          </MenuProvider>
          </ReservationsProvider>
          </TablesProvider>
        </KitchenProvider>
      </DashboardProvider>
    </AppProviders>
  );
}
