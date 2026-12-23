"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cleanMoneyInput, parseMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/*
 * Building blocks for the Settings screen. Each settings page sits in one white panel; inside it, groups open
 * with a small uppercase label and hold label-left / control-right rows split by hairlines.
 */

/** The white panel (and the restaurant card above it). */
export const CARD =
  "rounded-[18px] bg-white ring-1 ring-[#efe9e4] shadow-[0_12px_32px_-26px_rgba(60,35,20,0.35)] dark:bg-card dark:ring-white/[0.07] dark:shadow-none";
export const MUTED = "text-[#78716c] dark:text-white/50";
/** Hairline between rows and groups. */
export const LINE = "border-[#f1ece8] dark:border-white/[0.06]";
const DIVIDE = "divide-y divide-[#f1ece8] dark:divide-white/[0.06]";
const FIELD =
  "rounded-full bg-white ring-1 ring-[#e7e1dc] transition-shadow focus-within:ring-2 focus-within:ring-[#ea580c]/45 dark:bg-white/[0.04] dark:ring-white/10";
/** Outline pill button. */
export const PILL =
  "inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[12px] font-semibold whitespace-nowrap ring-1 ring-[#e7e1dc] transition-colors hover:bg-[#fffaf6] hover:ring-[#f2c3a5] disabled:pointer-events-none disabled:opacity-45 dark:bg-transparent dark:ring-white/10 dark:hover:bg-white/[0.05]";
/** Orange text link used as a group action ("Add printer", "Open Staff"). */
export const LINK_ACTION = "inline-flex items-center gap-1 text-[12px] font-semibold text-[#c2410c] hover:underline dark:text-[#fdba74]";

export function Group({ title, children, action }: { title: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className={cn("border-t", LINE)}>
      <div className="flex items-center gap-3 px-5 pt-5 pb-1">
        <h3 className="flex-1 text-[11px] font-semibold tracking-[0.08em] text-[#78716c] uppercase dark:text-white/50">{title}</h3>
        {action}
      </div>
      <div className={DIVIDE}>{children}</div>
    </section>
  );
}

export function Row({ label, help, children, htmlFor }: { label: ReactNode; help?: ReactNode; children?: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex min-h-[62px] flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0 flex-1">
        <label htmlFor={htmlFor} className="block text-[13.5px] font-semibold text-[#1c1917] dark:text-white">
          {label}
        </label>
        {typeof help === "string" ? <p className={cn("mt-0.5 text-[12px] leading-[1.45]", MUTED)}>{help}</p> : help}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 sm:justify-end">{children}</div>}
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-5 w-[34px] shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[#ea580c]/45 focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40",
        on ? "bg-[#ea580c]" : "bg-[#e4ddd7] dark:bg-white/15",
      )}
    >
      <span className={cn("absolute top-[3px] left-[3px] size-[14px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-transform", on && "translate-x-[14px]")} />
    </button>
  );
}

