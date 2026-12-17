"use client";

import Link from "next/link";
import { useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";

/** Brand lockup: the orange bird mark, the wordmark and a small tagline. */
export function Logo({ showName = false }: { showName?: boolean }) {
  // the name from Settings › Restaurant profile; a second word is set in orange, as in "Spice Route"
  const { name } = useSettings();
  const [first, ...rest] = (name.trim() || "Spice Route").split(/\s+/);
  return (
    <Link href="/" aria-label={`${name} home`} className="flex shrink-0 items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-9" aria-hidden>
        <defs>
          <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffa06a" />
            <stop offset="1" stopColor="#d9480f" />
          </linearGradient>
        </defs>
        <path d="M3 9c5.5 0 9.4 2.3 12.2 7.2L19 6.5c.4-1 1.8-1.1 2.3-.2l1.2 2.1L29 7.6l-4.8 4.6-3.8 13.3c-.3 1-1.6 1.2-2.2.4l-3.6-4.6C9.3 20 5.2 15.6 3 9Z" fill="url(#logo-g)" />
      </svg>
      {(
        <span className={cn("leading-none", showName ? "block" : "hidden sm:block")}>
          <span className="block text-[19px] font-extrabold tracking-[-0.03em] text-[#2b1d16] dark:text-white">
            {first}
            {rest.length > 0 && <span className="text-[#e8571c]">{rest.join(" ")}</span>}
          </span>
          <span className="mt-1 block text-[7.5px] font-semibold tracking-[0.28em] text-[#a8907f] uppercase">Restaurant · POS</span>
        </span>
      )}
    </Link>
  );
}
