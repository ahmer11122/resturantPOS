"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Plus, Printer as PrinterIcon, Trash2, X } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import type { PayMethod, Settings } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { ZonesEditor } from "@/components/delivery/zones-editor";
import { Chips, Group, LINK_ACTION, MUTED, NumField, PILL, Row, Segmented, SelectField, StatusBadge, TextField, Toggle } from "./settings-bits";
import { BackupGroups, BranchesPage, NotifyPage, ProfilePage, ReceiptPage, RolesPage, ThemeRow, type PageProps } from "./settings-pages";

/* The fifteen pages of Settings. Each is a stack of grouped cards of label-left / control-right rows. */

const KINDS = [
  { v: "dine" as const, label: "Dine-in" },
  { v: "take" as const, label: "Takeaway" },
  { v: "del" as const, label: "Delivery" },
];

/* ------------------------------------------------------------ 1 · general */

export function GeneralPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Region">
        <Row label="Currency" help="Pakistani rupee. All prices and reports use it.">
          <span className="inline-flex h-10 items-center rounded-[12px] bg-[#f3f0ec] px-3.5 text-[13.5px] font-semibold text-[#57534e] dark:bg-white/[0.06] dark:text-white/70">Rs · PKR</span>
        </Row>
        <Row label="Date format" help={s.dateFormat === "dmy" ? "07/12/2026" : s.dateFormat === "mdy" ? "12/07/2026" : "2026-12-07"}>
          <Segmented label="Date format" value={s.dateFormat} onChange={(v) => set("dateFormat", v)} options={[{ v: "dmy", label: "DD/MM/YYYY" }, { v: "mdy", label: "MM/DD/YYYY" }, { v: "ymd", label: "YYYY-MM-DD" }]} />
        </Row>
        <Row label="Time format" help={s.timeFormat === "12" ? "8:42 PM" : "20:42"}>
          <Segmented label="Time format" value={s.timeFormat} onChange={(v) => set("timeFormat", v)} options={[{ v: "12", label: "12-hour" }, { v: "24", label: "24-hour" }]} />
        </Row>
      </Group>

      <Group title="Business day">
        <Row label="Day closes at" help="Sales after midnight count for the previous day until this time." htmlFor="st-close">
          <TextField id="st-close" label="Day closes at" type="time" w="w-[140px]" value={s.dayCloses} onChange={(v) => set("dayCloses", v)} />
        </Row>
      </Group>

      <Group title="Appearance">
        <ThemeRow />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 2 · restaurant profile */

export function RestaurantPage(p: PageProps) {
  return (
    <>
      <ProfilePage {...p} />
      <BranchesPage {...p} />
    </>
  );
}

/* ------------------------------------------------------------ 3 · orders */

export function OrdersPage(p: PageProps) {
  const { s, set } = p;
  const session = useSession();
  const canManageZones = Boolean(session?.perms?.includes("staff"));
  return (
    <>
      <Group title="Order types">
        <Row label="Order types you take" help="Only these show on the POS. Keep at least one.">
          <Chips value={s.orderTypes} options={KINDS} onChange={(v) => v.length && set("orderTypes", v)} />
        </Row>
        <Row label="Customer phone is required for" help="The cashier cannot send the order without it.">
          <Chips value={s.phoneRequired} options={KINDS} onChange={(v) => set("phoneRequired", v)} />
        </Row>
      </Group>

      <Group title="Order numbers">
        <Row label="Prefix" help={`Orders print as ${s.orderPrefix}${s.nextOrderNo}.`} htmlFor="st-prefix">
          <TextField id="st-prefix" label="Order number prefix" w="w-[110px]" value={s.orderPrefix} onChange={(v) => set("orderPrefix", v.toUpperCase().slice(0, 6))} />
        </Row>
        <Row label="Next order number" help="Numbers carry on from here; they never repeat in a day.">
          <NumField label="Next order number" value={s.nextOrderNo} onChange={(v) => set("nextOrderNo", Math.max(1, v))} w="w-[110px]" />
        </Row>
      </Group>

      <Group title="Taking orders">
        <Row label="Hold orders" help="Park an order and finish it later, for guests still deciding.">
          <Toggle on={s.holdOrders} onChange={(v) => set("holdOrders", v)} label="Hold orders" />
        </Row>
        <Row label="Quoted waiting time" help="What the cashier tells takeaway and delivery guests.">
          <NumField label="Quoted waiting time" value={s.prepEstimate} max={180} onChange={(v) => set("prepEstimate", v)} unit="min" />
        </Row>
      </Group>

      <Group title="Delivery">
        <Row label="Smallest delivery order">
          <NumField label="Smallest delivery order" before="Rs" value={s.minDelivery} onChange={(v) => set("minDelivery", v)} w="w-[110px]" />
        </Row>
        <Row label="Delivery area" help="From each branch, for your own riders.">
          <NumField label="Delivery area" value={s.deliveryRadius} max={50} onChange={(v) => set("deliveryRadius", v)} unit="km" />
        </Row>
      </Group>

      <div className="space-y-2.5 pt-2">
        <div className="px-1">
          <h3 className="text-[13px] font-semibold tracking-tight text-foreground">Delivery zones</h3>
          <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
            Per-area delivery fees, minimums, and free-delivery thresholds used on the POS cart.
          </p>
        </div>
        <ZonesEditor canManageZones={canManageZones} />
      </div>
    </>
  );
}

