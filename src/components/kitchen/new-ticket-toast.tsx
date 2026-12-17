import { Bike, ShoppingBag, UtensilsCrossed } from "lucide-react";
import type { ServiceType } from "@/lib/pos-data";

const TYPE: Record<ServiceType, { label: string; icon: typeof Bike }> = {
  "dine-in": { label: "Dine-in", icon: UtensilsCrossed },
  takeaway: { label: "Takeaway", icon: ShoppingBag },
  delivery: { label: "Delivery", icon: Bike },
};

const Dot = () => <span className="size-[3px] shrink-0 rounded-full bg-muted-foreground/50" />;

/** The line under a new ticket's toast: how it came in, who or which table, how many items. */
export function TicketMeta({ type, source, items }: { type: ServiceType; source: string; items: number }) {
  const T = TYPE[type];
  // "Dine-in · T4" → "Table T4"; "Takeaway · Sana" → "Sana"
  const detail = source.split("·").slice(1).join("·").trim();
  const where = type === "dine-in" && detail ? `Table ${detail}` : detail;
  return (
    <span className="flex items-center gap-1.5 truncate">
      <T.icon className="size-3.5 shrink-0" />
      {T.label}
      {where && (
        <>
          <Dot />
          {where}
        </>
      )}
      <Dot />
      {items} items
    </span>
  );
}
