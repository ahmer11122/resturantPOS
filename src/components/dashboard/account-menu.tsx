"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Banknote, ChevronDown, Info, KeyRound, Lock, LogOut, Settings, UserRound, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { askManagerToken } from "@/components/manager-approval";
import { useStaff } from "@/components/staff/staff-store";
import { useDashboard } from "./dashboard-context";
import { Logo } from "./logo";
import { lockSession, signOut, useSession } from "@/lib/session";
import { effectivePerms, firstName, initials, type Member } from "@/lib/staff-data";
import { openStaffProfile } from "@/lib/staff-focus";
import { useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";
import { apiGet, apiPost, ApiClientError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import pkg from "../../../package.json";

/*
 * The account menu under the avatar in the top bar: who is signed in, then My profile, Settings, Open cash drawer,
 * About, Change lock PIN, Lock till and Log out. Sizes follow the reference: a 238px frosted card with a 24px radius,
 * a 32px avatar, 39.5px rows with 16px icons and 13px text, Log out in red under its own rule.
 */

const ITEM =
  "h-[39.5px] gap-2.5 rounded-[12px] px-[13px] py-0 text-[13px] text-[#1c1612] focus:bg-[#f6efe9] focus:text-[#1c1612] dark:text-white/90 dark:focus:bg-white/[0.07] dark:focus:text-white [&_svg]:text-current [&_svg:not([class*='size-'])]:size-4";
const RULE = "mx-0 bg-[#e7e3df] dark:bg-white/10";

function Avatar({ me, className }: { me?: Member; className?: string }) {
  return me?.photo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={me.photo} alt="" className={cn("rounded-full object-cover", className)} />
  ) : (
    <span className={cn("grid place-items-center rounded-full bg-[#efe4d3] font-semibold text-[#854d0e] dark:bg-white/10 dark:text-[#f5a46e]", className)}>
      {me ? initials(me.name) : <UserRound className="size-[45%]" />}
    </span>
  );
}

export function AccountMenu() {
  const router = useRouter();
  const session = useSession();
  const { members, roleOf } = useStaff();
  const settings = useSettings();
  const me = session ? members.find((m) => m.id === session.memberId) : undefined;
  const [dialog, setDialog] = useState<"about" | "pin" | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);

  const openDrawer = async () => {
    if (!me || drawerBusy) return;
    setDrawerBusy(true);
    try {
      const current = await apiGet<{ shift: { id: string } | null }>("/api/shifts/current");
      if (!current.shift) {
        toast.error("No open shift", {
          description: "Open a shift before opening the cash drawer.",
        });
        return;
      }

      const isManager = me.role === "manager";
      const allowed = session?.perms?.includes("drawer") ?? effectivePerms(me, roleOf(me.role)).has("drawer");
      const needsApproval = !isManager && (settings.drawerNeedsPin || !allowed);
      let approvalToken: string | undefined;

      if (needsApproval) {
        const approved = await askManagerToken({
          title: "Approve opening the cash drawer",
          detail: `No sale · asked by ${me.name}`,
          action: "drawer",
          entityId: current.shift.id,
          params: { kind: "no_sale" },
        });
        if (!approved) return;
        approvalToken = approved.approvalToken;
      }

      const res = await apiPost<{
        drawerKick: { attempted: boolean; ok: boolean; printerName?: string; warning?: string };
      }>("/api/shifts/current/no-sale", { reason: "No sale" }, { approvalToken });

      if (res.drawerKick.ok) {
        toast.success(`Cash drawer opened on ${res.drawerKick.printerName} (no-sale logged)`);
      } else if (!res.drawerKick.attempted) {
        toast("No-sale logged · no drawer printer configured", {
          description: res.drawerKick.warning,
        });
      } else {
        toast.error("Cash drawer failed to open", {
          description: res.drawerKick.warning ?? "Check the receipt printer cable and power.",
          action: {
            label: "Retry",
            onClick: () => {
              void openDrawer();
            },
          },
        });
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Could not open cash drawer");
    } finally {
      setDrawerBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={me ? `Signed in as ${me.name}` : "Account"}
            className="flex shrink-0 items-center gap-3 rounded-full py-1 pr-2 pl-1 text-left transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f7efe9] active:scale-[0.97] dark:hover:bg-white/[0.06]"
          >
            <span className="relative size-9 shrink-0">
              <Avatar me={me} className="size-full text-[13px]" />
              {/* signed in and on the till */}
              {me && <span className="absolute -right-0.5 -bottom-0.5 size-[11px] rounded-full bg-[#22c55e] ring-2 ring-[#fdfbf9] dark:ring-card" />}
            </span>
            {me ? (
              <span className="hidden max-w-[150px] min-w-0 leading-tight lg:grid">
                <span className="truncate text-[14px] font-semibold text-[#2b1d16] dark:text-white">{me.name}</span>
                <span className="mt-0.5 truncate text-[12px] text-[#8a7466] dark:text-white/55">{me.title}</span>
              </span>
            ) : (
              session && (
                <span aria-hidden className="hidden w-[96px] space-y-1.5 lg:grid">
                  <span className="h-3.5 w-24 animate-pulse rounded bg-[#efe8e2] dark:bg-white/10" />
                  <span className="h-2.5 w-14 animate-pulse rounded bg-[#f5f0eb] dark:bg-white/[0.06]" />
                </span>
              )
            )}
            <ChevronDown className="ml-1 hidden size-4 shrink-0 text-[#6b5a4f] lg:block dark:text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          sideOffset={4}
          data-glass
          className="w-[238px] rounded-[24px] border border-[#eae7e3] bg-[#fffdfb]/85 p-1.5 shadow-[0_18px_40px_-14px_rgba(43,29,22,0.28)] ring-0 backdrop-blur-2xl backdrop-saturate-150 dark:border-white/10 dark:bg-[#1d1714]/85"
        >
          {/* who is signed in */}
          <div className="flex h-[45px] items-center gap-2.5 px-2.5">
            <Avatar me={me} className="size-8 shrink-0 text-[12px]" />
            <span className="grid min-w-0 leading-tight">
              <span className="truncate text-[13.5px] font-semibold text-[#1c1612] dark:text-white">{me?.name ?? "Nobody signed in"}</span>
              {me && <span className="mt-0.5 truncate text-[12px] text-[#736a64] dark:text-white/55">{me.title} · Online</span>}
            </span>
          </div>
          <DropdownMenuSeparator className={cn(RULE, "mt-1.5 mb-1")} />

          <DropdownMenuItem
            className={ITEM}
            disabled={!me}
            onSelect={() => {
              if (!me) return;
              openStaffProfile(me.id);
              router.push("/staff");
            }}
          >
            <UserRound strokeWidth={1.9} /> My profile
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} onSelect={() => router.push("/settings")}>
            <Settings strokeWidth={1.9} /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} disabled={!me || drawerBusy} onSelect={() => void openDrawer()}>
            <Banknote strokeWidth={1.9} /> Open cash drawer
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} onSelect={() => setDialog("about")}>
            <Info strokeWidth={1.9} /> About
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} disabled={!me} onSelect={() => setDialog("pin")}>
            <KeyRound strokeWidth={1.9} /> Change lock PIN
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM} onSelect={lockSession}>
            <Lock strokeWidth={1.9} /> Lock till
          </DropdownMenuItem>

          <DropdownMenuSeparator className={cn(RULE, "my-1")} />
          <DropdownMenuItem
            variant="destructive"
            onSelect={signOut}
            className={cn(ITEM, "text-[#db2c2b] focus:bg-[#fdf0ef] focus:text-[#db2c2b] data-[variant=destructive]:text-[#db2c2b] data-[variant=destructive]:focus:bg-[#fdf0ef] data-[variant=destructive]:focus:text-[#db2c2b] data-[variant=destructive]:*:[svg]:text-[#db2c2b] dark:text-red-400 dark:focus:bg-red-500/10")}
          >
            <LogOut strokeWidth={1.9} /> Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AboutDialog open={dialog === "about"} onClose={() => setDialog(null)} me={me} />
      {me && <ChangePinDialog open={dialog === "pin"} onClose={() => setDialog(null)} me={me} />}
    </>
  );
}

