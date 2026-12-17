"use client";

import { useEffect, useRef } from "react";
import { Delete } from "lucide-react";
import { cn } from "@/lib/utils";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "del"] as const;

export interface PinPadProps {
  value: string;
  length?: number;
  error?: string | null;
  hint?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
  onChange: (next: string) => void;
  onComplete?: (pin: string) => void;
}

/** Reusable touch-first + keyboard-friendly PIN entry pad with dot indicator. */
export function PinPad({
  value,
  length = 4,
  error,
  hint,
  disabled = false,
  autoFocus = true,
  label = "Enter PIN",
  onChange,
  onComplete,
}: PinPadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dotsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    if (!error) return;
    if (typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dotsRef.current?.animate(
        [
          { transform: "translateX(0)" },
          { transform: "translateX(-8px)" },
          { transform: "translateX(7px)" },
          { transform: "translateX(-4px)" },
          { transform: "translateX(2px)" },
          { transform: "translateX(0)" },
        ],
        { duration: 320, easing: "ease-out" },
      );
    }
  }, [error]);

  const update = (nextRaw: string) => {
    if (disabled) return;
    const next = nextRaw.replace(/\D/g, "").slice(0, length);
    onChange(next);
    if (next.length === length && onComplete) {
      onComplete(next);
    }
  };

  const press = (k: (typeof KEYS)[number]) => {
    if (disabled) return;
    if (k === "clear") return update("");
    if (k === "del") return update(value.slice(0, -1));
    update(value + k);
  };

  return (
    <div>
      <input
        ref={inputRef}
        value={value}
        disabled={disabled}
        onChange={(e) => update(e.target.value)}
        inputMode="numeric"
        type="password"
        autoComplete="off"
        aria-label={label}
        className="sr-only"
      />

      <div
        ref={dotsRef}
        onClick={() => inputRef.current?.focus()}
        aria-live="polite"
        aria-label={`${value.length} of ${length} digits entered`}
        className="flex justify-center gap-2.5"
      >
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            className={cn(
              "size-3.5 rounded-full border-2 transition-colors",
              i < value.length
                ? error
                  ? "border-red-500 bg-red-500"
                  : "border-[#f26b2a] bg-[#f26b2a]"
                : error
                  ? "border-red-400"
                  : "border-[#d6d3d1] dark:border-white/20",
            )}
          />
        ))}
      </div>

      <p
        role={error ? "alert" : undefined}
        className={cn(
          "mt-2 min-h-4 text-center text-[12px] leading-4",
          error ? "text-red-600 dark:text-red-400" : "text-muted-foreground",
        )}
      >
        {error ?? hint ?? ""}
      </p>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {KEYS.map((k) => {
          const isFn = k === "clear" || k === "del";
          return (
            <button
              key={k}
              type="button"
              disabled={disabled}
              onClick={() => press(k)}
              aria-label={k === "del" ? "Delete last digit" : k === "clear" ? "Clear PIN" : k}
              className={cn(
                "grid h-12 place-items-center rounded-2xl transition-colors active:scale-95 disabled:opacity-45",
                isFn
                  ? "text-[13.5px] font-medium text-muted-foreground hover:bg-[#f6f6f7] hover:text-foreground dark:hover:bg-white/[0.06]"
                  : "bg-[#f6f6f7] text-[18px] font-semibold tabular-nums hover:bg-[#ededf0] dark:bg-white/[0.06] dark:hover:bg-white/10",
              )}
            >
              {k === "del" ? <Delete className="size-4.5 stroke-[1.8]" /> : k === "clear" ? "Clear" : k}
            </button>
          );
        })}
      </div>
    </div>
  );
}