/* ------------------------------------------------------------ 4 · tables & dining */

export function TablesPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Table service">
        <Row label="Table service" help={s.tableService ? "Dine-in orders are tied to a table on the floor plan." : "Dine-in orders are taken at the counter, without tables."}>
          <Toggle on={s.tableService} onChange={(v) => set("tableService", v)} label="Table service" />
        </Row>
        <Row label="Ask for the number of guests">
          <Toggle on={s.guestsRequired} onChange={(v) => set("guestsRequired", v)} label="Ask for the number of guests" />
        </Row>
        <Row label="Assign a waiter to each table" help="The waiter's name prints on the bill.">
          <Toggle on={s.assignWaiter} onChange={(v) => set("assignWaiter", v)} label="Assign a waiter to each table" />
        </Row>
        <Row label="Merge and move tables" help="Join tables for a large party, or move guests to another table.">
          <Toggle on={s.mergeTables} onChange={(v) => set("mergeTables", v)} label="Merge and move tables" />
        </Row>
        <Row label="Free the table after payment" help={s.autoFreeTable ? "It turns green as soon as the bill is paid." : "A waiter marks it free after clearing it."}>
          <Toggle on={s.autoFreeTable} onChange={(v) => set("autoFreeTable", v)} label="Free the table after payment" />
        </Row>
      </Group>

      <Group title="Timing & deposits">
        <Row label="Table turn target" help="Tables open longer than this are flagged on the floor plan.">
          <NumField label="Table turn target" value={s.turnTarget} max={300} onChange={(v) => set("turnTarget", v)} unit="min" />
        </Row>
        <Row label="Hold a reservation for" help="After this, a no-show table is released.">
          <NumField label="Hold a reservation for" value={s.reservationHold} max={120} onChange={(v) => set("reservationHold", v)} unit="min" />
        </Row>
        <Row label="Deposit required from" help="Bookings with at least this many guests ask for a deposit (0 disables).">
          <NumField label="Deposit required from party size" value={s.depositFromGuests} max={100} onChange={(v) => set("depositFromGuests", v)} unit="guests" w="w-[120px]" />
        </Row>
        <Row label="Deposit per guest" help="Suggested deposit collected per guest for large reservations.">
          <NumField label="Deposit per guest" before="Rs" value={s.depositPerGuest} onChange={(v) => set("depositPerGuest", v)} w="w-[116px]" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 5 · menu & categories */

export function MenuPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="On the POS">
        <Row label="Dish photos" help="Show photos on the order screen. Off makes the buttons smaller and faster to scan.">
          <Toggle on={s.showPhotos} onChange={(v) => set("showPhotos", v)} label="Dish photos" />
        </Row>
        <Row label="Order of dishes" help="Inside each category.">
          <Segmented label="Order of dishes" value={s.menuSort} onChange={(v) => set("menuSort", v)} options={[{ v: "popular", label: "Best sellers" }, { v: "az", label: "A to Z" }, { v: "manual", label: "My order" }]} />
        </Row>
        <Row label="Sold-out dishes" help={s.soldOut === "grey" ? "Shown greyed out, so the cashier knows they are off today." : "Hidden from the POS until back in stock."}>
          <Segmented label="Sold-out dishes" value={s.soldOut} onChange={(v) => set("soldOut", v)} options={[{ v: "grey", label: "Grey out" }, { v: "hide", label: "Hide" }]} />
        </Row>
      </Group>

      <Group title="Ordering a dish">
        <Row label="Ask for size and add-ons" help="Opens the options as soon as a dish with choices is tapped.">
          <Toggle on={s.askModifiers} onChange={(v) => set("askModifiers", v)} label="Ask for size and add-ons" />
        </Row>
        <Row label="Open-price items" help="Let the cashier type a price, for specials and off-menu dishes.">
          <Toggle on={s.openPrice} onChange={(v) => set("openPrice", v)} label="Open-price items" />
        </Row>
        <Row label="Mark sold out when stock runs out" help="Needs stock tracking in Inventory.">
          <Toggle on={s.auto86 && s.trackStock} disabled={!s.trackStock} onChange={(v) => set("auto86", v)} label="Mark sold out when stock runs out" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 6 · billing & receipt */

