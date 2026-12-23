"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  Armchair,
  BadgePercent,
  Banknote,
  Bell,
  BookOpen,
  Camera,
  Check,
  ChefHat,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  Package,
  Percent,
  Printer,
  ReceiptText,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { apiGet } from "@/lib/api-client";
import { uploadResizedImage } from "@/lib/image-resize";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import {
  changedKeys,
  getSettings,
  loadSettings,
  saveSettingsAsync,
  subscribeSettings,
  type Settings,
} from "@/lib/settings";
import { cn } from "@/lib/utils";
import { CARD, LINE, MUTED } from "./settings-bits";
import type { PageProps } from "./settings-pages";
import {
  BillExample,
  BillingPage,
  DevicesPage,
  DiscountsPage,
  GeneralPage,
  InventoryPage,
  KitchenPage,
  MenuPage,
  NotificationsPage,
  OrdersPage,
  PaymentsPage,
  ReceiptPreview,
  RestaurantPage,
  SecurityPage,
  StaffPage,
  TablesPage,
  TaxPage,
} from "./settings-sections";
import { SEARCH_BOX, SEARCH_INPUT } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

interface MissingContext {
  activeBranchId: string;
  hasEnabledPrinter: boolean | null;
}

interface Section {
  id: string;
  /** its name in the list and on its panel */
  tab: string;
  about: string;
  /** extra words the search box matches */
  words: string;
  icon: LucideIcon;
  Page: ComponentType<PageProps>;
  Side?: ComponentType<{ s: Settings }>;
  /** what still needs filling in; empty when the section is complete */
  missing?: (s: Settings, ctx: MissingContext) => (string | false)[];
}

const SECTIONS: Section[] = [
  {
    id: "profile",
    tab: "Restaurant profile",
    about: "Your restaurant's name, contact details, tax registration, address and opening hours.",
    words: "name logo ntn email phone legal branch address hours open",
    icon: Store,
    Page: RestaurantPage,
    missing: (s, ctx) => {
      const activeBranch = s.branches[ctx.activeBranchId];
      return [
        !s.name.trim() && "restaurant name",
        !s.legalName.trim() && "legal name",
        !s.phone.trim() && "phone",
        !s.email.trim() && "accounts email",
        !s.ntn.trim() && "NTN",
        !s.praNo.trim() && `${s.authority} number`,
        activeBranch && (!activeBranch.address.trim() || !activeBranch.phone.trim()) ? "branch address or phone" : false,
      ];
    },
  },
  { id: "general", tab: "General", about: "Date and time, the business day and how the POS looks.", words: "date time format currency day close theme dark light appearance", icon: SlidersHorizontal, Page: GeneralPage },
  {
    id: "orders",
    tab: "Orders",
    about: "Which orders you take, their numbers, and delivery.",
    words: "dine-in takeaway delivery order number prefix hold minimum radius",
    icon: ClipboardList,
    Page: OrdersPage,
    missing: (s) => [!s.orderTypes.length && "an order type", !s.orderPrefix.trim() && "order number prefix"],
  },
  { id: "tables", tab: "Tables & dining", about: "How tables, guests and reservations work on the floor.", words: "table floor guests waiter merge move free turn reservation hold deposit", icon: Armchair, Page: TablesPage },
  { id: "menu", tab: "Menu & categories", about: "How dishes show and are ordered on the POS.", words: "menu dish category photos sort sold out 86 modifiers add-ons size open price", icon: BookOpen, Page: MenuPage },
  {
    id: "kitchen",
    tab: "Kitchen & KDS",
    about: "The kitchen screen's timers, tickets and sounds.",
    words: "kitchen kds kot ticket timer late amber station sound start cooking ready",
    icon: ChefHat,
    Page: KitchenPage,
    missing: (s) => [s.kdsWarn > s.kdsTarget && "an amber time before the late time"],
  },
  { id: "inventory", tab: "Inventory", about: "How stock is counted as dishes are sold.", words: "stock inventory recipe low stock waste deduct", icon: Package, Page: InventoryPage },
  {
    id: "billing",
    tab: "Billing & receipt",
    about: "Bill numbers, splitting, and what the printed receipt shows.",
    words: "bill invoice receipt print split reprint paper logo footer waiter copies thermal",
    icon: ReceiptText,
    Page: BillingPage,
    Side: ReceiptPreview,
    missing: (s) => [!s.billPrefix.trim() && "invoice number prefix", !(s.receiptName || s.name).trim() && "name on the receipt"],
  },
  {
    id: "payments",
    tab: "Payments",
    about: "How guests can pay, and what happens at the counter.",
    words: "cash card jazzcash easypaisa foodpanda bank transfer raast on account credit tips manual",
    icon: Banknote,
    Page: PaymentsPage,
  },
  { id: "tax", tab: "Tax & service charges", about: "How tax, service charge and rounding are added to every bill.", words: "pra srb fbr gst sales tax service charge delivery packaging rounding card", icon: Percent, Page: TaxPage, Side: BillExample },
  { id: "discounts", tab: "Discounts & promotions", about: "Discount buttons, limits, happy hour and loyalty.", words: "discount promo code happy hour loyalty points offer redeem", icon: BadgePercent, Page: DiscountsPage },
  { id: "staff", tab: "Staff & permissions", about: "Who can do what on the till, what needs a manager, and breaks.", words: "roles permissions pin void refund manager cashier waiter approval expense breaks", icon: Users, Page: StaffPage },
  { id: "security", tab: "Security & privacy", about: "Signing in, privacy, backups and your data.", words: "security lock pin sign out privacy phone activity log backup export download reset", icon: ShieldCheck, Page: SecurityPage },
  {
    id: "devices",
    tab: "Printers & devices",
    about: "Receipt and kitchen printers and the cash drawer.",
    words: "printer test print cash drawer usb lan escpos",
    icon: Printer,
    Page: DevicesPage,
    missing: (_s, ctx) => [ctx.hasEnabledPrinter === false && "an enabled printer"],
  },
  {
    id: "notifications",
    tab: "Notifications",
    about: "Which in-app alerts managers receive.",
    words: "alerts in app late stock reservation day close refunds",
    icon: Bell,
    Page: NotificationsPage,
  },
];

