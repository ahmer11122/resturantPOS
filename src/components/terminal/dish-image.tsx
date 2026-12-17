"use client";

import { useState } from "react";
import { DISH_PHOTO } from "@/lib/dish-media";
import { useCustomPhoto } from "@/lib/custom-photos";
import { cn } from "@/lib/utils";

/** Dish photo (an uploaded one first, then the stock photo), or the emoji on a warm tile when there is none. */
export function DishImage({ id, emoji, alt, className, emojiClass }: { id: string; emoji: string; alt: string; className?: string; emojiClass?: string }) {
  const custom = useCustomPhoto(id);
  const src = custom ?? DISH_PHOTO[id];
  // remember which source failed, so a newly uploaded photo gets its own try
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <span
        role="img"
        aria-label={alt}
        className={cn("grid place-items-center bg-[radial-gradient(circle_at_30%_20%,#fff3ea,#fde0cc)] dark:bg-[radial-gradient(circle_at_30%_20%,#3a2a20,#2a1d16)]", className)}
      >
        <span className={cn("text-4xl drop-shadow-sm", emojiClass)}>{emoji}</span>
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- remote demo photos and uploads; swap for next/image once a CDN is set up
    <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(src)} className={cn("object-cover", className)} />
  );
}