export function BillingPage(p: PageProps) {
  const { s, set } = p;
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  return (
    <>
      <Group title="Bills">
        <Row label="Invoice number prefix" help={`Bills print as ${s.billPrefix}000418.`} htmlFor="st-bill">
          <TextField id="st-bill" label="Invoice number prefix" w="w-[110px]" value={s.billPrefix} onChange={(v) => set("billPrefix", v.toUpperCase().slice(0, 6))} />
        </Row>
        <Row label="Print the bill before payment" help="The guest checks the bill at the table before paying.">
          <Toggle on={s.printBeforePay} onChange={(v) => set("printBeforePay", v)} label="Print the bill before payment" />
        </Row>
        <Row label="Split bills" help="By item, by seat or into equal parts.">
          <Toggle on={s.splitBill} onChange={(v) => set("splitBill", v)} label="Split bills" />
        </Row>
        <Row label="Reprinting a bill needs a manager PIN" help={isManager ? "Protects closed receipts from unauthorized reprints." : "Only managers can change this rule."}>
          <Toggle on={s.reprintNeedsPin} disabled={!isManager} onChange={(v) => set("reprintNeedsPin", v)} label="Reprinting a bill needs a manager PIN" />
        </Row>
      </Group>
      <ReceiptPage {...p} />
    </>
  );
}

/* ------------------------------------------------------------ 7 · payments */

const METHODS: { k: PayMethod; label: string; help: string; manual?: boolean }[] = [
  { k: "cash", label: "Cash", help: "Always on at the counter." },
  { k: "card", label: "Debit & credit card", help: "Through the bank card machine." },
  { k: "jazzcash", label: "JazzCash", help: "Manual record — verify the transfer on your phone.", manual: true },
  { k: "easypaisa", label: "Easypaisa", help: "Manual record — verify the transfer on your phone.", manual: true },
  { k: "bank", label: "Bank transfer", help: "Raast or IBFT, checked by the cashier." },
  { k: "credit", label: "On account", help: "Regular customers pay later, up to their limit." },
];