/* ------------------------------------------------------------------ About */

interface HealthSummaryDto {
  backup: {
    snapshotCount: number;
    latestAt: number | null;
    stale: boolean;
    warning: string | null;
  };
}

function formatBackupStatus(health: HealthSummaryDto | undefined, isLoading: boolean, isError: boolean): string {
  if (isLoading) return "Checking…";
  if (isError || !health) return "Unavailable";
  const b = health.backup;
  if (!b.latestAt) return b.warning || "No backup yet";
  const when = new Date(b.latestAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return b.stale ? `${when} (stale)` : `${when} · ${b.snapshotCount} kept`;
}

function AboutDialog({ open, onClose, me }: { open: boolean; onClose: () => void; me?: Member }) {
  const settings = useSettings();
  const { branch } = useDashboard();
  const healthQuery = useQuery({
    queryKey: ["system", "health"],
    queryFn: () => apiGet<HealthSummaryDto>("/api/system/health"),
    enabled: open,
    staleTime: 30_000,
  });
  const rows: [string, string][] = [
    ["Version", pkg.version],
    ["Restaurant", settings.name || branch.name],
    ["Branch", branch.name],
    ["Signed in", me ? `${me.name} · ${me.title}` : "Nobody"],
    ["Data", "Restaurant server (SQLite)"],
    ["Backup", formatBackupStatus(healthQuery.data, healthQuery.isLoading, healthQuery.isError)],
  ];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="w-[min(92vw,360px)] gap-0 rounded-[24px] p-0">
        <div className="flex items-start justify-between px-5 pt-5">
          <Logo showName />
          <CloseButton onClose={onClose} />
        </div>
        <DialogTitle className="sr-only">About</DialogTitle>
        <DialogDescription className="px-5 pt-3 text-[12.5px]">The point-of-sale for orders, the kitchen, bills and the back office.</DialogDescription>
        <dl className="mx-5 mt-4 mb-5 divide-y divide-[#efebe7] border-y border-[#efebe7] dark:divide-white/10 dark:border-white/10">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
              <dt className="text-[#736a64] dark:text-white/55">{k}</dt>
              <dd className="truncate font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted">
      <X className="size-4" />
    </button>
  );
}

