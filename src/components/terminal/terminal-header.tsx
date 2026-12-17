"use client";

import { Check, SlidersHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type SortId = "menu" | "popular" | "price-asc" | "price-desc" | "name";
const SORTS: { id: SortId; label: string }[] = [
  { id: "menu", label: "Menu order" },
  { id: "popular", label: "Popular first" },
  { id: "price-asc", label: "Price: low to high" },
  { id: "price-desc", label: "Price: high to low" },
  { id: "name", label: "Name A–Z" },
];

/** How the product grid is ordered. The terminal's search lives in the shared top bar. */
export function SortMenu({ sort, onSort }: { sort: SortId; onSort: (s: SortId) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Sort products"
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-full border transition-colors hover:bg-muted",
            sort !== "popular" && "border-[#f26b2a]/40 bg-[#f26b2a]/10 text-[#e2541b]",
          )}
        >
          <SlidersHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 rounded-2xl p-1.5">
        <DropdownMenuLabel className="text-[11px] tracking-wide text-muted-foreground uppercase">Sort products</DropdownMenuLabel>
        {SORTS.map((s) => (
          <DropdownMenuItem key={s.id} onSelect={() => onSort(s.id)} className="rounded-xl">
            {s.label}
            {sort === s.id && <Check className="ml-auto text-[#f26b2a]" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