export function PaymentsPage(p: PageProps) {
  const { s, set } = p;
  return (
    <>
      <Group title="Accepted at the till">
        {METHODS.map((m) => (
          <Row key={m.k} label={m.label} help={m.help}>
            {m.manual && <StatusBadge on={false} offText="Manual record" />}
            <Toggle on={s.methods[m.k]} disabled={m.k === "cash"} onChange={(v) => set("methods", { ...s.methods, [m.k]: v })} label={`Accept ${m.label}`} />
          </Row>
        ))}
        <Row label="Foodpanda" help="Manual record — no live Foodpanda API sync in this version.">
          <StatusBadge on={false} offText="Manual record" />
        </Row>
      </Group>

      <Group title="At the counter">
        <Row label="Quick cash buttons" help="Rs 500, 1,000 and 5,000 buttons, and the change worked out.">
          <Toggle on={s.quickCash} onChange={(v) => set("quickCash", v)} label="Quick cash buttons" />
        </Row>
        <Row label="Tips" help="Add a tip line when paying by card or wallet.">
          <Toggle on={s.tips} onChange={(v) => set("tips", v)} label="Tips" />
        </Row>
        <Row label="On-account limit" help="The most a customer can owe before they must pay.">
          <NumField label="On-account limit" before="Rs" value={s.creditLimit} onChange={(v) => set("creditLimit", v)} w="w-[120px]" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 9 · kitchen & KDS */

export function KitchenPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Ticket timer">
        <Row label="Timer starts" help={s.timerStartsOn === "cook" ? "When the cook taps Start cooking." : "As soon as the order reaches the kitchen."}>
          <Segmented label="Timer starts" value={s.timerStartsOn} onChange={(v) => set("timerStartsOn", v)} options={[{ v: "cook", label: "On Start cooking" }, { v: "arrive", label: "On arrival" }]} />
        </Row>
        <Row label="Amber after" help="A heads-up that the ticket is getting slow.">
          <NumField label="Amber after" value={s.kdsWarn} max={s.kdsTarget} onChange={(v) => set("kdsWarn", v)} unit="min" />
        </Row>
        <Row label="Late after" help="The ticket turns red and managers are told.">
          <NumField label="Late after" value={s.kdsTarget} max={120} onChange={(v) => set("kdsTarget", v)} unit="min" />
        </Row>
      </Group>

      <Group title="Tickets">
        <Row label="Print KOT automatically" help="Prints in the kitchen when the order is sent, beside the screen.">
          <Toggle on={s.kotAutoPrint} onChange={(v) => set("kotAutoPrint", v)} label="Print KOT automatically" />
        </Row>
        <Row label="One KOT per station" help="Tandoor, BBQ and Bar each get only their own dishes.">
          <Toggle on={s.kotPerStation} onChange={(v) => set("kotPerStation", v)} label="One KOT per station" />
        </Row>
        <Row label="Sound for a new ticket">
          <Segmented label="Sound for a new ticket" value={s.ticketSound} onChange={(v) => set("ticketSound", v)} options={[{ v: "chime", label: "Chime" }, { v: "bell", label: "Bell" }, { v: "off", label: "Off" }]} />
        </Row>
        <Row label="Tell the waiter when food is ready" help="A note on their POS when the kitchen taps Mark ready.">
          <Toggle on={s.bumpTellsWaiter} onChange={(v) => set("bumpTellsWaiter", v)} label="Tell the waiter when food is ready" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 10 · printers & devices */

type PrinterPrintsRole = "receipt" | "Kitchen" | "BBQ" | "Tandoor" | "Bar";

interface ServerPrinterDto {
  id: string;
  branchId: string;
  name: string;
  linkType: "LAN" | "USB";
  address: string;
  paperWidth: 58 | 80;
  prints: PrinterPrintsRole;
  kickDrawer: boolean;
  enabled: boolean;
  updatedAt: number;
}

const PRINTER_ROLES: { id: PrinterPrintsRole; name: string }[] = [
  { id: "receipt", name: "Receipts & bills" },
  { id: "Kitchen", name: "KOT · Kitchen" },
  { id: "BBQ", name: "KOT · BBQ" },
  { id: "Tandoor", name: "KOT · Tandoor" },
  { id: "Bar", name: "KOT · Bar" },
];

const PRINT_ROLE_LABEL: Record<PrinterPrintsRole, string> = {
  receipt: "Receipts & bills",
  Kitchen: "KOT · Kitchen",
  BBQ: "KOT · BBQ",
  Tandoor: "KOT · Tandoor",
  Bar: "KOT · Bar",
};

export function DevicesPage({ s, set }: PageProps) {
  const session = useSession();
  const queryClient = useQueryClient();
  const canManage = Boolean(session?.perms?.includes("staff"));
  const canTest = Boolean(session?.perms?.includes("staff") || session?.perms?.includes("dayClose"));

  const printersQuery = useQuery({
    queryKey: ["printers", session?.branchId ?? "default"],
    queryFn: () => apiGet<{ printers: ServerPrinterDto[] }>("/api/printers"),
    enabled: Boolean(session && !session.locked),
    staleTime: 15_000,
  });

  const serverPrinters = printersQuery.data?.printers ?? [];
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrints, setNewPrints] = useState<PrinterPrintsRole>("Kitchen");
  const [newLink, setNewLink] = useState<"LAN" | "USB">("LAN");
  const [newPaper, setNewPaper] = useState<"58" | "80">("80");
  const [newAddress, setNewAddress] = useState("");
  const [newKick, setNewKick] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [addressDrafts, setAddressDrafts] = useState<Record<string, string>>({});
  const [testState, setTestState] = useState<Record<string, { ok: boolean; error?: string }>>({});

  const refreshPrinters = () => void queryClient.invalidateQueries({ queryKey: ["printers"] });

  const addPrinter = async () => {
    if (!newName.trim()) return;
    setBusyId("new");
    try {
      await apiPost("/api/printers", {
        name: newName.trim(),
        prints: newPrints,
        linkType: newLink,
        paperWidth: Number(newPaper) === 58 ? 58 : 80,
        address: newAddress.trim(),
        kickDrawer: newPrints === "receipt" ? newKick : false,
        enabled: true,
      });
      setNewName("");
      setNewAddress("");
      setAdding(false);
      refreshPrinters();
      toast.success("Printer added", { description: "Saved to the branch printer list." });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not add printer");
    } finally {
      setBusyId(null);
    }
  };

  const patchPrinter = async (
    pr: ServerPrinterDto,
    patch: Partial<{
      name: string;
      linkType: "LAN" | "USB";
      address: string;
      paperWidth: 58 | 80;
      prints: PrinterPrintsRole;
      kickDrawer: boolean;
      enabled: boolean;
    }>,
  ) => {
    setBusyId(pr.id);
    try {
      await apiPatch(`/api/printers/${encodeURIComponent(pr.id)}`, patch);
      if (patch.name !== undefined) {
        setNameDrafts((prev) => {
          const next = { ...prev };
          delete next[pr.id];
          return next;
        });
      }
      if (patch.address !== undefined) {
        setAddressDrafts((prev) => {
          const next = { ...prev };
          delete next[pr.id];
          return next;
        });
      }
      refreshPrinters();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : `Could not update ${pr.name}`);
    } finally {
      setBusyId(null);
    }
  };

  const removePrinter = async (pr: ServerPrinterDto) => {
    setBusyId(pr.id);
    try {
      await apiDelete(`/api/printers/${encodeURIComponent(pr.id)}`);
      refreshPrinters();
      toast.success(`Removed ${pr.name}`);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : `Could not delete ${pr.name}`);
    } finally {
      setBusyId(null);
    }
  };

  const runTestPrint = async (pr: ServerPrinterDto) => {
    setBusyId(pr.id);
    try {
      const res = await apiPost<{
        ok: boolean;
        error?: string;
        paperWidth: number;
        bytesSent: number;
      }>(`/api/printers/${encodeURIComponent(pr.id)}/test`, {});
      setTestState((prev) => ({ ...prev, [pr.id]: { ok: res.ok, error: res.error } }));
      if (!res.ok) {
        toast.error(`${pr.name} print failed`, {
          description: res.error ?? "Check its cable, IP address (:9100), and power.",
          action: {
            label: "Retry",
            onClick: () => {
              void runTestPrint(pr);
            },
          },
        });
      } else {
        toast.success(`Test page sent to ${pr.name}`, {
          description: `${res.paperWidth}mm ESC/POS · ${res.bytesSent} bytes`,
        });
      }
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not reach printer";
      setTestState((prev) => ({ ...prev, [pr.id]: { ok: false, error: msg } }));
      toast.error(`${pr.name} print failed`, {
        description: msg,
        action: {
          label: "Retry",
          onClick: () => {
            void runTestPrint(pr);
          },
        },
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <Group
        title="Printers (58mm & 80mm ESC/POS)"
        action={
          canManage ? (
            <button type="button" onClick={() => setAdding((a) => !a)} className={LINK_ACTION}>
              {adding ? <X className="size-3.5" /> : <Plus className="size-3.5" />} {adding ? "Cancel" : "Add printer"}
            </button>
          ) : null
        }
      >
        {adding && (
          <Row label="New printer" help="Saves immediately to this branch. LAN printers use TCP :9100 by default.">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <TextField label="Printer name" placeholder="e.g. Rooftop printer" value={newName} onChange={setNewName} w="w-full sm:w-[170px]" />
              <SelectField
                label="Prints"
                value={newPrints}
                onChange={(v) => {
                  const role = v as PrinterPrintsRole;
                  setNewPrints(role);
                  setNewKick(role === "receipt");
                }}
                options={PRINTER_ROLES}
              />
              <Segmented
                label="Connection"
                value={newLink}
                onChange={(v) => setNewLink(v as "LAN" | "USB")}
                options={[{ v: "LAN", label: "LAN" }, { v: "USB", label: "USB" }]}
              />
              <Segmented
                label="Paper width"
                value={newPaper}
                onChange={(v) => setNewPaper(v as "58" | "80")}
                options={[{ v: "58", label: "58 mm" }, { v: "80", label: "80 mm" }]}
              />
              <TextField
                label="Printer address"
                placeholder={newLink === "LAN" ? "192.168.1.201:9100" : "/dev/usb/lp0"}
                value={newAddress}
                onChange={setNewAddress}
                w="w-full sm:w-[180px]"
              />
              {newPrints === "receipt" && (
                <label className="inline-flex items-center gap-2 text-[12px] font-medium text-[#57534e] dark:text-white/70">
                  <Toggle on={newKick} onChange={setNewKick} label="Kick cash drawer" />
                  Drawer
                </label>
              )}
              <button
                type="button"
                disabled={busyId === "new" || !newName.trim()}
                onClick={() => void addPrinter()}
                className={cn(PILL, "bg-[#ea580c] text-white ring-0 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-50")}
              >
                Add
              </button>
            </div>
          </Row>
        )}

        {printersQuery.isError ? (
          <Row label="Could not load printers" help={printersQuery.error instanceof Error ? printersQuery.error.message : "Check server connection and try again."}>
            <button
              type="button"
              onClick={() => void printersQuery.refetch()}
              className={cn(PILL, "transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
            >
              Retry
            </button>
          </Row>
        ) : serverPrinters.length === 0 ? (
          <Row label="No printers configured" help="Add a LAN (:9100) or USB (/dev/usb/lp0) thermal printer for receipts or kitchen stations.">
            <span className={cn("text-[12.5px] tabular-nums", MUTED)}>{printersQuery.isLoading ? "Loading…" : "0 printers"}</span>
          </Row>
        ) : (
          serverPrinters.map((pr) => {
            const draftName = nameDrafts[pr.id] ?? pr.name;
            const nameDirty = draftName.trim() !== "" && draftName.trim() !== pr.name;
            const draftAddr = addressDrafts[pr.id] ?? pr.address;
            const addrDirty = draftAddr.trim() !== pr.address;
            const lastTest = testState[pr.id];
            const isBusy = busyId === pr.id;
            return (
              <Row
                key={pr.id}
                label={
                  <span className="flex items-center gap-2.5">
                    <span className="grid size-7 shrink-0 place-items-center rounded-[9px] bg-[#eef1f6] text-[#55698a] dark:bg-[#3f5f8f]/20 dark:text-[#a5b8d6]">
                      <PrinterIcon className="size-[15px]" strokeWidth={1.9} />
                    </span>
                    {canManage ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <TextField
                          label={`Printer name for ${pr.name}`}
                          value={draftName}
                          onChange={(v) => setNameDrafts((prev) => ({ ...prev, [pr.id]: v }))}
                          w="w-[170px]"
                        />
                        {nameDirty && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void patchPrinter(pr, { name: draftName.trim() })}
                            className={cn(PILL, "bg-[#ea580c] text-white ring-0 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97]")}
                          >
                            Save
                          </button>
                        )}
                      </span>
                    ) : (
                      pr.name
                    )}
                  </span>
                }
                help={
                  <p className={cn("mt-0.5 pl-[38px] text-[12px]", MUTED)}>
                    {PRINT_ROLE_LABEL[pr.prints]} · {pr.linkType} · {pr.paperWidth} mm
                    {pr.kickDrawer ? " · Cash drawer" : ""}
                    {lastTest && !lastTest.ok && lastTest.error ? (
                      <span className="ml-1.5 text-destructive">· {lastTest.error}</span>
                    ) : null}
                  </p>
                }
              >
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {pr.enabled ? (
                    lastTest ? (
                      <StatusBadge on={lastTest.ok} onText="Online" offText="Print failed" />
                    ) : (
                      <StatusBadge on={Boolean(pr.address.trim())} onText="Ready" offText="No address" />
                    )
                  ) : (
                    <StatusBadge on={false} offText="Turned off" />
                  )}

                  {canManage && (
                    <>
                      <SelectField
                        label={`${pr.name} role`}
                        value={pr.prints}
                        onChange={(v) => {
                          const role = v as PrinterPrintsRole;
                          void patchPrinter(pr, {
                            prints: role,
                            kickDrawer: role === "receipt" ? pr.kickDrawer : false,
                          });
                        }}
                        options={PRINTER_ROLES}
                      />
                      <Segmented
                        label={`${pr.name} connection`}
                        value={pr.linkType}
                        onChange={(v) => void patchPrinter(pr, { linkType: v as "LAN" | "USB" })}
                        options={[{ v: "LAN", label: "LAN" }, { v: "USB", label: "USB" }]}
                      />
                      <TextField
                        label={`${pr.name} address`}
                        placeholder={pr.linkType === "LAN" ? "192.168.1.201:9100" : "/dev/usb/lp0"}
                        value={draftAddr}
                        onChange={(v) => setAddressDrafts((prev) => ({ ...prev, [pr.id]: v }))}
                        w="w-[165px]"
                      />
                      {addrDirty && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void patchPrinter(pr, { address: draftAddr.trim() })}
                          className={cn(PILL, "bg-[#ea580c] text-white ring-0 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97]")}
                        >
                          Save
                        </button>
                      )}
                      <Segmented
                        label={`${pr.name} paper width`}
                        value={String(pr.paperWidth)}
                        onChange={(v) => void patchPrinter(pr, { paperWidth: v === "58" ? 58 : 80 })}
                        options={[{ v: "58", label: "58" }, { v: "80", label: "80" }]}
                      />
                      {pr.prints === "receipt" && (
                        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#57534e] dark:text-white/70">
                          <Toggle
                            on={pr.kickDrawer}
                            disabled={isBusy}
                            onChange={(v) => void patchPrinter(pr, { kickDrawer: v })}
                            label={`${pr.name} kick cash drawer`}
                          />
                          Drawer
                        </label>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    className={cn(PILL, "transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
                    disabled={!canTest || isBusy}
                    onClick={() => void runTestPrint(pr)}
                  >
                    Test print
                  </button>

                  {canManage && (
                    <>
                      <Toggle
                        on={pr.enabled}
                        disabled={isBusy}
                        onChange={(v) => void patchPrinter(pr, { enabled: v })}
                        label={`${pr.name} on`}
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={`Delete ${pr.name}`}
                        onClick={() => void removePrinter(pr)}
                        className="grid size-8 place-items-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-destructive/10 hover:text-destructive active:scale-[0.97]"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </Row>
            );
          })
        )}
      </Group>

      <Group title="Other devices">
        <Row label="Cash drawer opens" help="The drawer is wired to the receipt printer marked Cash drawer above.">
          <Segmented label="Cash drawer opens" value={s.drawerKick} onChange={(v) => set("drawerKick", v)} options={[{ v: "cash", label: "On Cash Only" }, { v: "all", label: "Every Payment" }, { v: "never", label: "Never" }]} />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 11 · staff & permissions */

export function StaffPage(p: PageProps) {
  const { s, set } = p;
  return (
    <>
      <RolesPage {...p} />
      <Group title="Attendance">
        <Row label="Paid breaks" help={s.paidBreaks ? "Breaks count as working time." : "Breaks are taken off the hours worked."}>
          <Toggle on={s.paidBreaks} onChange={(v) => set("paidBreaks", v)} label="Paid breaks" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 12 · inventory */

export function InventoryPage({ s, set }: PageProps) {
  const off = !s.trackStock;
  return (
    <>
      <Group title="Stock tracking">
        <Row label="Track stock" help={s.trackStock ? "Ingredients are used up as dishes are sold, from each dish's recipe." : "Off: stock is not counted."}>
          <Toggle on={s.trackStock} onChange={(v) => set("trackStock", v)} label="Track stock" />
        </Row>
        <Row label="Take stock out when" help="Sent to kitchen counts food that was cooked, even if the bill is not paid yet.">
          <Segmented label="Take stock out when" value={s.deductOn} onChange={(v) => !off && set("deductOn", v)} options={[{ v: "sent", label: "Sent to kitchen" }, { v: "paid", label: "Bill is paid" }]} />
        </Row>
        <Row label="Sell when stock shows zero" help="Counts are not always exact; on lets the cashier still sell.">
          <Toggle on={s.sellWhenOut} disabled={off} onChange={(v) => set("sellWhenOut", v)} label="Sell when stock shows zero" />
        </Row>
      </Group>

      <Group title="Alerts & waste">
        <Row label="Low stock alert" help="When an item falls below this share of its usual level.">
          <NumField label="Low stock alert" value={s.lowStockPct} max={100} onChange={(v) => set("lowStockPct", v)} unit="%" />
        </Row>
        <Row label="Waste needs a reason" help="Spoiled, burnt or dropped, for the waste report.">
          <Toggle on={s.wasteNeedsReason} disabled={off} onChange={(v) => set("wasteNeedsReason", v)} label="Waste needs a reason" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 13 · discounts & promotions */

export function DiscountsPage({ s, set }: PageProps) {
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const [next, setNext] = useState(25);
  const presets = [...s.discountPresets].sort((a, b) => a - b);
  return (
    <>
      <Group title="Discounts">
        <Row label="Discount buttons" help="The quick % buttons on the POS and on bills.">
          <span className="flex flex-wrap items-center gap-1.5">
            {presets.map((d) => (
              <span key={d} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#fff1e8] pr-1.5 pl-3 text-[12.5px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">
                {d}%
                <button type="button" aria-label={`Remove ${d}%`} onClick={() => presets.length > 1 && set("discountPresets", presets.filter((x) => x !== d))} className="grid size-5 place-items-center rounded-full hover:bg-[#c2410c]/10">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            {presets.length < 6 && (
              <span className="flex items-center gap-1">
                <NumField label="New discount button" value={next} max={100} onChange={setNext} unit="%" w="w-[76px]" />
                <button type="button" aria-label="Add discount button" onClick={() => next > 0 && !presets.includes(next) && set("discountPresets", [...presets, next])} className={cn(PILL, "px-2.5")}>
                  <Plus className="size-3.5" />
                </button>
              </span>
            )}
          </span>
        </Row>
        <Row label="Largest discount without a PIN" help={isManager ? "Bigger discounts ask for a manager PIN." : "Only managers can change this limit."}>
          <NumField label="Largest discount without a PIN" disabled={!isManager} value={s.discountMax} max={100} onChange={(v) => isManager && set("discountMax", v)} unit="%" />
        </Row>
      </Group>

      <Group title="Happy hour">
        <Row label="Happy hour" help={s.happyHour ? `${s.happyPct}% off ${s.happyOn === "drinks" ? "drinks" : "the whole menu"}, every day.` : "Off."}>
          <Toggle on={s.happyHour} onChange={(v) => set("happyHour", v)} label="Happy hour" />
        </Row>
        <Row label="Time">
          <TextField label="Happy hour starts" type="time" w="w-[130px]" value={s.happyFrom} onChange={(v) => set("happyFrom", v)} />
          <span className={cn("text-[12.5px]", MUTED)}>to</span>
          <TextField label="Happy hour ends" type="time" w="w-[130px]" value={s.happyTo} onChange={(v) => set("happyTo", v)} />
        </Row>
        <Row label="Discount">
          <NumField label="Happy hour discount" value={s.happyPct} max={100} onChange={(v) => set("happyPct", v)} unit="%" />
          <Segmented label="Happy hour applies to" value={s.happyOn} onChange={(v) => set("happyOn", v)} options={[{ v: "drinks", label: "Drinks" }, { v: "all", label: "Whole menu" }]} />
        </Row>
      </Group>

      <Group title="Promotions">
        <Row label="Promo codes" help="The cashier can type a code from your social media posts.">
          <Toggle on={s.promoCodes} onChange={(v) => set("promoCodes", v)} label="Promo codes" />
        </Row>
        <Row label="Loyalty points" help={s.loyalty ? `${s.loyaltyRate} point per Rs 100 spent. 100 points = Rs 100 off.` : "Guests do not collect points."}>
          <NumField label="Points per Rs 100" value={s.loyaltyRate} max={10} onChange={(v) => set("loyaltyRate", Math.max(1, v))} unit="pt" w="w-[84px]" />
          <Toggle on={s.loyalty} onChange={(v) => set("loyalty", v)} label="Loyalty points" />
        </Row>
        <Row label="Max bill paid with points" help="Caps how much of a single bill can be redeemed with loyalty points.">
          <NumField label="Max loyalty redemption percent" value={s.loyaltyMaxRedeemPct} max={100} onChange={(v) => set("loyaltyMaxRedeemPct", v)} unit="%" w="w-[92px]" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ 14 · notifications */

export function NotificationsPage(p: PageProps) {
  return <NotifyPage {...p} />;
}

/* ------------------------------------------------------------ 15 · security & privacy */

export function SecurityPage(p: PageProps) {
  const { s, set } = p;
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const [signingOutAll, setSigningOutAll] = useState(false);

  const signOutAll = async () => {
    if (!isManager || signingOutAll) return;
    setSigningOutAll(true);
    try {
      const res = await apiPost<{ revokedCount: number }>("/api/auth/logout", { all: true });
      toast.success(
        res.revokedCount > 0
          ? `Signed out ${res.revokedCount} other session${res.revokedCount === 1 ? "" : "s"}`
          : "No other active sessions found",
        { description: "Other tills must sign in again with a PIN." },
      );
    } catch (err) {
      toast.error("Could not sign out other tills", {
        description: err instanceof ApiClientError ? err.message : "Manager access is required.",
      });
    } finally {
      setSigningOutAll(false);
    }
  };

  return (
    <>
      <Group title="Sign-in">
        {!isManager && (
          <Row label="Manager only" help="Only managers can change security settings or sign out other tills." />
        )}
        <Row label="Lock the till after" help="When nobody uses it for this long. The next person signs in with their PIN.">
          <Segmented label="Lock the till after" disabled={!isManager} value={s.autoLock} onChange={(v) => isManager && set("autoLock", v)} options={[{ v: "1", label: "1 min" }, { v: "5", label: "5 min" }, { v: "15", label: "15 min" }, { v: "off", label: "Never" }]} />
        </Row>
        <Row label="Staff PIN length">
          <Segmented label="Staff PIN length" disabled={!isManager} value={s.pinLength} onChange={(v) => isManager && set("pinLength", v)} options={[{ v: "4", label: "4 digits" }, { v: "6", label: "6 digits" }]} />
        </Row>
        <Row label="Signed-in tills" help="Signs out every other till and kitchen screen on this branch.">
          <button
            type="button"
            disabled={!isManager || signingOutAll}
            className={cn(PILL, "text-[#b42318] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:ring-[#fecdca] active:scale-[0.97] dark:text-[#fca5a5] dark:hover:ring-red-400/30")}
            onClick={() => void signOutAll()}
          >
            <LogOut className="size-3.5" /> {signingOutAll ? "Signing out…" : "Sign out all"}
          </button>
        </Row>
      </Group>

      <Group title="Privacy">
        <Row label="Hide customer phone numbers" help="Shown as 0300 •••• 412 on receipts and to staff without the Customers permission.">
          <Toggle on={s.maskPhones} disabled={!isManager} onChange={(v) => set("maskPhones", v)} label="Hide customer phone numbers" />
        </Row>
        <Row label="Activity log" help="Every void, refund, discount and setting change is recorded with who did it. Always on.">
          <StatusBadge on onText="Recording" />
        </Row>
      </Group>

      <BackupGroups {...p} />
    </>
  );
}

/* re-exported so the screen imports every page from one place */
export { TaxPage, BillExample, ReceiptPreview } from "./settings-pages";
export type { Settings };
