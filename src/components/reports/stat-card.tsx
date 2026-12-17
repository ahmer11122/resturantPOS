"use client";

import { ArrowDown, ArrowUp, ArrowUpRight } from "lucide-react";
import type { Kpi } from "@/lib/report-defs";
import { STAT_BODY, STAT_CARD, STAT_CARD_BUTTON, STAT_CARD_ON, STAT_FOOT, STAT_LABEL, STAT_TONE, STAT_VALUE } from "@/components/stat-card-style";
import { cn } from "@/lib/utils";
import { change, fmtBig, fmtValue } from "./report-format";

/*
 * Photos, all 360×280 and faded into the card on their left, as on the dashboard. The ones made for Reports are free
 * Unsplash photos: sales 1534951009808-766178b47a4f, orders 1777679715668-8d20edec5446, avg-bill
 * 1777679808327-e233cb1f3b81, guests 1773958731793-c4f80168e83c (mirrored), costs 1625225233840-695456021cde;
 * staff, duty, leave and time are landscape cuts of the Staff and Tables photos. The rest are shared with Bills, Stock
 * and the Dashboard.
 */
const PHOTO = {
  sales: "/images/reports/sales.webp",
  orders: "/images/reports/orders.webp",
  avgBill: "/images/reports/avg-bill.webp",
  guests: "/images/reports/guests.webp",
  costs: "/images/reports/costs.webp",
  staff: "/images/reports/staff.webp",
  duty: "/images/reports/duty.webp",
  leave: "/images/reports/leave.webp",
  time: "/images/reports/time.webp",
  paid: "/images/bills/taken.webp",
  owed: "/images/bills/open.webp",
  refunds: "/images/bills/refunded.webp",
  voids: "/images/bills/voided.webp",
  stock: "/images/stock/total.webp",
  low: "/images/stock/low.webp",
  out: "/images/stock/out.webp",
  expiry: "/images/stock/expiry.webp",
  dishes: "/images/overview/ready.webp",
  cooking: "/images/overview/preparing.webp",
  delivery: "/images/overview/delivery.webp",
  tickets: "/images/kitchen/new.webp",
} as const;
type Photo = keyof typeof PHOTO;

/**
 * What a figure is about, read from its name. Every rule that matches adds its photo, in this order, so a card whose
 * first choice is already taken in the row falls to its next one.
 */
const RULES: [RegExp, Photo][] = [
  [/refund|return/i, "refunds"],
  [/void|cancel|changed ticket/i, "voids"],
  [/expir/i, "expiry"],
  [/out of stock|items short|wast|missing/i, "out"],
  [/low stock|reorder|slow|days.*left|near or over/i, "low"],
  [/stock|ingredient|variance|on hand|purchas|physical|reorder/i, "stock"],
  [/wast/i, "dishes"],
  [/deliver|rider|\bkm\b/i, "delivery"],
  [/ticket|kitchen|prep/i, "tickets"],
  [/absen|leave/i, "leave"],
  [/late/i, "time"],
  [/staff|attend|present|waiter|cashier|user|earns|most tips|approved|manager|reprint|sensitive|action/i, "staff"],
  [/shift|hours|overtime|roster/i, "duty"],
  [/\btime\b|minute|hour|on time|lunch|dinner/i, "time"],
  [/guest|customer|cover|people|points|redeem/i, "guests"],
  [/unpaid|owed|partly|balance|credit|discount|comp|complimentary|given off|saved/i, "owed"],
  [/food cost|cost \/ plate/i, "cooking"],
  [/expense|cost|spen[dt]|tax|running|supplier|bills? paid|invoice|entries|log/i, "costs"],
  [/dish|plate|item|sold|seller|qty|deal|add-on|attach|menu|margin|price|top 5/i, "dishes"],
  [/avg|average|per (day|order|guest)|tip|service/i, "avgBill"],
  [/tip/i, "paid"],
  [/cash|card|wallet|collected|paid|payment|float|expected|counted|taking|till|short|excess/i, "paid"],
  [/\border|table/i, "orders"],
  [/sale|revenue|profit|total|gross|net|billed|branch|amount/i, "sales"],
  [/profit|margin/i, "paid"],
];
const SPARE: Photo[] = ["sales", "orders", "avgBill", "guests", "dishes", "costs", "paid", "time"];

/** One photo per card, and no two cards in a row with the same one. */
export function photosFor(kpis: Kpi[]): string[] {
  const used = new Set<Photo>();
  return kpis.map((k) => {
    const wanted = [...RULES.filter(([re]) => re.test(k.label)).map(([, p]) => p), ...(k.fmt === "mins" ? (["time"] as Photo[]) : []), ...SPARE];
    const pick = wanted.find((p) => !used.has(p)) ?? "sales";
    used.add(pick);
    return PHOTO[pick];
  });
}

