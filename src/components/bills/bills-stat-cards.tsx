"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_TONE, STAT_VALUE } from "@/components/stat-card-style";
import { paidAmount, refundedAmount, type BillMethod } from "@/lib/bills-data";
import { compact, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BillView } from "./bills-store";

/** How the day's takings split across the ways people pay; shown when hovering "Taken Today". */
const MIX: { label: string; methods: BillMethod[] }[] = [
  { label: "Cash", methods: ["Cash"] },
  { label: "Card", methods: ["Card"] },
  { label: "Wallets", methods: ["JazzCash", "Easypaisa"] },
  { label: "Foodpanda", methods: ["Foodpanda", "Coupon"] },
  { label: "Bank & on account", methods: ["Bank", "Account"] },
];

/**
 * Photos fade into the card on their left edge, as on the dashboard. Free Unsplash photos, cropped to 360×280:
 * taken 1772734645633-5bfbbb87da88, open 1780744929328-e4c3f152821d (wall and table widened),
 * refunded 1744957280072-40a0ce0a8402, voided 1545941962-1b6654eb8072 (background widened).
 */
const PHOTO = {
  taken: "/images/bills/taken.webp",
  open: "/images/bills/open.webp",
  refunded: "/images/bills/refunded.webp",
  voided: "/images/bills/voided.webp",
};

const MUTED = "font-medium text-[#71717a] dark:text-white/55";
const WARN = "text-[#b45309] dark:text-[#fcd34d]";

/** Rupees in the 38px figure: up to 9,999 in full, then 68.3k. */
const amount = (n: number) => (n >= 10_000 ? compact(n) : Math.round(n).toLocaleString("en-US"));

function Card({ label, figure, rupees, foot, photo, hint, delay }: { label: string; figure: string; rupees?: boolean; foot: ReactNode; photo: string; hint?: string; delay: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.35 }} title={hint} className={STAT_CARD}>
      <div className={STAT_BODY}>
        <span className={cn(STAT_VALUE, "flex items-end gap-1.5")}>
          {rupees && <span className="pb-[5px] text-[17px] leading-none font-semibold tracking-[-0.01em] text-[#71717a] dark:text-white/55">Rs</span>}
          {figure}
        </span>
        <span className={STAT_LABEL}>{label}</span>
        <span className={cn(STAT_FOOT, "gap-1 whitespace-nowrap")}>{foot}</span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
      <img
        src={photo}
        alt=""
        aria-hidden
        draggable={false}
        className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[58%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_38%)]"
      />
    </motion.div>
  );
}

/** Taken today, open now, refunded and voided, on the dashboard card frame. */
export function BillStatCards({ bills }: { bills: BillView[] }) {
  const closed = bills.filter((b) => b.state !== "open" && b.state !== "voided");
  const open = bills.filter((b) => b.state === "open");
  const refunded = closed.filter((b) => b.refunds.length);
  const voided = bills.filter((b) => b.state === "voided");
  const taken = closed.reduce((a, b) => a + paidAmount(b), 0);
  const back = refunded.reduce((a, b) => a + refundedAmount(b), 0);
  const openTotal = open.reduce((a, b) => a + b.totals.total, 0);
  const asked = open.filter((b) => b.billRequested).length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const mix = MIX.map((m) => ({ label: m.label, value: closed.reduce((a, b) => a + b.payments.filter((p) => m.methods.includes(p.method)).reduce((s, p) => s + p.amount, 0), 0) })).filter((m) => m.value > 0);

  return (
    <div className={STAT_GRID}>
      <Card
        label="Taken Today"
        figure={amount(taken - back)}
        rupees
        photo={PHOTO.taken}
        hint={[`${rs(taken - back)} taken today${back ? ` after ${rs(back)} refunded` : ""}`, ...mix.map((m) => `${m.label} ${rs(m.value)}`)].join("\n")}
        delay={0}
        foot={
          <>
            <span className={STAT_TONE.good}>{plural(closed.length, "bill")}</span>
            <span className={MUTED}>· avg {rs(closed.length ? taken / closed.length : 0)}</span>
          </>
        }
      />
      <Card
        label="Open Now"
        figure={amount(openTotal)}
        rupees
        photo={PHOTO.open}
        hint={`${plural(open.length, "bill")} still open, worth ${rs(openTotal)}${asked ? `; ${asked} asked for the bill` : ""}`}
        delay={0.05}
        foot={
          asked ? (
            <>
              <span className={WARN}>{asked} asked to pay</span>
              <span className={MUTED}>· {plural(open.length, "bill")}</span>
            </>
          ) : (
            <span className={MUTED}>{open.length ? `${plural(open.length, "bill")} open` : "No bills open"}</span>
          )
        }
      />
      <Card
        label="Refunded"
        figure={amount(back)}
        rupees
        photo={PHOTO.refunded}
        hint={refunded.length ? `${rs(back)} given back on ${plural(refunded.length, "bill")}` : "Nothing refunded today"}
        delay={0.1}
        foot={refunded.length ? <span className={STAT_TONE.bad}>{plural(refunded.length, "bill")}</span> : <span className={MUTED}>None today</span>}
      />
      <Card
        label="Voided"
        figure={String(voided.length).padStart(2, "0")}
        photo={PHOTO.voided}
        hint={voided.length ? `${plural(voided.length, "bill")} voided; no money was taken on them` : "No bills voided today"}
        delay={0.15}
        foot={<span className={MUTED}>No money taken</span>}
      />
    </div>
  );
}