/* --------------------------------------------------------- Change lock PIN */

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
type Step = "current" | "new" | "again";

/** Current PIN, then the new PIN twice; length follows server member pinLength and Settings › Staff PIN length. */
function ChangePinDialog({ open, onClose, me }: { open: boolean; onClose: () => void; me: Member }) {
  const session = useSession();
  const settings = useSettings();
  const { setPin: savePin } = useStaff();
  const newPinLength = settings.pinLength === "6" ? 6 : 4;
  const currentPinLength =
    session?.member?.pinLength === 6
      ? 6
      : session?.member?.pinLength === 4
        ? 4
        : me.pin
          ? me.pin.length
          : newPinLength;
  const hasCurrentPin = Boolean(session?.member?.pinLength || me.pin);
  const stepText: Record<Step, string> = {
    current: "Enter your current PIN",
    new: `Choose a new ${newPinLength}-digit PIN`,
    again: "Type the new PIN again",
  };
  const [step, setStep] = useState<Step>(hasCurrentPin ? "current" : "new");
  const [pin, setPin] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [first, setFirst] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const length = step === "current" && hasCurrentPin ? currentPinLength : newPinLength;

  // start over each time it opens
  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setStep(hasCurrentPin ? "current" : "new");
    setPin("");
    setCurrentPin("");
    setFirst("");
    setError("");
    setSaving(false);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, hasCurrentPin]);

  const done = async (value: string) => {
    if (saving) return;
    if (step === "current") {
      setCurrentPin(value);
      return next("new");
    }
    if (step === "new") {
      if (currentPin && value === currentPin) return fail("That's your PIN now. Choose a different one.");
      setFirst(value);
      return next("again");
    }
    if (value !== first) {
      setFirst("");
      setStep("new");
      return fail("The two PINs didn't match. Choose your new PIN again.");
    }
    setSaving(true);
    try {
      await savePin(me.id, value, currentPin || undefined);
      toast.success(`New PIN saved for ${firstName(me.name)}`, { description: "Use it from now on to unlock the till." });
      onClose();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Could not save PIN. Try again.";
      const code = err instanceof ApiClientError ? err.code : "";
      if (code === "INVALID_CURRENT_PIN") {
        setCurrentPin("");
        setStep("current");
      } else if (code === "PIN_UNCHANGED") {
        setFirst("");
        setStep("new");
      }
      fail(msg);
    } finally {
      setSaving(false);
    }
  };
  const next = (s: Step) => {
    setStep(s);
    setPin("");
    setError("");
  };
  const fail = (msg: string) => {
    setError(msg);
    setPin("");
  };

  const enter = (value: string) => {
    if (saving) return;
    const v = value.replace(/\D/g, "").slice(0, length);
    setPin(v);
    if (v) setError("");
    if (v.length === length) void done(v);
  };
  const type = (k: string) => k && enter(k === "⌫" ? pin.slice(0, -1) : pin + k);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="w-[min(92vw,360px)] gap-0 rounded-[24px] p-0" onOpenAutoFocus={(e) => (e.preventDefault(), input.current?.focus())}>
        <div className="flex items-start gap-3 px-5 pt-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#fff1e8] text-[#e2541b] dark:bg-[#f26b2a]/15">
            <KeyRound className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[16px] font-semibold">Change lock PIN</DialogTitle>
            <DialogDescription className="mt-0.5 text-[12.5px]">The PIN {firstName(me.name)} uses to unlock the till</DialogDescription>
          </div>
          <CloseButton onClose={onClose} />
        </div>
        <div className="px-5 pt-5">
          <input
            ref={input}
            value={pin}
            onChange={(e) => enter(e.target.value)}
            inputMode="numeric"
            type="password"
            autoComplete="off"
            aria-label={stepText[step]}
            className="sr-only"
          />
          <p className="mb-3 text-center text-[13px] font-medium">{stepText[step]}</p>
          <div className="flex justify-center gap-2.5" onClick={() => input.current?.focus()}>
            {Array.from({ length }, (_, i) => (
              <span key={i} className={cn("size-3.5 rounded-full border-2 transition-colors", i < pin.length ? "border-[#f26b2a] bg-[#f26b2a]" : error ? "border-red-400" : "border-[#d6d3d1] dark:border-white/20")} />
            ))}
          </div>
          <p role={error ? "alert" : undefined} className={cn("mt-2 h-4 text-center text-[12px]", error ? "text-red-600" : "text-muted-foreground")}>
            {error || (step === "again" ? `Same ${newPinLength} digits as before` : "")}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 p-5">
          {KEYS.map((k, i) => (
            <button
              key={i}
              type="button"
              disabled={!k || saving}
              onClick={() => type(k)}
              aria-label={k === "⌫" ? "Delete last digit" : undefined}
              className="h-12 rounded-2xl text-[18px] font-semibold tabular-nums transition-[background-color,transform] duration-150 ease-[var(--ease-out)] enabled:bg-[#f6f6f7] enabled:hover:bg-[#ededf0] enabled:active:scale-[0.95] disabled:opacity-0 dark:enabled:bg-white/[0.06] dark:enabled:hover:bg-white/10"
            >
              {k}
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