/**
 * The headline figure split so its unit can sit small beside it: "Rs 18.72 lakh" → Rs · 18.72 · lakh. Rupees read in
 * lakh from one lakh up so the figure stays clear of the photo; the exact amount is in the card's hover text.
 */
function parts(k: Kpi): { pre?: string; num: string; post?: string } {
  if (k.fmt === "money") {
    const a = Math.abs(k.value), sign = k.value < 0 ? "−" : "";
    if (a >= 1e7) return { pre: "Rs", num: `${sign}${(a / 1e7).toFixed(2)}`, post: "crore" };
    if (a >= 1e5) return { pre: "Rs", num: `${sign}${(a / 1e5).toFixed(2)}`, post: "lakh" };
  }
  const text = fmtBig(k.value, k.fmt);
  const money = text.match(/^(−?)Rs (.+)$/);
  if (money) return { pre: "Rs", num: `${money[1]}${money[2]}` };
  const unit = text.match(/^(.+?)\s?(%|min)$/);
  if (unit) return { num: unit[1], post: unit[2] };
  return { num: text };
}

const UNIT = "pb-[5px] text-[17px] leading-none font-semibold tracking-[-0.01em] text-[#71717a] dark:text-white/55";
const MUTED = "font-medium text-[#71717a] dark:text-white/55";

/** A headline figure on a photo card: the value, its name, and the change since the period before. Clicking one puts it on the chart. */
export function StatCard({ kpi, photo, compareName, selected, onSelect, onDetails }: { kpi: Kpi; photo: string; compareName: string | null; selected: boolean; onSelect?: () => void; onDetails?: () => void }) {
  const d = compareName ? change(kpi.value, kpi.prev) : null;
  const up = (d ?? 0) >= 0;
  const flat = d !== null && Math.abs(d) < 0.05;
  const good = kpi.good ?? "up";
  const tone = flat || good === "none" ? MUTED : up === (good === "up") ? STAT_TONE.good : STAT_TONE.bad;
  const Arrow = up ? ArrowUp : ArrowDown;
  const { pre, num, post } = parts(kpi);
  const hint = [
    `${kpi.label}: ${fmtValue(kpi.value, kpi.fmt)}`,
    compareName && kpi.prev !== null && kpi.prev !== undefined ? `${compareName}: ${fmtValue(kpi.prev, kpi.fmt)}` : null,
    kpi.sub,
    onSelect ? "Click to show it on the chart" : null,
  ]
    .filter(Boolean)
    .join("\n");
  const Tag = onSelect ? "button" : "div";
  return (
    <div className="relative min-w-0">
      <Tag
        {...(onSelect ? { type: "button" as const, onClick: onSelect, "aria-pressed": selected } : {})}
        title={hint}
        className={cn(STAT_CARD, "block w-full", onSelect && cn(STAT_CARD_BUTTON, "cursor-pointer"), selected && STAT_CARD_ON)}
      >
        <span className={STAT_BODY}>
          <span className={cn(STAT_VALUE, "flex items-end gap-1.5")}>
            {pre && <span className={UNIT}>{pre}</span>}
            {num}
            {post && <span className={UNIT}>{post}</span>}
          </span>
          <span className={cn(STAT_LABEL, "max-w-[64%] truncate")}>{kpi.label}</span>
          <span className={cn(STAT_FOOT, "max-w-[66%] gap-1 whitespace-nowrap")}>
            {d !== null ? (
              <>
                <span className={cn("flex items-center gap-0.5", tone)}>
                  {!flat && <Arrow className="size-3.5" strokeWidth={2.6} />}
                  {Math.abs(d).toFixed(1)}%
                </span>
                <span className={cn(MUTED, "truncate")}>vs {compareName?.toLowerCase()}</span>
              </>
            ) : (
              <span className={cn(MUTED, "truncate")}>{kpi.sub ?? (compareName && kpi.prev !== undefined ? "New this period" : "")}</span>
            )}
          </span>
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
        <img
          src={photo}
          alt=""
          aria-hidden
          draggable={false}
          className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[50%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_50%)] print:hidden"
        />
      </Tag>
      {onDetails && (
        <button
          type="button"
          onClick={onDetails}
          aria-label={`View details: ${kpi.label}`}
          title={`View details: ${kpi.label}`}
          className="absolute top-2.5 right-2.5 z-20 grid size-8 place-items-center rounded-full bg-white/90 text-[#c2410c] shadow-[0_4px_12px_-4px_rgba(24,24,27,0.35)] backdrop-blur-sm transition-colors outline-none hover:bg-white focus-visible:ring-2 focus-visible:ring-[#f26b2a]/50 dark:bg-[#1c1917]/85 dark:text-[#fdba74] dark:hover:bg-[#1c1917] print:hidden"
        >
          <ArrowUpRight className="size-4" strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}
