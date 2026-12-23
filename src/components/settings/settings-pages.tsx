"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, DatabaseBackup, Download, Minus, Plus, RotateCcw } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api-client";
import { toast } from "@/lib/toast";
import { useIsDark, setTheme } from "@/hooks/use-theme";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useSession } from "@/lib/session";
import { useServerSettings } from "@/lib/use-settings";
import { DEFAULT_SETTINGS, TAX_AUTHORITIES, type Settings } from "@/lib/settings";
import { PAPER } from "@/components/kitchen/kot-paper";
import { cn } from "@/lib/utils";
import { RolesGroups } from "./roles-editor";
import { RestoreBackupDialog } from "./restore-backup-dialog";
import { CARD, Chips, Group, MUTED, NumField, PILL, Row, Segmented, SelectField, StatusBadge, TextField, Toggle } from "./settings-bits";

export interface PageProps {
  s: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  replace: (s: Settings) => void;
}

const rs = (n: number) => `Rs ${Math.round(n).toLocaleString("en-PK")}`;
const authorityName = (id: string) => TAX_AUTHORITIES.find((a) => a.id === id)?.name ?? id;

/* ------------------------------------------------------------ restaurant profile */

export function ProfilePage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Restaurant">
        <Row label="Restaurant name" help="Shown on the top bar, bills and reports." htmlFor="st-name">
          <TextField id="st-name" label="Restaurant name" value={s.name} onChange={(v) => set("name", v)} />
        </Row>
        <Row label="Legal name" help="The registered company name, for tax invoices." htmlFor="st-legal">
          <TextField id="st-legal" label="Legal name" value={s.legalName} onChange={(v) => set("legalName", v)} />
        </Row>
        <Row label="Phone" htmlFor="st-phone">
          <TextField id="st-phone" label="Phone" type="tel" value={s.phone} onChange={(v) => set("phone", v)} />
        </Row>
        <Row label="Accounts email" help="Used as the restaurant contact email. Automatic email sending is not configured yet." htmlFor="st-email">
          <TextField id="st-email" label="Accounts email" type="email" value={s.email} onChange={(v) => set("email", v)} />
        </Row>
      </Group>

      <Group title="Tax registration">
        <Row label="NTN" help="National Tax Number from FBR." htmlFor="st-ntn">
          <TextField id="st-ntn" label="NTN" w="w-full sm:w-[200px]" value={s.ntn} onChange={(v) => set("ntn", v)} />
        </Row>
        <Row label={`${s.authority} registration number`} help={`Your number with ${authorityName(s.authority)}.`} htmlFor="st-pra">
          <TextField id="st-pra" label="Provincial registration number" w="w-full sm:w-[200px]" value={s.praNo} onChange={(v) => set("praNo", v)} />
        </Row>
      </Group>

    </>
  );
}

/* ------------------------------------------------------------ branches */

