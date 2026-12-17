"use client";

import { useState } from "react";
import { CATEGORY_PHOTO } from "@/lib/dish-media";
import { monogram } from "@/lib/menu-sections";
import { cn } from "@/lib/utils";

export interface CoverSource {
  id?: string;
  label: string;
  emoji: string;
  photo?: string;
  tint?: string;
}

/**
 * Round cover for a menu category, used by the POS slider, the category picker and previews:
 * the built-in photo or an uploaded one, else a coloured monogram (custom categories), else the emoji.
 * Size the text with the className (e.g. text-[22px]); the monogram scales with it.
 */
export function SectionCover({ section, className }: { section: CoverSource; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = (section.id && CATEGORY_PHOTO[section.id]) || section.photo;

  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- local or uploaded category photo
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className={cn("rounded-full object-cover", className)} />
    );
  }
  if (section.tint) {
    return (
      <span
        aria-hidden
        className={cn("grid place-items-center rounded-full font-semibold tracking-[-0.02em] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),inset_0_-8px_16px_rgba(0,0,0,0.12)] select-none", className)}
        style={{ backgroundColor: section.tint }}
      >
        <span className="text-[0.85em] leading-none">{monogram(section.label)}</span>
      </span>
    );
  }
  return (
    <span aria-hidden className={cn("grid place-items-center rounded-full bg-[#f2f2f4] dark:bg-white/[0.06]", className)}>
      <span className="leading-none">{section.emoji}</span>
    </span>
  );
}
