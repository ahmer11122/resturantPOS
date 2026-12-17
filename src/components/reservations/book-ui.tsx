import type { CSSProperties } from "react";
import { Armchair, Ban, Briefcase, Cake, CheckCheck, CircleCheck, Clock3, Heart, Sparkles, UserX, Users, Wine, type LucideIcon } from "lucide-react";
import type { Booking, BookingStatus, Occasion } from "@/lib/reservations-data";
import { cn } from "@/lib/utils";

/** How each status reads across the book: timeline block, chip and legend dot. */
export const BOOKING_STATUS: Record<BookingStatus, { label: string; block: string; chip: string; dot: string }> = {
  booked: { label: "Pending", block: "bg-info/10 ring-info/25 [--bar:var(--color-info)]", chip: "bg-info/10 text-info", dot: "bg-info" },
  confirmed: { label: "Confirmed", block: "bg-brand-soft ring-brand/30 [--bar:var(--color-brand)]", chip: "bg-brand-soft text-brand", dot: "bg-brand" },
  arrived: { label: "Seated", block: "bg-success/10 ring-success/30 [--bar:var(--color-success)]", chip: "bg-success/10 text-success", dot: "bg-success" },
  completed: { label: "Done", block: "bg-muted text-muted-foreground ring-border [--bar:var(--color-muted-foreground)]", chip: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/50" },
  "no-show": { label: "No-show", block: "bg-background text-destructive ring-destructive/40 [--bar:transparent]", chip: "bg-destructive/10 text-destructive", dot: "bg-destructive" },
  cancelled: { label: "Cancelled", block: "bg-transparent text-muted-foreground ring-border [--bar:transparent]", chip: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/40" },
};

/** One icon per status, so a booking's state reads before its words do. */
export const STATUS_ICON: Record<BookingStatus, LucideIcon> = {
  booked: Clock3,
  confirmed: CircleCheck,
  arrived: Armchair,
  completed: CheckCheck,
  "no-show": UserX,
  cancelled: Ban,
};

export const OCCASION_ICON: Partial<Record<Occasion, LucideIcon>> = { Birthday: Cake, Anniversary: Heart, Business: Briefcase, "Date night": Wine, Family: Users, Other: Sparkles };

/** Occasion tags get their own colour, so a birthday stands out from a business dinner at a glance. */
export const OCCASION_TAG: Record<Occasion, string> = {
  Birthday: "bg-pink-50 text-pink-700 dark:bg-pink-500/10 dark:text-pink-300",
  Anniversary: "bg-pink-50 text-pink-700 dark:bg-pink-500/10 dark:text-pink-300",
  "Date night": "bg-pink-50 text-pink-700 dark:bg-pink-500/10 dark:text-pink-300",
  Business: "bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300",
  Family: "bg-cyan-50 text-cyan-700 dark:bg-cyan-500/10 dark:text-cyan-300",
  Other: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
};

const AVATAR = [
  ["#fde68a", "#92400e"],
  ["#bfdbfe", "#1e40af"],
  ["#bbf7d0", "#166534"],
  ["#fbcfe8", "#9d174d"],
  ["#ddd6fe", "#5b21b6"],
  ["#fed7aa", "#9a3412"],
  ["#a5f3fc", "#155e75"],
];

export const initials = (name: string) =>
  name
    .replace(/&.*/, "")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** Same guest, same colour, every time. */
export function GuestAvatar({ booking: b, className }: { booking: Pick<Booking, "name" | "status">; className?: string }) {
  const [bg, fg] = AVATAR[[...b.name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length];
  const muted = b.status === "completed" || b.status === "cancelled";
  const missed = b.status === "no-show";
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-semibold",
        muted && "bg-muted text-muted-foreground",
        missed && "bg-destructive/10 text-destructive",
        // dark mode: the pastel becomes the ink on a faint tint of itself
        !muted && !missed && "bg-(--av) text-(--av-fg) dark:bg-[color-mix(in_oklab,var(--av)_16%,transparent)] dark:text-(--av)",
        className,
      )}
      style={muted || missed ? undefined : ({ "--av": bg, "--av-fg": fg } as CSSProperties)}
    >
      {initials(b.name)}
    </span>
  );
}

/** "0300 5566778" → a wa.me link for Pakistani mobiles. */
export const whatsappLink = (phone: string) => `https://wa.me/92${phone.replace(/\D/g, "").replace(/^0/, "")}`;