/** The five tabs, each a short list of sections down the left. */
const TABS: { id: string; label: string; sections: string[] }[] = [
  { id: "setup", label: "Restaurant Setup", sections: ["profile", "general"] },
  { id: "floor", label: "Orders & Floor", sections: ["orders", "tables", "menu", "kitchen", "inventory"] },
  { id: "billing", label: "Billing & Payments", sections: ["billing", "payments", "tax", "discounts"] },
  { id: "team", label: "Team & Security", sections: ["staff", "security"] },
  { id: "devices", label: "Devices & Alerts", sections: ["devices", "notifications"] },
];

const byId = (id: string) => SECTIONS.find((x) => x.id === id)!;
const tabOf = (id: string) => TABS.find((t) => t.sections.includes(id))!;
const missingIn = (sec: Section, s: Settings, ctx: MissingContext) =>
  (sec.missing?.(s, ctx).filter(Boolean) as string[] | undefined) ?? [];

const noSubscribe = () => () => {};

/** Saved settings live in this browser, so the screen renders on the client only (no server/client mismatch). */
export function SettingsScreen() {
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  return ready ? <Screen /> : <div className="h-[calc(100svh-4rem)] md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]" />;
}

function Screen() {
  const session = useSession();
  const { branch } = useDashboard();
  // ?s=tax opens a section directly
  const initial = new URLSearchParams(window.location.search).get("s");
  const [active, setActive] = useState(() => (SECTIONS.some((x) => x.id === initial) ? initial! : "profile"));
  // the section last open in each tab, so going back to a tab returns there
  const [lastIn, setLastIn] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Settings>(loadSettings);
  const [draft, setDraft] = useState<Settings>(saved);
  const [saving, setSaving] = useState(false);
  const savedRef = useRef<Settings>(saved);
  const scrollRef = useRef<HTMLDivElement>(null);

  const printersQuery = useQuery({
    queryKey: ["printers", session?.branchId ?? "default"],
    queryFn: () => apiGet<{ printers: Array<{ enabled: boolean }> }>("/api/printers"),
    enabled: Boolean(session && !session.locked),
    staleTime: 15_000,
  });

  const hasEnabledPrinter = printersQuery.data
    ? printersQuery.data.printers.some((p) => p.enabled)
    : null;
  const activeBranchId = session?.branchId ?? branch.id;

  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  // Keep clean fields synchronized when server settings hydrate or update from another till
  useEffect(() => {
    return subscribeSettings(() => {
      const latest = getSettings();
      const prevSaved = savedRef.current;
      savedRef.current = latest;
      setSaved(latest);
      setDraft((prevDraft) => {
        const merged: Settings = { ...prevDraft };
        for (const k of Object.keys(latest) as (keyof Settings)[]) {
          if (JSON.stringify(prevDraft[k]) === JSON.stringify(prevSaved[k])) {
            (merged as unknown as Record<string, unknown>)[k] = latest[k];
          }
        }
        return merged;
      });
    });
  }, []);

  const changed = changedKeys(draft, saved);
  const section = byId(active);
  const tab = tabOf(active);
  const missing = useMemo(
    () =>
      Object.fromEntries(
        SECTIONS.map((x) => [x.id, missingIn(x, draft, { activeBranchId, hasEnabledPrinter })]),
      ),
    [draft, activeBranchId, hasEnabledPrinter],
  );
  const done = SECTIONS.filter((x) => !missing[x.id].length).length;

  const open = (id: string) => {
    setActive(id);
    setLastIn((m) => ({ ...m, [tabOf(id).id]: id }));
    window.history.replaceState(null, "", `?s=${id}`);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const props: PageProps = {
    s: draft,
    set: (key, value) => setDraft((d) => ({ ...d, [key]: value })),
    replace: setDraft,
  };

  const save = async () => {
    if (!changed.length || saving) return;
    setSaving(true);
    try {
      const res = await saveSettingsAsync(draft, saved);
      if (!res.ok) {
        toast.error("Settings not saved", { description: res.message });
        return;
      }
      savedRef.current = res.settings;
      setSaved(res.settings);
      setDraft(res.settings);
      toast.success("Settings saved", { description: "Tills use the new settings from the next order." });
    } finally {
      setSaving(false);
    }
  };

  // Ctrl S / ⌘S saves
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { Page, Side } = section;
  const items = tab.sections.map(byId);

  return (
    <div ref={scrollRef} className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="p-4 sm:p-6 md:px-px md:pt-px">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-4">
          <ScreenHeading className="mr-auto" trail={[{ label: "Finance" }, { label: "Settings" }]} title="Settings" description={saved.name.trim() || branch.name} />
          <SettingsSearch onOpen={open} />
        </div>

        <TabStrip active={tab.id} onPick={(id) => open(lastIn[id] ?? TABS.find((t) => t.id === id)!.sections[0])} />

        {tab.id === "setup" && <RestaurantCard s={draft} set={props.set} activeBranchId={activeBranchId} branchName={branch.name} done={done} missing={missing} onOpen={open} />}

        <div className={cn("mt-5 grid items-start gap-5 lg:grid-cols-[212px_minmax(0,1fr)] lg:gap-6", Side && "xl:grid-cols-[212px_minmax(0,1fr)_272px]")}>
          <SectionList items={items} active={active} missing={missing} onPick={open} />

          {/* the open section */}
          <section aria-labelledby="settings-panel-title" className={cn(CARD, "min-w-0 overflow-clip")}>
            <header className="flex items-center gap-3.5 px-5 py-4">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#fdeee4] text-[#ea580c] dark:bg-[#f26b2a]/15 dark:text-[#fb923c]">
                <section.icon className="size-[17px]" strokeWidth={1.9} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="settings-panel-title" className="text-[15px] font-semibold tracking-[-0.01em]">
                  {section.tab}
                </h2>
                <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>{section.about}</p>
              </div>
              <Status missing={missing[section.id]} />
            </header>

            <Page {...props} />

            {/* save: pale until something changes, then it stays in view at the bottom */}
            <div className={cn("flex items-center gap-2 border-t px-5 py-4", LINE, changed.length > 0 && "sticky bottom-0 z-10 bg-white/90 backdrop-blur-md dark:bg-card/90")}>
              <button
                type="button"
                onClick={() => void save()}
                disabled={!changed.length || saving}
                className="h-9 rounded-full bg-[#ea580c] px-6 text-[13px] font-semibold text-white transition-colors hover:bg-[#c2410c] disabled:bg-[#f6bb9b] dark:disabled:bg-[#ea580c]/35 dark:disabled:text-white/60"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              {changed.length > 0 && (
                <>
                  <button type="button" onClick={() => setDraft(saved)} className="h-9 rounded-full px-4 text-[13px] font-semibold text-[#78716c] transition-colors hover:bg-[#f5f1ed] hover:text-[#1c1917] dark:hover:bg-white/[0.06] dark:hover:text-white">
                    Discard
                  </button>
                  <span className="ml-auto flex items-center gap-1.5 text-[12px] font-medium text-[#c2410c] dark:text-[#fdba74]">
                    <span className="size-1.5 rounded-full bg-[#ea580c]" />
                    {changed.length} unsaved {changed.length === 1 ? "change" : "changes"}
                  </span>
                </>
              )}
            </div>
          </section>

          {Side && (
            <div className="lg:col-start-2 xl:sticky xl:top-[5.75rem] xl:col-start-auto">
              <Side s={draft} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Status({ missing }: { missing: string[] }) {
  return missing.length ? (
    <span title={`Still to do: ${missing.join(", ")}.`} className="inline-flex shrink-0 cursor-help items-center gap-1 text-[12px] font-semibold text-[#c2410c] dark:text-[#fdba74]">
      <CircleAlert className="size-3.5" strokeWidth={2.2} /> Incomplete
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[#15803d] dark:text-[#4ade80]">
      <CircleCheck className="size-3.5" strokeWidth={2.2} /> Complete
    </span>
  );
}

/* ------------------------------------------------------------ search */

/** Finds a section by name or by what is in it; Enter opens the first match. */
function SettingsSearch({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLInputElement>(null);

  // Ctrl K / ⌘K jumps to the settings search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const term = q.trim().toLowerCase();
  // sections whose name matches come first, then the ones that only mention it
  const hits = term
    ? SECTIONS.filter((x) => `${x.tab} ${x.about} ${x.words} ${tabOf(x.id).label}`.toLowerCase().includes(term)).sort((a, b) => Number(!a.tab.toLowerCase().includes(term)) - Number(!b.tab.toLowerCase().includes(term)))
    : [];
  const pick = (id: string) => {
    onOpen(id);
    setQ("");
    ref.current?.blur();
  };

  return (
    <div className="relative w-full sm:w-[268px]">
      <label className={cn(SEARCH_BOX, "h-10 gap-2.5 border-[#ebe2db] bg-white px-4")}>
        <Search className="size-4 shrink-0 text-[#e8571c]" strokeWidth={2} />
        <input
          ref={ref}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
          }}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setHi((i) => (e.key === "ArrowDown" ? Math.min(i + 1, hits.length - 1) : Math.max(i - 1, 0)));
            }
            if (e.key === "Enter" && hits[hi]) pick(hits[hi].id);
            if (e.key === "Escape") setQ("");
          }}
          placeholder="Search settings"
          aria-label="Search settings"
          aria-expanded={focus && !!term}
          aria-controls="settings-search-results"
          role="combobox"
          className={cn(SEARCH_INPUT, "text-[13.5px] placeholder:text-[#8a7a70]")}
        />
        {q && (
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setQ("")} aria-label="Clear search" className="grid size-6 place-items-center rounded-full text-[#a8a29e] hover:bg-[#f3f0ec] dark:hover:bg-white/10">
            <X className="size-3.5" />
          </button>
        )}
      </label>

      {focus && term && (
        <div id="settings-search-results" role="listbox" onMouseDown={(e) => e.preventDefault()} className={cn(CARD, "absolute top-full right-0 z-30 mt-2 w-full min-w-[300px] p-1.5 shadow-[0_18px_40px_-18px_rgba(60,35,20,0.4)]")}>
          {hits.length ? (
            hits.map((x, i) => (
              <button
                key={x.id}
                type="button"
                role="option"
                aria-selected={i === hi}
                onMouseEnter={() => setHi(i)}
                onClick={() => pick(x.id)}
                className={cn("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left", i === hi && "bg-[#faf6f2] dark:bg-white/[0.06]")}
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#fdeee4] text-[#ea580c] dark:bg-[#f26b2a]/15">
                  <x.icon className="size-[15px]" strokeWidth={1.9} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{x.tab}</span>
                  <span className={cn("block truncate text-[11.5px]", MUTED)}>{tabOf(x.id).label}</span>
                </span>
              </button>
            ))
          ) : (
            <p className={cn("px-3 py-3 text-[12.5px]", MUTED)}>Nothing matches “{q.trim()}”.</p>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ tabs and the section list */

function TabStrip({ active, onPick }: { active: string; onPick: (id: string) => void }) {
  return (
    <nav aria-label="Settings" className="-mx-4 mt-6 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 md:mx-0 md:px-0">
      <div className="flex min-w-max gap-0.5 border-b border-[#ebe5e0] dark:border-white/10">
        {TABS.map((t) => {
          const on = t.id === active;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onPick(t.id)}
              aria-current={on ? "page" : undefined}
              className={cn(
                "relative px-3 pt-1 pb-3 text-[13.5px] whitespace-nowrap transition-colors",
                on ? "font-semibold text-[#1c1917] dark:text-white" : "font-medium text-[#78716c] hover:text-[#1c1917] dark:text-white/50 dark:hover:text-white",
              )}
            >
              {t.label}
              {on && <motion.span layoutId="settings-tab" className="absolute inset-x-1.5 -bottom-px h-[2px] rounded-full bg-[#ea580c]" />}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function SectionList({ items, active, missing, onPick }: { items: Section[]; active: string; missing: Record<string, string[]>; onPick: (id: string) => void }) {
  return (
    <nav aria-label="Sections" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:sticky lg:top-[5.75rem] lg:mx-0 lg:overflow-visible lg:px-0">
      <ul className="flex min-w-max gap-1.5 lg:min-w-0 lg:flex-col lg:gap-1">
        {items.map((x) => {
          const on = x.id === active;
          const ok = !missing[x.id].length;
          const Icon = x.icon;
          return (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => onPick(x.id)}
                aria-current={on ? "true" : undefined}
                className={cn(
                  "relative flex w-full items-center gap-3 rounded-[14px] py-2.5 pr-3 pl-4 text-left transition-colors",
                  on ? "bg-white shadow-[0_8px_22px_-16px_rgba(60,35,20,0.45)] ring-1 ring-[#efe9e4] dark:bg-white/[0.07] dark:shadow-none dark:ring-white/[0.07]" : "hover:bg-white/60 dark:hover:bg-white/[0.04]",
                )}
              >
                {on && <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-[#ea580c]" />}
                {ok ? (
                  <Check className="size-4 shrink-0 text-[#16a34a]" strokeWidth={2.4} />
                ) : (
                  <Icon className={cn("size-4 shrink-0", on ? "text-[#ea580c]" : "text-[#a8a29e]")} strokeWidth={1.9} />
                )}
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-[13.5px]", on ? "font-semibold text-[#1c1917] dark:text-white" : "font-medium text-[#6b625c] dark:text-white/65")}>{x.tab}</span>
                  <span className={cn("block text-[11.5px]", ok ? "text-[#a8a29e] dark:text-white/40" : "font-semibold text-[#c2410c] dark:text-[#fdba74]")}>{ok ? "Complete" : "Incomplete"}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/* ------------------------------------------------------------ the restaurant card */

function RestaurantCard({
  s,
  set,
  activeBranchId,
  branchName,
  done,
  missing,
  onOpen,
}: {
  s: Settings;
  set: PageProps["set"];
  activeBranchId: string;
  branchName: string;
  done: number;
  missing: Record<string, string[]>;
  onOpen: (id: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const total = SECTIONS.length;
  const pct = Math.round((done / total) * 100);
  const activeBranch = s.branches[activeBranchId];
  const state = activeBranch ? (activeBranch.open ? `${branchName} taking orders` : `${branchName} closed`) : branchName;
  const next = SECTIONS.find((x) => missing[x.id].length);
  const name = s.name.trim() || branchName;

  const pickLogo = async (f: File | undefined) => {
    if (!f || uploadingLogo) return;
    if (!f.type.startsWith("image/")) {
      toast.error("That file is not a picture", { description: "Pick a PNG, JPG or WebP logo." });
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      toast.error("That picture is too big", { description: "Pick one under 5 MB." });
      return;
    }
    setUploadingLogo(true);
    try {
      const url = await uploadResizedImage(f, { maxLongSide: 256, quality: 0.9 });
      set("logo", url);
      toast.success("Logo uploaded", { description: "Press Save to apply it across tills." });
    } catch (err) {
      toast.error("Could not upload logo", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  return (
    <section className={cn(CARD, "mt-5 px-5")}>
      <div className="flex items-center gap-4 py-4">
        <button
          type="button"
          disabled={uploadingLogo}
          onClick={() => file.current?.click()}
          aria-label={s.logo ? "Change the restaurant logo" : "Add a restaurant logo"}
          title={s.logo ? "Change logo" : "Add logo"}
          className="group relative size-14 shrink-0 rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-[#ea580c]/45 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60"
        >
          {s.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={s.logo} alt="" className="size-full rounded-full object-cover ring-1 ring-black/5" />
          ) : (
            <span className="grid size-full place-items-center rounded-full bg-gradient-to-br from-[#f7a067] to-[#e2541b] text-[21px] font-bold text-white">{name[0].toUpperCase()}</span>
          )}
          <span className="absolute -right-0.5 -bottom-0.5 grid size-5 place-items-center rounded-full bg-[#ea580c] text-white ring-2 ring-white transition-transform group-hover:scale-110 dark:ring-card">
            <Camera className="size-[11px]" strokeWidth={2.2} />
          </span>
        </button>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (pickLogo(e.target.files?.[0]), (e.target.value = ""))} />

        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-semibold tracking-[-0.01em]">{name}</p>
          <p className={cn("mt-0.5 text-[12.5px]", MUTED)}>
            Restaurant · {state}
            {s.logo && (
              <>
                {" · "}
                <button type="button" onClick={() => set("logo", "")} className="font-medium text-[#c2410c] hover:underline dark:text-[#fdba74]">
                  Remove logo
                </button>
              </>
            )}
          </p>
        </div>

        <Ring pct={pct} />
      </div>

      <div className={cn("border-t py-3.5", LINE)}>
        {next ? (
          <button type="button" onClick={() => onOpen(next.id)} className="group inline-flex items-center gap-2 text-[12.5px] font-medium text-[#c2410c] dark:text-[#fdba74]" title={`Next: ${next.tab}`}>
            <CircleAlert className="size-3.5" strokeWidth={2.2} />
            {done} of {total} sections complete.
            <span className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Finish {next.tab} →</span>
          </button>
        ) : (
          <p className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[#15803d] dark:text-[#4ade80]">
            <CircleCheck className="size-3.5" strokeWidth={2.2} /> All {total} sections complete.
          </p>
        )}
      </div>
    </section>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <div role="img" aria-label={`Settings ${pct}% complete`} className="relative size-12 shrink-0">
      <svg viewBox="0 0 48 48" className="size-full -rotate-90">
        <circle cx="24" cy="24" r={r} fill="none" strokeWidth="3.5" className="stroke-[#f3ebe4] dark:stroke-white/10" />
        <circle cx="24" cy="24" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} className="stroke-[#ea580c] transition-[stroke-dashoffset] duration-500" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-[11px] font-bold tabular-nums">{pct}%</span>
    </div>
  );
}
