"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"
import { useIsDark } from "@/hooks/use-theme"
import { Check, Info, TriangleAlert, X, Loader2Icon } from "lucide-react"

/** Every toast in the POS stays this long unless a call asks otherwise. */
export const TOAST_DURATION_MS = 5_000

type Tone = "success" | "info" | "warning" | "error"

/** Solid circle for the icon, plus the soft glow it sits in. */
const TONES: Record<Tone, { dot: string; ring: string }> = {
  success: { dot: "bg-brand text-brand-foreground", ring: "ring-brand/15" },
  info: { dot: "bg-foreground text-background", ring: "ring-foreground/[0.07]" },
  warning: { dot: "bg-amber-500 text-white", ring: "ring-amber-500/15" },
  error: { dot: "bg-destructive text-white", ring: "ring-destructive/15" },
}

/** The big round icon on the left of every toast, lit from behind. */
export function ToastBadge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const t = TONES[tone]
  return (
    // one clean circle with a soft ring of its own colour: nothing spills past the toast's edge
    <span className={`relative grid size-12 shrink-0 place-items-center rounded-full ring-[5px] ${t.ring} ${t.dot} animate-in fade-in-0 zoom-in-95 duration-200 ease-[var(--ease-out)]`}>
      {children}
    </span>
  )
}

/** Small coloured line above the title, by toast type: "● Done", "● Couldn't finish" … */
const EYEBROW =
  "before:mb-0.5 before:block before:text-[12px] before:font-semibold before:leading-none " +
  "group-data-[type=success]/toast:before:text-brand group-data-[type=success]/toast:before:content-['●_Done'] " +
  "group-data-[type=info]/toast:before:text-muted-foreground group-data-[type=info]/toast:before:content-['●_Update'] " +
  "group-data-[type=warning]/toast:before:text-amber-600 group-data-[type=warning]/toast:before:content-['●_Heads_up'] " +
  "group-data-[type=error]/toast:before:text-destructive group-data-[type=error]/toast:before:content-['●_Couldn’t_do_that'] " +
  "group-data-[type=loading]/toast:before:text-muted-foreground group-data-[type=loading]/toast:before:content-['●_Working'] " +
  // a toast can name its own eyebrow by class, e.g. the kitchen's new tickets
  "group-[.eyebrow-new-order]/toast:before:!content-['●_New_order']"

const Toaster = ({ ...props }: ToasterProps) => {
  const dark = useIsDark()

  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      className="toaster group"
      // sit just under the floating top bar instead of on top of it
      offset={{ top: 88 }}
      mobileOffset={{ top: 76, left: 16, right: 16 }}
      gap={10}
      visibleToasts={3}
      duration={TOAST_DURATION_MS}
      closeButton
      icons={{
        success: <ToastBadge tone="success"><Check className="size-6" strokeWidth={3} /></ToastBadge>,
        info: <ToastBadge tone="info"><Info className="size-[22px]" strokeWidth={2.4} /></ToastBadge>,
        warning: <ToastBadge tone="warning"><TriangleAlert className="size-[22px]" strokeWidth={2.4} /></ToastBadge>,
        error: <ToastBadge tone="error"><X className="size-6" strokeWidth={3} /></ToastBadge>,
        loading: <ToastBadge tone="info"><Loader2Icon className="size-[22px] animate-spin" /></ToastBadge>,
        close: <X className="size-3.5" strokeWidth={2.5} />,
      }}
      style={
        {
          "--normal-bg": "var(--card)",
          "--normal-text": "var(--card-foreground)",
          "--normal-border": "transparent",
          "--border-radius": "22px",
          "--width": "min(400px, calc(100vw - 32px))",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          // one card for every toast: lit icon on the left, eyebrow + title + detail, a round close at the top right
          toast:
            "cn-toast group/toast " +
            // time bar: full width at the start, empties over the toast's life, holds still while the mouse is on it
            "after:!pointer-events-none after:!absolute after:!inset-x-0 after:!bottom-0 after:!top-auto after:!h-[3px] after:!origin-left after:!bg-foreground/25 after:!content-[''] after:![animation:toast-timer_5s_linear_forwards] hover:after:![animation-play-state:paused] motion-reduce:after:!animate-none " +
            "data-[type=success]:after:!bg-brand data-[type=error]:after:!bg-destructive data-[type=warning]:after:!bg-amber-500 " +
            "!items-center !gap-3.5 !overflow-hidden !rounded-[22px] !border-0 !bg-card !py-3.5 !pr-14 !pl-4 !shadow-[0_18px_40px_-16px_rgba(28,25,23,0.35),0_0_0_1px_rgba(28,25,23,0.06)] dark:!shadow-[0_18px_40px_-16px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.08)]",
          icon: "!m-0 !size-12 !shrink-0 !justify-center",
          content: "relative !gap-1 min-w-0",
          title: `!text-[16px] !leading-tight !font-semibold !tracking-[-0.02em] !text-foreground ${EYEBROW}`,
          description: "!text-[12.5px] !leading-snug !text-muted-foreground",
          closeButton:
            // sits on the toast's vertical centre line, level with the icon circle
            "!top-1/2 !right-3 !left-auto !size-7 ![transform:translateY(-50%)] !rounded-full !border-0 !bg-muted !text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:!bg-foreground hover:!text-background active:![transform:translateY(-50%)_scale(0.95)]",
          actionButton: "!ml-auto !h-8 !rounded-full !bg-foreground !px-3.5 !text-[12.5px] !font-semibold !text-background transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:!scale-[0.97]",
          cancelButton: "!ml-auto !h-8 !rounded-full !px-3 !text-[12.5px] !font-medium transition-[transform,background-color] duration-150 ease-[var(--ease-out)] active:!scale-[0.97]",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
