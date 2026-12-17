"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ShieldCheck, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useStaff } from "@/components/staff/staff-store";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/*
 * Manager approval: anything Settings › Staff & permissions says needs a manager (voids, refunds, big discounts,
 * opening the drawer, reprints) asks for a manager's PIN here first. Call askManager() from anywhere; it resolves
 * true once a manager has entered their PIN, false if it was cancelled.
 */

interface Request {
  title: string;
  detail?: string;
  resolve: (ok: boolean) => void;
}

let pending: Request | null = null;
const listeners = new Set<() => void>();
const set = (r: Request | null) => {
  pending = r;
  listeners.forEach((l) => l());
};

export function askManager(title: string, detail?: string): Promise<boolean> {
  // one request at a time: a second one cancels the first
  pending?.resolve(false);
  return new Promise((resolve) => set({ title, detail, resolve }));
}

/** Ask only when the rule is on; otherwise go straight ahead. */
export const approveIf = (needed: boolean, title: string, detail?: string) => (needed ? askManager(title, detail) : Promise.resolve(true));

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];

/** Mounted once in the app shell: the PIN pad that answers askManager(). */
export function ManagerApprovalHost() {
  const req = useSyncExternalStore(subscribe, () => pending, () => null);
  const { members } = useStaff();
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const managers = members.filter((m) => m.active && m.role === "manager" && m.pin);
  const length = Math.max(4, ...managers.map((m) => m.pin!.length));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPin("");
    setWrong(false);
  }, [req]);

  const close = (ok: boolean) => {
    req?.resolve(ok);
    set(null);
  };

  const check = (value: string) => {
    const who = managers.find((m) => m.pin === value);
    if (who) {
      toast.success(`Approved by ${who.name}`, { description: req?.title });
      close(true);
    } else if (value.length >= length) {
      setWrong(true);
      setPin("");
    }
  };

  const type = (k: string) => {
    if (!k) return;
    setWrong(false);
    const next = k === "⌫" ? pin.slice(0, -1) : (pin + k).slice(0, length);
    setPin(next);
    if (next.length === length) check(next);
  };

  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && close(false)}>
      <DialogContent showCloseButton={false} className="w-[min(92vw,360px)] gap-0 rounded-[24px] p-0" onOpenAutoFocus={(e) => (e.preventDefault(), input.current?.focus())}>
        <div className="flex items-start gap-3 px-5 pt-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#e2541b] dark:bg-[#f26b2a]/15">
            <ShieldCheck className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[16px] font-semibold">Manager approval</DialogTitle>
            <DialogDescription className="mt-0.5 text-[12.5px]">{req?.title}</DialogDescription>
          </div>
          <button type="button" onClick={() => close(false)} aria-label="Cancel" className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted">
            <X className="size-4" />
          </button>
        </div>
        {req?.detail && <p className="mx-5 mt-3 rounded-xl bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground">{req.detail}</p>}
        <div className="px-5 pt-4">
          <input
            ref={input}
            value={pin}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, length);
              setWrong(false);
              setPin(v);
              if (v.length === length) check(v);
            }}
            inputMode="numeric"
            autoComplete="off"
            aria-label="Manager PIN"
            className="sr-only"
          />
          <div className={cn("flex justify-center gap-2.5",)} onClick={() => input.current?.focus()}>
            {Array.from({ length }, (_, i) => (
              <span key={i} className={cn("size-3.5 rounded-full border-2 transition-colors", i < pin.length ? "border-[#f26b2a] bg-[#f26b2a]" : wrong ? "border-red-400" : "border-[#d6d3d1] dark:border-white/20")} />
            ))}
          </div>
          <p className={cn("mt-2 h-4 text-center text-[12px]", wrong ? "text-red-600" : "text-muted-foreground")}>
            {wrong ? "That PIN is not a manager's. Try again." : managers.length ? "A manager enters their PIN" : "No manager has a PIN yet (Staff › reset PIN)"}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 p-5">
          {KEYS.map((k, i) => (
            <button
              key={i}
              type="button"
              disabled={!k}
              onClick={() => type(k)}
              className="h-12 rounded-2xl text-[18px] font-semibold tabular-nums transition-colors enabled:bg-[#f6f6f7] enabled:hover:bg-[#ededf0] disabled:opacity-0 dark:enabled:bg-white/[0.06] dark:enabled:hover:bg-white/10"
            >
              {k}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
