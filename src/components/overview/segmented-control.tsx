"use client";

import { useId } from "react";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  count?: number;
}

/**
 * Shared segmented tab control with a critically damped sliding pill indicator.
 * Respects `prefers-reduced-motion` and keeps each instance isolated inside its own `LayoutGroup`.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const groupId = useId();
  const reduce = useReducedMotion();

  return (
    <LayoutGroup id={groupId}>
      <div
        role="tablist"
        aria-label={label}
        className={cn("flex rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06]", className)}
      >
        {options.map((opt) => {
          const active = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(opt.id)}
              className={cn(
                "relative flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap transition-[color,transform] duration-150 ease-[var(--ease-out)] outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/45 active:scale-[0.97]",
                active
                  ? "text-[#1c1917] dark:text-white"
                  : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white",
              )}
            >
              {active && (
                <motion.span
                  layoutId="segmented-pill"
                  transition={reduce ? { duration: 0 } : { type: "spring", duration: 0.24, bounce: 0 }}
                  className="absolute inset-0 rounded-full bg-white shadow-[0_1px_2px_rgba(28,25,23,0.08)] dark:bg-white/15 dark:shadow-none"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
              {opt.count !== undefined && (
                <span
                  className={cn(
                    "relative z-10 text-[10.5px] font-semibold tabular-nums transition-colors duration-150",
                    active ? "text-[#78716c] dark:text-white/70" : "text-[#a8a29e] dark:text-white/40",
                  )}
                >
                  {opt.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