export function BranchesPage({ s, set }: PageProps) {
  const { branch } = useDashboard();
  const serverSettings = useServerSettings();
  const serverBranch = serverSettings.data?.branch;
  const activeId = serverBranch?.id ?? branch.id;
  const activeName = serverBranch?.name ?? branch.name;
  const b = s.branches[activeId] ?? {
    address: serverBranch?.address ?? "",
    phone: serverBranch?.phone ?? "",
    opens: serverBranch?.opensAt ?? "12:00",
    closes: serverBranch?.closesAt ?? "01:00",
    open: serverBranch?.isOpen ?? true,
  };
  const patch = (change: Partial<typeof b>) =>
    set("branches", { ...s.branches, [activeId]: { ...b, ...change } });

  return (
    <Group
      title={activeName}
      action={
        <span className="flex items-center gap-2">
          <span className="inline-flex h-6 items-center rounded-full bg-[#f3f0ec] px-2.5 text-[11.5px] font-semibold text-[#78716c] dark:bg-white/[0.06] dark:text-white/55">
            Single-branch
          </span>
          <StatusBadge on={b.open} onText="Taking orders" offText="Closed" />
        </span>
      }
    >
      <Row label="Address" htmlFor={`st-${activeId}-addr`}>
        <TextField id={`st-${activeId}-addr`} label={`${activeName} address`} w="w-full sm:w-[340px]" value={b.address} onChange={(v) => patch({ address: v })} />
      </Row>
      <Row label="Phone" htmlFor={`st-${activeId}-phone`}>
        <TextField id={`st-${activeId}-phone`} label={`${activeName} phone`} type="tel" w="w-full sm:w-[200px]" value={b.phone} onChange={(v) => patch({ phone: v })} />
      </Row>
      <Row label="Opening hours" help="A closing time after midnight runs into the next day.">
        <TextField label={`${activeName} opens`} type="time" w="w-[130px]" value={b.opens} onChange={(v) => patch({ opens: v })} />
        <span className={cn("text-[12.5px]", MUTED)}>to</span>
        <TextField label={`${activeName} closes`} type="time" w="w-[130px]" value={b.closes} onChange={(v) => patch({ closes: v })} />
      </Row>
      <Row label="Taking orders" help={b.open ? "Tills can send orders for this branch." : "Paused: tills cannot send orders for this branch."}>
        <Toggle on={b.open} onChange={(v) => patch({ open: v })} label={`${activeName} taking orders`} />
      </Row>
    </Group>
  );
}

/* ------------------------------------------------------------ taxes & charges */

export function TaxPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Sales tax">
        <Row label="Tax authority" help="Rates and the invoice format follow this authority." htmlFor="st-auth">
          <SelectField id="st-auth" label="Tax authority" value={s.authority} options={TAX_AUTHORITIES} onChange={(v) => set("authority", v)} />
        </Row>
        <Row label="Tax on cash payments" help={`Standard ${s.authority} rate on restaurant services.`} htmlFor="st-taxcash">
          <NumField id="st-taxcash" label="Tax on cash payments" value={s.taxCash} max={100} onChange={(v) => set("taxCash", v)} unit="%" />
        </Row>
        <Row label="Tax on card & wallet payments" help="Reduced rate when the guest pays by card, JazzCash or Easypaisa." htmlFor="st-taxcard">
          <NumField id="st-taxcard" label="Tax on card and wallet payments" value={s.taxCard} max={100} onChange={(v) => set("taxCard", v)} unit="%" />
        </Row>
        <Row label="Menu prices include tax" help={s.inclusive ? "Tax is taken out of the menu price." : "Tax is added on top of the menu price at checkout."}>
          <Toggle on={s.inclusive} onChange={(v) => set("inclusive", v)} label="Menu prices include tax" />
        </Row>
      </Group>

      <Group title="Charges">
        <Row
          label="Service charge"
          help={
            <span className="mt-2 block">
              <Chips
                value={s.serviceOn}
                onChange={(v) => set("serviceOn", v)}
                options={[
                  { v: "dine", label: "Dine-in" },
                  { v: "take", label: "Takeaway" },
                  { v: "del", label: "Delivery" },
                ]}
              />
            </span>
          }
        >
          <NumField label="Service charge rate" value={s.serviceRate} max={100} onChange={(v) => set("serviceRate", v)} unit="%" />
          <Toggle on={s.service} onChange={(v) => set("service", v)} label="Service charge" />
        </Row>
        <Row label="Delivery charge" help="Free when the order is above the second amount.">
          <NumField label="Delivery charge" before="Rs" value={s.deliveryFee} onChange={(v) => set("deliveryFee", v)} w="w-[104px]" />
          <span className={cn("text-[12.5px]", MUTED)}>free above</span>
          <NumField label="Free delivery above" before="Rs" value={s.freeAbove} onChange={(v) => set("freeAbove", v)} w="w-[116px]" />
        </Row>
        <Row label="Packaging charge" help="Takeaway boxes and bags, per order.">
          <NumField label="Packaging charge" before="Rs" value={s.packagingFee} onChange={(v) => set("packagingFee", v)} w="w-[104px]" />
          <Toggle on={s.packaging} onChange={(v) => set("packaging", v)} label="Packaging charge" />
        </Row>
      </Group>

      <Group title="Rounding">
        <Row label="Round the bill total" help={s.round === "off" ? "Bills keep their exact amount." : `Rs 2,547 becomes ${rs(Math.round(2547 / Number(s.round)) * Number(s.round))}, so the cashier needs less change.`}>
          <Segmented
            label="Round the bill total"
            value={s.round}
            onChange={(v) => set("round", v)}
            options={[
              { v: "off", label: "Off" },
              { v: "1", label: "Rs 1" },
              { v: "5", label: "Rs 5" },
              { v: "10", label: "Rs 10" },
            ]}
          />
        </Row>
      </Group>

      <Group title={`${s.authority} e-invoicing`}>
        <Row
          label="Live invoice reporting"
          help={`Live ${s.authority}/FBR POS-ID reporting is not integrated yet. Bills print with local reference numbers only.`}
        >
          <StatusBadge on={false} offText="Not integrated" />
        </Row>
      </Group>
    </>
  );
}

