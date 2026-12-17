"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const PAGE_SIZES = [10, 25, 50, 100];
const PAGER_BTN =
  "inline-flex h-10 items-center gap-1.5 rounded-full border border-[#ece7e1] bg-white text-[13.5px] font-semibold text-foreground transition-colors hover:bg-[#faf8f6] disabled:text-[#a8a29e] disabled:hover:bg-white dark:border-white/10 dark:bg-transparent";

interface PagerProps {
  noun?: string;
  from: number;
  to: number;
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  onPage: (n: number) => void;
  onPageSize: (n: number) => void;
  className?: string;
}

/** The footer under a long list: where you are in it, rows per page and Prev / Next (same look as the Stock table). */
export function Pager({ noun = "row", from, to, total, page, pages, pageSize, onPage, onPageSize, className }: PagerProps) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-x-5 gap-y-3 text-[13px] text-muted-foreground", className)}>
      <span className="tabular-nums">
        Showing <b className="font-semibold text-foreground">{from}–{to}</b> of {total} {noun}{total === 1 ? "" : "s"}
      </span>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-2.5">
          <span>Show per page</span>
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`${noun}s per page`} className="inline-flex h-10 min-w-[84px] items-center justify-between gap-3 rounded-full border border-[#ece7e1] bg-white px-4 text-[13.5px] font-semibold text-foreground outline-none transition-colors hover:bg-[#faf8f6] focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40 dark:border-white/10 dark:bg-transparent">
              {pageSize} <ChevronDown className="size-4 text-[#c2410c] dark:text-[#ff8a4c]" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[96px] rounded-2xl p-1.5">
              {PAGE_SIZES.map((n) => (
                <DropdownMenuItem key={n} onSelect={() => onPageSize(n)} className="rounded-xl px-2.5 py-2 text-[13.5px]">
                  <span className="flex-1">{n}</span>
                  {pageSize === n && <Check className="size-4 text-[#ea580c]" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <span className="tabular-nums">
          Page <b className="font-semibold text-foreground">{page}</b> of {pages}
        </span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} className={cn(PAGER_BTN, "pr-4 pl-3")}>
            <ChevronLeft className="size-4" /> Prev
          </button>
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} className={cn(PAGER_BTN, "pr-3 pl-4")}>
            Next <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