/** Pick one of a few values: an outlined pill with the chosen one filled orange. */
export function Segmented<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn("inline-flex h-[34px] max-w-full overflow-x-auto rounded-full bg-white p-[3px] ring-1 ring-[#e7e1dc] [scrollbar-width:none] dark:bg-white/[0.04] dark:ring-white/10", disabled && "opacity-45")}>
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          disabled={disabled}
          onClick={() => !disabled && onChange(o.v)}
          className={cn(
            "rounded-full px-3 text-[12px] font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed",
            value === o.v ? "bg-[#ea580c] text-white" : "text-[#78716c] hover:text-[#1c1917] disabled:hover:text-[#78716c] dark:text-white/50 dark:hover:text-white dark:disabled:hover:text-white/50",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A whole-number field with a unit before ("Rs") or after ("min"). */
export function NumField({ value, onChange, unit, before, w = "w-[92px]", max, label, id, disabled }: { value: number; onChange: (n: number) => void; unit?: string; before?: string; w?: string; max?: number; label: string; id?: string; disabled?: boolean }) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  const clamp = (n: number) => (max !== undefined ? Math.min(max, n) : n);
  return (
    <span className={cn("flex h-[38px] items-center gap-1.5 px-3.5", FIELD, w, disabled && "opacity-45")}>
      {before && <span className="text-[12px] font-medium text-[#a8a29e]">{before}</span>}
      <input
        id={id}
        aria-label={label}
        inputMode="decimal"
        disabled={disabled}
        value={focused ? draft : value.toLocaleString("en-PK")}
        onFocus={() => {
          if (disabled) return;
          setFocused(true);
          setDraft(String(value));
        }}
        onChange={(e) => {
          if (disabled) return;
          const cleaned = cleanMoneyInput(e.target.value, 9);
          setDraft(cleaned);
          onChange(clamp(parseMoney(cleaned)));
        }}
        onBlur={() => {
          if (disabled) return;
          onChange(clamp(parseMoney(draft)));
          setFocused(false);
        }}
        className="w-full min-w-0 bg-transparent text-right text-[13.5px] font-semibold tabular-nums outline-none disabled:cursor-not-allowed"
      />
      {unit && <span className="text-[12px] font-medium text-[#a8a29e]">{unit}</span>}
    </span>
  );
}

export function TextField({ value, onChange, w = "w-full sm:w-[252px]", label, id, type = "text", placeholder }: { value: string; onChange: (v: string) => void; w?: string; label: string; id?: string; type?: string; placeholder?: string }) {
  return (
    <span className={cn("flex h-[38px] items-center px-3.5", FIELD, w)}>
      <input
        id={id}
        type={type}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 bg-transparent text-[13.5px] font-medium outline-none placeholder:text-[#b5ada6] [&::-webkit-calendar-picker-indicator]:opacity-50"
      />
    </span>
  );
}

export function SelectField({ value, onChange, options, label, id }: { value: string; onChange: (v: string) => void; options: { id: string; name: string }[]; label: string; id?: string }) {
  return (
    <span className={cn("relative flex h-[38px] w-full items-center sm:w-auto", FIELD)}>
      <select
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full w-full min-w-0 appearance-none truncate rounded-full bg-transparent pr-9 pl-3.5 text-[13px] font-semibold outline-none dark:[&>option]:bg-[#1f1b19]"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 size-4 text-[#a8a29e]" />
    </span>
  );
}

/** Pick any of a few options, shown as pills; the chosen ones are tinted orange with a tick. */
export function Chips<T extends string>({ value, options, onChange }: { value: T[]; options: { v: T; label: string }[]; onChange: (v: T[]) => void }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.v);
        return (
          <button
            key={o.v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.v) : [...value, o.v])}
            className={cn(
              "inline-flex h-[26px] items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold ring-1 transition-colors",
              on
                ? "bg-[#fff4ec] text-[#c2410c] ring-[#f5c9ab] dark:bg-[#f26b2a]/15 dark:text-[#fdba74] dark:ring-[#f26b2a]/30"
                : "bg-white text-[#57534e] ring-[#e7e1dc] hover:text-[#1c1917] dark:bg-transparent dark:text-white/55 dark:ring-white/10 dark:hover:text-white",
            )}
          >
            {on && <Check className="size-3" strokeWidth={3} />}
            {o.label}
          </button>
        );
      })}
    </span>
  );
}

export function StatusBadge({ on, onText = "Connected", offText = "Not connected" }: { on: boolean; onText?: string; offText?: string }) {
  return on ? (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[#ecfdf3] px-2.5 text-[11.5px] font-semibold text-[#067647] dark:bg-[#22c55e]/15 dark:text-[#4ade80]">
      <span className="size-1.5 rounded-full bg-[#16a34a]" /> {onText}
    </span>
  ) : (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[#f3f0ec] px-2.5 text-[11.5px] font-semibold text-[#78716c] dark:bg-white/[0.06] dark:text-white/50">
      <span className="size-1.5 rounded-full bg-[#a8a29e]" /> {offText}
    </span>
  );
}