/** Worked example beside Taxes & charges, so every number has a meaning. */
export function BillExample({ s }: { s: Settings }) {
  const food = 2000;
  const svc = s.service && s.serviceOn.includes("dine") ? (food * s.serviceRate) / 100 : 0;
  const step = s.round === "off" ? 1 : Number(s.round);
  const r = (n: number) => Math.round(n / step) * step;
  const total = (rate: number) => (s.inclusive ? food + svc : (food + svc) * (1 + rate / 100));
  return (
    <aside className={cn(CARD, "p-5")}>
      <p className="text-[11px] font-semibold tracking-[0.08em] text-[#a8a29e] uppercase">How a bill adds up</p>
      <p className="mt-1 text-[13.5px] font-semibold">Dine-in order of Rs 2,000</p>
      <dl className="mt-4 flex flex-col gap-2.5 text-[13px]">
        <Line k="Food" v={rs(food)} />
        <Line k={`Service charge ${s.serviceRate}%`} v={svc ? rs(svc) : "—"} />
        <Line k={`${s.authority} tax ${s.taxCash}%`} v={s.inclusive ? "in the price" : rs(((food + svc) * s.taxCash) / 100)} />
      </dl>
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-[14px] bg-[#f7f5f2] p-3 dark:bg-white/[0.04]">
          <span className={cn("text-[11.5px] font-medium", MUTED)}>Guest pays cash</span>
          <b className="mt-0.5 block text-[19px] font-semibold tracking-[-0.02em] tabular-nums">{rs(r(total(s.taxCash)))}</b>
        </div>
        <div className="rounded-[14px] bg-[#fff1e8] p-3 dark:bg-[#f26b2a]/10">
          <span className="text-[11.5px] font-medium text-[#c2410c] dark:text-[#fdba74]">Pays by card · {s.taxCard}%</span>
          <b className="mt-0.5 block text-[19px] font-semibold tracking-[-0.02em] text-[#9a3412] tabular-nums dark:text-[#fed7aa]">{rs(r(total(s.taxCard)))}</b>
        </div>
      </div>
      <p className={cn("mt-4 border-t border-dashed border-[#e7e3df] pt-3 text-[12px] leading-[1.5] dark:border-white/10", MUTED)}>
        Updates as you change the settings. Nothing reaches the tills until you press Save.
      </p>
    </aside>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={MUTED}>{k}</dt>
      <dd className="font-semibold tabular-nums">{v}</dd>
    </div>
  );
}

/* ------------------------------------------------------------ receipt */

export function ReceiptPage({ s, set }: PageProps) {
  return (
    <>
      <Group title="Top of the receipt">
        <Row label="Name on the receipt" htmlFor="st-rname">
          <TextField id="st-rname" label="Name on the receipt" value={s.receiptName} onChange={(v) => set("receiptName", v)} />
        </Row>
        <Row label="Branch address & phone" help="Printed under the name.">
          <Toggle on={s.showAddress} onChange={(v) => set("showAddress", v)} label="Print branch address and phone" />
        </Row>
        <Row label={`NTN & ${s.authority} number`} help="Needed for a valid tax invoice.">
          <Toggle on={s.showNtn} onChange={(v) => set("showNtn", v)} label="Print NTN and registration number" />
        </Row>
      </Group>

      <Group title="What prints on the bill">
        <Row label="Waiter name">
          <Toggle on={s.showWaiter} onChange={(v) => set("showWaiter", v)} label="Print waiter name" />
        </Row>
        <Row label="Item notes" help="Such as “less spicy”, under the dish.">
          <Toggle on={s.showNotes} onChange={(v) => set("showNotes", v)} label="Print item notes" />
        </Row>
        <Row label="Tax breakdown" help="Service charge, tax and rounding as separate lines.">
          <Toggle on={s.showTaxBreak} onChange={(v) => set("showTaxBreak", v)} label="Print tax breakdown" />
        </Row>
        <Row label={`${s.authority} verification QR`} help={`Live ${s.authority}/FBR verification QR is not integrated yet.`}>
          <StatusBadge on={false} offText="Not integrated" />
        </Row>
      </Group>

      <Group title="Thank-you note">
        <Row label="Message" help="Printed at the bottom." htmlFor="st-footer">
          <TextField id="st-footer" label="Thank-you message" w="w-full sm:w-[340px]" value={s.footer} onChange={(v) => set("footer", v)} />
        </Row>
        <Row label="Language">
          <Segmented
            label="Thank-you note language"
            value={s.footerLang}
            onChange={(v) => set("footerLang", v)}
            options={[
              { v: "en", label: "English" },
              { v: "ur", label: "اردو" },
              { v: "both", label: "Both" },
            ]}
          />
        </Row>
      </Group>

      <Group title="Printing">
        <Row label="Paper width">
          <Segmented label="Paper width" value={s.paper} onChange={(v) => set("paper", v)} options={[{ v: "58", label: "58 mm" }, { v: "80", label: "80 mm" }]} />
        </Row>
        <Row label="Copies" help="Per payment. A second copy is handy for the cash file.">
          <span className="flex h-9 items-center gap-1 rounded-full bg-[#f3f0ec] p-1 dark:bg-white/[0.06]">
            <button type="button" aria-label="One copy less" onClick={() => set("copies", Math.max(1, s.copies - 1))} className="grid size-7 place-items-center rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.1)] dark:bg-white/15">
              <Minus className="size-3.5" />
            </button>
            <b className="w-6 text-center text-[13.5px] tabular-nums">{s.copies}</b>
            <button type="button" aria-label="One copy more" onClick={() => set("copies", Math.min(3, s.copies + 1))} className="grid size-7 place-items-center rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.1)] dark:bg-white/15">
              <Plus className="size-3.5" />
            </button>
          </span>
        </Row>
        <Row label="Print after payment" help={s.autoPrint ? "The receipt prints as soon as the bill is paid." : "The cashier taps Print on the bill."}>
          <Toggle on={s.autoPrint} onChange={(v) => set("autoPrint", v)} label="Print after payment" />
        </Row>
      </Group>
    </>
  );
}

const BILL = [
  { qty: 1, name: "Chicken Karahi (Full)", price: 2400, note: "Less spicy" },
  { qty: 4, name: "Garlic Naan", price: 120 },
  { qty: 1, name: "Mutton Biryani", price: 850 },
  { qty: 2, name: "Mint Margarita", price: 350 },
];

/** Live preview beside Receipt & invoice, drawn at about real size. */
export function ReceiptPreview({ s }: { s: Settings }) {
  const { branch } = useDashboard();
  const serverSettings = useServerSettings();
  const activeId = serverSettings.data?.branch?.id ?? branch.id;
  const sub = BILL.reduce((a, b) => a + b.qty * b.price, 0);
  const svc = s.service && s.serviceOn.includes("dine") ? Math.round((sub * s.serviceRate) / 100) : 0;
  const tax = s.inclusive ? 0 : Math.round(((sub + svc) * s.taxCash) / 100);
  const exact = sub + svc + tax;
  const step = s.round === "off" ? 1 : Number(s.round);
  const total = Math.round(exact / step) * step;
  const b = s.branches[activeId] ?? {
    address: serverSettings.data?.branch?.address ?? "",
    phone: serverSettings.data?.branch?.phone ?? s.phone,
  };
  const n = (v: number) => Math.round(v).toLocaleString("en-PK");
  return (
    <aside aria-label="Receipt preview" className="pt-1">
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-[#a8a29e] uppercase">Live preview</span>
        <span className={cn("text-[12px] font-medium", MUTED)}>{s.paper} mm</span>
      </div>
      <div className="mt-4 flex justify-center">
        <div className={cn("px-4 pt-5 pb-7 font-ticket text-[10.5px] text-[#292524] drop-shadow-[0_10px_12px_rgba(60,35,20,0.14)]", s.paper === "80" ? "w-[256px]" : "w-[200px]")} style={{ ...PAPER, backgroundColor: "#fbfbf7" }}>
          <div className="text-center">
            <p className="text-[1.45em] leading-tight font-bold tracking-[0.04em]">{(s.receiptName || s.name).toUpperCase()}</p>
            {s.showAddress && (b.address || b.phone) && (
              <p className="text-[#57534e]">
                {[b.address, b.phone].filter(Boolean).join(" · ")}
              </p>
            )}
            {s.showNtn && (
              <p className="text-[#57534e]">
                NTN {s.ntn} · {s.authority} {s.praNo}
              </p>
            )}
          </div>
          <Dash />
          <div className="flex flex-wrap justify-between gap-x-3">
            <span>TABLE 7 · #1052</span>
            {s.showWaiter && <span>WAITER: USMAN</span>}
          </div>
          <Dash />
          <ul className="flex flex-col gap-1">
            {BILL.map((it) => (
              <li key={it.name}>
                <div className="flex justify-between gap-2">
                  <span>
                    {it.qty}× {it.name.toUpperCase()}
                  </span>
                  <span className="tabular-nums">{n(it.qty * it.price)}</span>
                </div>
                {s.showNotes && it.note && <p className="pl-4 text-[#78716c]">— {it.note.toUpperCase()}</p>}
              </li>
            ))}
          </ul>
          <Dash />
          <div className="flex flex-col gap-0.5 tabular-nums">
            <Pair k="SUBTOTAL" v={n(sub)} />
            {s.showTaxBreak && (
              <>
                {svc > 0 && <Pair k={`SERVICE ${s.serviceRate}%`} v={n(svc)} />}
                <Pair k={`${s.authority} TAX ${s.taxCash}%`} v={s.inclusive ? "INCL." : n(tax)} />
                {total !== exact && <Pair k="ROUNDING" v={n(total - exact)} />}
              </>
            )}
          </div>
          <div className="mt-1.5 flex justify-between border-y-[1.5px] border-[#292524] py-1 text-[1.3em] font-bold tabular-nums">
            <span>TOTAL</span>
            <span>RS {n(total)}</span>
          </div>
          <Dash />
          <div className="text-center">
            {s.footerLang !== "ur" && <p>{s.footer.toUpperCase()}</p>}
            {s.footerLang !== "en" && (
              <p dir="rtl" className="font-sans text-[1.1em]">
                تشریف آوری کا شکریہ، دوبارہ تشریف لائیں
              </p>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

const Dash = () => <span className="my-2 block border-t-[1.5px] border-dashed border-[#d6d3d1]" />;
const Pair = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between">
    <span>{k}</span>
    <span>{v}</span>
  </div>
);

/* ------------------------------------------------------------ roles & permissions */

export function RolesPage({ s, set }: PageProps) {
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  return (
    <>
      <RolesGroups />

      <Group title="Manager approval">
        {!isManager && (
          <Row label="Manager only" help="Only managers can change approval thresholds and PIN rules." />
        )}
        <Row label="Voids need a manager PIN" help={s.pinVoids ? `For any void above ${rs(s.voidLimit)}.` : "Anyone with the void permission can void."}>
          <NumField label="Void PIN limit" before="Rs" disabled={!isManager} value={s.voidLimit} onChange={(v) => isManager && set("voidLimit", v)} w="w-[104px]" />
          <Toggle on={s.pinVoids} disabled={!isManager} onChange={(v) => set("pinVoids", v)} label="Voids need a manager PIN" />
        </Row>
        <Row label="Refunds need a manager">
          <Toggle on={s.refundsNeedManager} disabled={!isManager} onChange={(v) => set("refundsNeedManager", v)} label="Refunds need a manager" />
        </Row>
        <Row label="Opening the drawer without a sale needs a PIN">
          <Toggle on={s.drawerNeedsPin} disabled={!isManager} onChange={(v) => set("drawerNeedsPin", v)} label="Opening the drawer without a sale needs a PIN" />
        </Row>
        <Row label="Expense approval threshold" help={s.expenseApprovalAbove > 0 ? `Expenses above ${rs(s.expenseApprovalAbove)} stay pending until approved.` : "0 means managers can approve their own expenses immediately."}>
          <NumField label="Expense approval threshold" before="Rs" disabled={!isManager} value={s.expenseApprovalAbove} onChange={(v) => isManager && set("expenseApprovalAbove", v)} w="w-[116px]" />
        </Row>
      </Group>
    </>
  );
}

/* ------------------------------------------------------------ notifications */

const ALERTS: { k: keyof Settings["notify"]; label: string; help: string }[] = [
  { k: "late", label: "Late kitchen orders", help: "A ticket passes its kitchen target." },
  { k: "stock", label: "Low stock", help: "An ingredient drops below its reorder level." },
  { k: "dayClose", label: "Day-close report", help: "Sales, cash and expenses when the day closes." },
  { k: "refunds", label: "Refunds & voids", help: "Each refund or void above the PIN limit." },
  { k: "reservations", label: "New reservations", help: "A guest books a table." },
];

export function NotifyPage({ s, set }: PageProps) {
  return (
    <Group title="In-app alerts">
      {ALERTS.map((a) => {
        const on = s.notify[a.k].includes("app");
        return (
          <Row key={a.k} label={a.label} help={on ? a.help : "Muted in the app."}>
            <Toggle
              on={on}
              onChange={(v) => set("notify", { ...s.notify, [a.k]: v ? ["app"] : [] })}
              label={a.label}
            />
          </Row>
        );
      })}
    </Group>
  );
}

/* ------------------------------------------------------------ connected apps */

/** One external integration row — honest status until the live API connector is wired. */
export function ConnectRow({ label, help }: PageProps & { app: "pra" | "foodpanda" | "jazzcash" | "easypaisa" | "whatsapp"; label: string; help: string }) {
  return (
    <Row label={label} help={`${help} External API sync is not integrated yet; manual recording works at the till.`}>
      <StatusBadge on={false} offText="Not integrated" />
    </Row>
  );
}

/* ------------------------------------------------------------ backup & data */

interface HealthBackupDto {
  backup: {
    snapshotCount: number;
    latestAt: number | null;
    stale: boolean;
    warning: string | null;
  };
}

function formatBackupTime(ms: number | null | undefined): string {
  if (!ms) return "Never";
  return new Date(ms).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function BackupGroups({ s, set, replace }: PageProps) {
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const queryClient = useQueryClient();
  const [backingUp, setBackingUp] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: () => apiGet<HealthBackupDto>("/api/system/health"),
    staleTime: 30_000,
  });
  const backup = healthQuery.data?.backup;
  const lastText = healthQuery.isLoading
    ? "Checking…"
    : backup
      ? `${formatBackupTime(backup.latestAt)} · ${backup.snapshotCount} snapshot${backup.snapshotCount === 1 ? "" : "s"}${backup.warning ? ` (${backup.warning})` : ""}`
      : "Unavailable";

  const runBackup = async () => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const res = await apiPost<{
        sizeBytes: number;
        snapshotCount: number;
        integrity: string;
      }>("/api/system/backup", {});
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["system", "health"] }),
        queryClient.invalidateQueries({ queryKey: ["system", "backups"] }),
      ]);
      toast.success("Backup created", {
        description: `${Math.round(res.sizeBytes / 1024)} KB verified (${res.integrity}) · ${res.snapshotCount} snapshots kept.`,
      });
    } catch (err) {
      toast.error("Backup failed", {
        description: err instanceof Error ? err.message : "Could not create database backup.",
      });
    } finally {
      setBackingUp(false);
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "spice-route-settings.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <Group title="Automatic backup">
        <Row label="Back up every night" help={s.autoBackup ? "Sales, menu, staff and settings, every night at the time on the right while the POS server is running (Asia/Karachi time)." : "Off. Only manual backups are kept."}>
          <TextField label="Backup time" type="time" w="w-[130px]" value={s.backupTime} onChange={(v) => set("backupTime", v)} />
          <Toggle on={s.autoBackup} onChange={(v) => set("autoBackup", v)} label="Back up every night" />
        </Row>
        <Row label="Last backup" help={lastText}>
          {isManager && (
            <button
              type="button"
              className={cn(PILL, "transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
              onClick={() => setRestoreOpen(true)}
            >
              <DatabaseBackup className="size-3.5" /> Restore backup
            </button>
          )}
          <button
            type="button"
            disabled={backingUp}
            className={cn(PILL, "transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
            onClick={() => void runBackup()}
          >
            {backingUp ? "Backing up…" : "Back up now"}
          </button>
        </Row>
      </Group>

      <Group title="Your data">
        <Row label="Download settings" help="A copy of these settings, to keep or move to a new branch.">
          <button type="button" className={PILL} onClick={download}>
            <Download className="size-3.5" /> Download
          </button>
        </Row>
        <Row label="Sales, bills & expenses" help="Export them from Reports.">
          <Link href="/reports" className={PILL}>
            Open Reports <ArrowUpRight className="size-3.5" />
          </Link>
        </Row>
        <Row label="Reset settings" help="Puts every setting back to how it started. You can still discard before saving.">
          <button type="button" className={cn(PILL, "text-[#b42318] hover:ring-[#fecdca] dark:text-[#fca5a5] dark:hover:ring-red-400/30")} onClick={() => replace(DEFAULT_SETTINGS)}>
            <RotateCcw className="size-3.5" /> Reset
          </button>
        </Row>
      </Group>

      {isManager && (
        <RestoreBackupDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
      )}
    </>
  );
}

/* ------------------------------------------------------------ theme */

export function ThemeRow() {
  const dark = useIsDark();
  return (
    <Row label="Colour theme" help="Changes right away on this device. The moon button on the top bar does the same.">
      <Segmented label="Colour theme" value={dark ? "dark" : "light"} onChange={(v) => setTheme(v === "dark")} options={[{ v: "light", label: "Light" }, { v: "dark", label: "Dark" }]} />
    </Row>
  );
}
