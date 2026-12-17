"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_TONE, STAT_VALUE } from "@/components/stat-card-style";
import { CLOSE_MIN, OPEN_MIN, SLOT_MIN, fmtMin, overlaps, type Booking } from "@/lib/reservations-data";
import { cn } from "@/lib/utils";

/**
 * Photos fade into the card on their left edge, as on the dashboard. Free Unsplash photos, cropped to 360×280:
 * bookings 1775204295894-e231d179388e, guests 1789758489753-ad8055d141d8,
 * confirmed 1498230870289-7561110a6e69, busiest 1485182708500-e8f1f318ba72.
 */
const PHOTO = {
  bookings: "/images/reservations/bookings.webp",
  guests: "/images/reservations/guests.webp",
  confirmed: "/images/reservations/confirmed.webp",
  busiest: "/images/reservations/busiest.webp",
};

const MUTED = "font-medium text-[#71717a] dark:text-white/55";
const INK = "text-[#18181b] dark:text-white";
const WARN = "text-[#b45309] dark:text-[#fcd34d]";
const SMALL = "pb-[5px] text-[17px] leading-none font-semibold tracking-[-0.01em] text-[#71717a] dark:text-white/55";

function Card({ label, figure, unit, foot, photo, hint, delay, narrow }: { label: string; figure: string; unit?: string; foot: ReactNode; photo: string; hint: string; delay: number; narrow?: boolean }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.35 }} title={hint} className={STAT_CARD}>
      <div className={STAT_BODY}>
        <span className={cn(STAT_VALUE, "flex items-end gap-1.5")}>
          {figure}
          {unit && <span className={SMALL}>{unit}</span>}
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
        className={cn("pointer-events-none absolute top-0 right-0 h-full w-auto object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_38%)]", narrow ? "max-w-[50%]" : "max-w-[58%]")}
      />
    </motion.div>
  );
}

/** The chosen day at a glance: bookings, guests, how many are confirmed, and when the house is fullest. */
export function ReservationStatCards({ bookings, today }: { bookings: Booking[]; today: boolean }) {
  const live = bookings.filter((b) => b.status !== "no-show" && b.status !== "cancelled");
  const noShows = bookings.filter((b) => b.status === "no-show").length;
  const toCome = live.filter((b) => b.status === "booked" || b.status === "confirmed");
  const covers = live.reduce((a, b) => a + b.guests, 0);
  const toArrive = toCome.reduce((a, b) => a + b.guests, 0);
  const toConfirm = live.filter((b) => b.status === "booked").length;
  const confirmed = live.length - toConfirm;
  const confirmedPct = live.length ? Math.round((confirmed / live.length) * 100) : 0;

  // guests in the house every half hour; the fullest slot is the busiest time
  const slots = Array.from({ length: (CLOSE_MIN - OPEN_MIN) / SLOT_MIN }, (_, i) => OPEN_MIN + i * SLOT_MIN);
  const load = slots.map((m) => live.filter((b) => overlaps(b, { start: m, duration: SLOT_MIN })).reduce((a, b) => a + b.guests, 0));
  const peakAt = load.indexOf(Math.max(...load));
  const peak = { start: slots[peakAt], covers: load[peakAt] ?? 0 };
  const [peakTime, peakAmPm] = fmtMin(peak.start).split(" ");
  const pad = (n: number) => String(n).padStart(2, "0");
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const when = today ? "today" : "on this day";

  return (
    <div className={STAT_GRID}>
      <Card
        label="Bookings"
        figure={pad(live.length)}
        photo={PHOTO.bookings}
        hint={`${plural(live.length, "booking")} ${when}: ${toCome.length} still to come${noShows ? `, ${noShows} no-show` : ""}`}
        delay={0}
        foot={
          live.length ? (
            <>
              <span className={STAT_TONE.good}>{toCome.length} still to come</span>
              {noShows > 0 && <span className={MUTED}>· {noShows} no-show</span>}
            </>
          ) : (
            <span className={MUTED}>No bookings yet</span>
          )
        }
      />
      <Card
        label="Guests"
        figure={pad(covers)}
        photo={PHOTO.guests}
        hint={`${plural(covers, "guest")} booked ${when}; ${toArrive} still to arrive`}
        delay={0.05}
        foot={
          covers ? (
            <span className={toArrive ? STAT_TONE.good : MUTED}>{toArrive ? `${toArrive} still to arrive` : "All arrived"}</span>
          ) : (
            <span className={MUTED}>No guests booked</span>
          )
        }
      />
      <Card
        label="Confirmed"
        figure={pad(confirmed)}
        photo={PHOTO.confirmed}
        hint={live.length ? `${confirmed} of ${plural(live.length, "booking")} confirmed (${confirmedPct}%); ${toConfirm} still to call` : "No bookings to confirm"}
        delay={0.1}
        foot={
          toConfirm ? (
            <span className={WARN}>{toConfirm} still to confirm</span>
          ) : live.length ? (
            <span className={STAT_TONE.good}>All confirmed</span>
          ) : (
            <span className={MUTED}>Nothing to confirm</span>
          )
        }
      />
      <Card
        label="Busiest Time"
        figure={peak.covers ? peakTime : "—"}
        unit={peak.covers ? peakAmPm : undefined}
        photo={PHOTO.busiest}
        narrow
        hint={peak.covers ? `Fullest at ${fmtMin(peak.start)}: ${plural(peak.covers, "guest")} in the house at once` : "No bookings"}
        delay={0.15}
        foot={
          peak.covers ? (
            <>
              <span className={INK}>{plural(peak.covers, "guest")}</span>
              <span className={MUTED}>at once</span>
            </>
          ) : (
            <span className={MUTED}>Quiet day</span>
          )
        }
      />
    </div>
  );
}
