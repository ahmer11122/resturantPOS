"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { fmt } from "@/lib/format";

gsap.registerPlugin(useGSAP);

interface AnimatedNumberProps {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  className?: string;
}

/** Counts smoothly from the previous value to the new one (GSAP tween on a proxy object). */
export function AnimatedNumber({ value, format = fmt, duration = 1.1, className }: AnimatedNumberProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const current = useRef({ v: 0 });

  useGSAP(
    () => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        current.current.v = value;
        if (ref.current) ref.current.textContent = format(value);
        return;
      }
      gsap.to(current.current, {
        v: value,
        duration,
        ease: "power3.out",
        onUpdate: () => {
          if (ref.current) ref.current.textContent = format(current.current.v);
        },
      });
    },
    { dependencies: [value], scope: ref },
  );

  return (
    <span ref={ref} className={className} style={{ fontVariantNumeric: "tabular-nums" }}>
      {format(0)}
    </span>
  );
}
