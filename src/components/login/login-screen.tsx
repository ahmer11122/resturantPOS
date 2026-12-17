"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Delete, Search, UserRound, X } from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useStaff } from "@/components/staff/staff-store";
import { clock, firstName, hm, initials, statusOf, type Member, type MemberStatus, type RoleId } from "@/lib/staff-data";
import { signIn } from "@/lib/session";
import { toast } from "@/lib/toast";
import { timeText, useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";

/* The dining room behind the sign-in (Unsplash, free licence), hot-linked like the dish and staff photos. */
const ROOM = "https://images.unsplash.com/photo-1776763255189-3c8237aec808?w=2400&q=80";
const BIRD = "M3 9c5.5 0 9.4 2.3 12.2 7.2L19 6.5c.4-1 1.8-1.1 2.3-.2l1.2 2.1L29 7.6l-4.8 4.6-3.8 13.3c-.3 1-1.6 1.2-2.2.4l-3.6-4.6C9.3 20 5.2 15.6 3 9Z";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "del"] as const;
const MIN = 60_000;
/** The categories on the sign-in screen, in the order they are read. */
const CATEGORIES: { label: string; roles: RoleId[] }[] = [
  { label: "Manager", roles: ["manager"] },
  { label: "Kitchen", roles: ["kitchen-lead", "kitchen"] },
  { label: "Delivery", roles: ["rider"] },
  { label: "Cashier", roles: ["cashier"] },
  { label: "Waiters", roles: ["host", "waiter"] },
];

/** Most senior first: a PIN several people share signs in as the first of them here (a manager sees every screen). */
const RANK: RoleId[] = ["manager", "kitchen-lead", "cashier", "host", "waiter", "kitchen", "rider"];

/** "starts in 4 min", "starts in 1h 20m" */
const inTime = (ms: number) => {
  const mins = Math.max(1, Math.round(ms / MIN));
  return mins < 60 ? `${mins} min` : hm(mins);
};

/** The line under the person's name on the card: where they are with today's shift. */
function shiftLine(m: Member, status: MemberStatus, now: number) {
  const span = m.shift ? `Shift ${clock(m.shift.start)} – ${clock(m.shift.end)}` : "";
  switch (status) {
    case "soon":
      return `${span} · starts in ${inTime(m.shift!.start - now)}`;
    case "late":
      return `${span} · started ${inTime(now - m.shift!.start)} ago`;
    case "on":
      return `On shift since ${clock(m.in!)}`;
    case "break":
      return `On break since ${clock(m.breakAt!)}`;
    case "done":
      return `Clocked out at ${clock(m.out!)}`;
    case "missed":
      return `${span} · ended`;
    default:
      return `${m.title}, no shift today`;
  }
}

function Avatar({ m, className }: { m: Member; className: string }) {
  return m.photo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={m.photo} alt="" className={cn("shrink-0 rounded-full object-cover", className)} />
  ) : (
    <span className={cn("grid shrink-0 place-items-center rounded-full bg-white/15 font-semibold", className)}>{initials(m.name)}</span>
  );
}

/** One person on the roster. Shown for reference only: signing in is by PIN, so a name is not a button. */
function PersonRow({ m, note, picked, disabled }: { m: Member; note: string; picked: boolean; disabled?: boolean }) {
  return (
    <div
      aria-current={picked || undefined}
      className={cn(
        "flex h-[60px] w-full shrink-0 cursor-default items-center gap-3.5 rounded-[14px] px-3 text-left select-none",
        picked ? "bg-white text-[#1c1917] dark:bg-white/[0.14] dark:text-white" : "text-white",
        disabled && "opacity-45",
      )}
    >
      <Avatar m={m} className="size-10 text-[14px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] leading-tight font-semibold">{m.name}</span>
        <span className={cn("mt-0.5 block truncate text-[13.5px]", picked ? "text-[#78716c] dark:text-white/65" : "text-white/60")}>
          {m.title}, {m.station}
        </span>
      </span>
      <span className={cn("shrink-0 text-[13.5px] tabular-nums", picked ? "font-medium text-[#1c1917] dark:text-white" : "text-white/70")}>{note}</span>
      {picked && <ChevronRight className="size-[18px] shrink-0 stroke-[1.8] text-[#1c1917] dark:text-white" />}
    </div>
  );
}

/**
 * Sign-in for the till: the dining room full-bleed, everyone with access on the left by category (read only, with a search), a PIN
 * card on the right. The PIN alone signs in: names are not tapped. A PIN several people share opens as the most
 * senior of them (a manager, who sees every screen). Login only opens the till; clocking in stays on the Staff screen. Forgot PIN: a manager approves, then
 * the person chooses a new PIN and types it twice.
 */
export function LoginScreen({ remembered }: { remembered?: string }) {
  const s = useSettings();
  const { members, setPin: savePin } = useStaff();
  const { now, branch } = useDashboard();
  const t = now?.getTime() ?? 0;

  const [picked] = useState<string | null>(remembered ?? null);
  const [pin, setPin] = useState("");
  // what went wrong with the last PIN, shown in red under the dots
  const [error, setError] = useState<string | null>(null);
  // a calm line under the dots (PIN accepted, new PIN saved)
  const [info, setInfo] = useState<string | null>(null);
  // Forgot PIN: a manager's PIN first, then the new PIN typed twice
  const [mode, setMode] = useState<"pin" | "manager" | "new" | "again">("pin");
  const [approver, setApprover] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const dots = useRef<HTMLDivElement>(null);

  const team = useMemo(() => members.filter((m) => m.active), [members]);
  const stat = (m: Member) => statusOf(m, t);
  const canSignIn = team.filter((m) => m.pin);
  const person = picked ? team.find((m) => m.id === picked) : undefined;
  const length = Math.max(4, ...canSignIn.map((m) => m.pin!.length));

  const q = query.trim().toLowerCase();
  const found = canSignIn.filter((m) => [m.name, m.title, m.station].some((v) => v.toLowerCase().includes(q)));
  // by category, most senior first, then by name
  const groups = CATEGORIES.map((c) => ({
    ...c,
    people: found.filter((m) => c.roles.includes(m.role)).sort((a, b) => c.roles.indexOf(a.role) - c.roles.indexOf(b.role) || a.name.localeCompare(b.name)),
  })).filter((g) => g.people.length > 0);

  const note = (m: Member) => {
    const st = stat(m);
    if (!m.pin) return "No PIN yet";
    if (st === "soon") return clock(m.shift!.start);
    if (st === "late") return `Late, ${clock(m.shift!.start)}`;
    if (st === "on") return `In since ${clock(m.in!)}`;
    if (st === "break") return "On break";
    if (st === "done") return `Out at ${clock(m.out!)}`;
    return "Not rostered";
  };

  function shake(message: string) {
    setError(message);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dots.current?.animate(
        [{ transform: "translateX(0)" }, { transform: "translateX(-9px)" }, { transform: "translateX(8px)" }, { transform: "translateX(-5px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }],
        { duration: 380, easing: "ease-out" },
      );
    }
    // the red dots stay until the next key, which starts a new PIN
  }

  function check(value: string) {
    // a locked till opens on the same person; any other valid PIN signs in whoever owns it
    let who: Member | undefined = person?.pin === value ? person : undefined;
    if (!who) {
      // the PIN alone signs in; when several people share it, the till opens as the most senior of them
      const matches = canSignIn.filter((m) => m.pin === value).sort((a, b) => RANK.indexOf(a.role) - RANK.indexOf(b.role));
      who = matches[0];
      if (!who) return shake("That PIN isn't right. Try again.");
    }
    // logging in never clocks anyone in: that stays on the Staff screen
    signIn(who.id);
  }

  /** Forgot PIN, step one: a manager (not the person who forgot) enters their own PIN. */
  function approve(value: string) {
    const who = team.find((m) => m.role === "manager" && m.pin === value && m.id !== person?.id);
    if (!who) return shake("That isn't a manager's PIN. Try again.");
    setApprover(who.name);
    setMode("new");
    setPin("");
  }

  /** Forgot PIN, after the manager said yes: the second copy has to match the first. */
  function choose(value: string) {
    if (!person) return;
    if (mode === "new") {
      setDraft(value);
      setMode("again");
      setPin("");
      return;
    }
    if (value !== draft) {
      setMode("new");
      setDraft("");
      return shake("The two PINs didn't match. Choose your new PIN again.");
    }
    savePin(person.id, value);
    toast.success(`New PIN saved for ${firstName(person.name)}`, { description: "Use it from now on to log in." });
    setMode("pin");
    setDraft("");
    setInfo("New PIN saved. Enter it to log in.");
    setPin("");
  }

  function press(k: (typeof KEYS)[number]) {
    if (k === "clear" || k === "del") {
      // after a wrong PIN, the next key starts a new one
      const current = error ? "" : pin;
      setError(null);
      if (mode === "pin") setInfo(null);
      return setPin(k === "clear" ? "" : current.slice(0, -1));
    }
    typeDigits(k);
  }

  function typeDigits(digits: string) {
    const current = error ? "" : pin;
    setError(null);
    if (mode === "pin") setInfo(null);
    const next = (current + digits).slice(0, length);
    setPin(next);
    // the PIN itself waits for Login; the Forgot PIN steps move on by themselves
    if (next.length < length || mode === "pin") return;
    if (mode === "manager") approve(next);
    else choose(next);
  }

  const login = () => {
    if (pin.length === length && !error) check(pin);
  };

  function forgot() {
    setPin("");
    setInfo(null);
    if (!person) {
      setError(null);
      setInfo("Ask a manager to reset your PIN in Staff.");
      return;
    }
    setError(null);
    setDraft("");
    setApprover(null);
    setMode("manager");
  }

  const cancelReset = () => {
    setMode("pin");
    setDraft("");
    setApprover(null);
    setPin("");
    setError(null);
  };

  // a keyboard works too: digits, Backspace, Escape to clear, Enter to log in
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "Backspace") press("del");
      else if (e.key === "Escape") press("clear");
      else if (e.key === "Enter" && mode === "pin") login();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const status = person ? stat(person) : undefined;

  const [hhmm, ampm] = now ? timeText(now, s).split(" ") : ["", ""];
  const day = now ? `${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${now.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : "";
  const place = branch.id === "all" ? s.name : branch.name;
  const [brandFirst, ...brandRest] = (s.name.trim() || "Spice Route").split(/\s+/);

  const resetting = mode !== "pin";
  const title = mode === "manager" ? "Manager approval" : mode === "new" ? "Choose a new PIN" : mode === "again" ? "Enter it again" : person ? person.name : "Login";
  const managers = team.filter((m) => m.role === "manager" && m.pin && m.id !== person?.id);

  const Logo = (
    <span className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <path d={BIRD} fill="#e2541b" />
      </svg>
      <span className="text-[19px] leading-none font-extrabold tracking-[-0.03em]">
        {brandFirst}
        <span className="text-white/85">{brandRest.join(" ")}</span>
      </span>
    </span>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label={`Sign in to ${s.name}`} className="fixed inset-0 z-[100] overflow-hidden bg-[#1f150f] font-sans text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={ROOM} alt="" className="absolute inset-0 size-full object-cover object-[55%_50%] saturate-[.78]" />
      <div className="absolute inset-0 bg-[#120c08]/60 lg:bg-transparent lg:bg-[linear-gradient(to_right,rgba(18,12,8,0.9)_0%,rgba(18,12,8,0.82)_40%,rgba(18,12,8,0.25)_66%,rgba(18,12,8,0.12)_100%)]" />

      <div className="relative flex h-full">
        {/* everyone who has a PIN, by category */}
        <aside className="hidden w-[min(500px,40vw)] shrink-0 flex-col py-10 pl-14 lg:flex [@media(max-height:760px)]:py-7">
          {Logo}

          <div className="mt-10 [@media(max-height:900px)]:mt-5">
            <p className="flex items-baseline gap-2 leading-none">
              <span className="text-[56px] font-light tracking-[-0.045em] tabular-nums [@media(max-height:900px)]:text-[44px]">{hhmm}</span>
              {ampm && <span className="text-[20px] text-white/75">{ampm}</span>}
            </p>
            <p className="mt-3 text-[16px] text-white/70 [@media(max-height:900px)]:mt-2">
              {day} · {place}
            </p>
          </div>

          <div className="mt-8 flex items-center justify-between gap-4 border-b border-white/15 pb-3 [@media(max-height:900px)]:mt-5">
            <p className="shrink-0 text-[16px] font-semibold">Staff with access</p>
            <label className="flex h-10 w-[220px] min-w-0 items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3.5 transition-colors focus-within:border-white/40 focus-within:bg-white/[0.12]">
              <Search className="size-4 shrink-0 text-white/60" />
              <input
                value={query}
                onChange={(e) => {
                  const v = e.target.value;
                  // names have no digits: digits typed here are the PIN
                  if (/\d/.test(v) && !/\d/.test(query)) {
                    e.currentTarget.blur();
                    typeDigits(v.replace(/\D/g, ""));
                    return;
                  }
                  setQuery(v);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("");
                }}
                placeholder="Search your name"
                aria-label="Search staff by name"
                className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-white/50"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="-mr-1 grid size-6 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
                  <X className="size-3.5" />
                </button>
              )}
            </label>
          </div>

          {/* one column by category; scrolls by wheel or touch with no scrollbar, the fade says there is more */}
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-10 [mask-image:linear-gradient(to_bottom,black_calc(100%-48px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {groups.map((g) => (
              <section key={g.label} aria-label={g.label}>
                <h2 className="mt-4 mb-1 px-3 text-[13px] leading-5 text-white/55">{g.label}</h2>
                {g.people.map((m) => (
                  <PersonRow key={m.id} m={m} note={note(m)} picked={m.id === picked} />
                ))}
              </section>
            ))}
            {groups.length === 0 && <p className="px-2 py-4 text-[14px] text-white/60">{q ? <>Nobody with access matches &ldquo;{query.trim()}&rdquo;.</> : "Nobody has a PIN yet."}</p>}
          </div>
        </aside>

        {/* phones and tablets: logo and time over the photo, the card in the middle */}
        <header className="absolute inset-x-6 top-6 flex items-center justify-between lg:hidden">
          {Logo}
          <span className="text-[15px] text-white/80 tabular-nums">{now ? timeText(now, s) : ""}</span>
        </header>

        <div className="flex flex-1 items-center justify-center px-4 pt-20 pb-6 lg:justify-end lg:p-0 lg:pr-16">
          <section className="w-full max-w-[400px] rounded-[24px] bg-white px-8 pt-8 pb-7 text-[#1c1917] shadow-[0_30px_80px_-24px_rgba(0,0,0,0.55)] dark:bg-card dark:text-foreground dark:ring-1 dark:ring-white/[0.08] [@media(max-height:820px)]:pt-6 [@media(max-height:820px)]:pb-5">
            <div className="flex flex-col items-center text-center">
              {person ? (
                <Avatar m={person} className="size-16 bg-[#f4f2ef] text-[20px] text-[#57534e] dark:bg-muted dark:text-muted-foreground [@media(max-height:820px)]:size-14" />
              ) : (
                <span className="grid size-16 place-items-center rounded-full bg-[#f4f2ef] text-[#a8a29e] dark:bg-muted dark:text-muted-foreground [@media(max-height:820px)]:size-14">
                  <UserRound className="size-7 stroke-[1.6]" />
                </span>
              )}
              <h1 className="mt-3.5 text-[22px] font-semibold tracking-[-0.02em]">{title}</h1>
              <p className="mt-1 text-[14px] text-[#78716c] dark:text-muted-foreground">
                {resetting && person ? (
                  mode === "manager" ? (
                    `New PIN for ${firstName(person.name)}. ${managers[0] ? firstName(managers[0].name) : "A manager"} enters their PIN.`
                  ) : mode === "new" ? (
                    `${firstName(person.name)}, pick ${length} digits you'll remember`
                  ) : (
                    "Type the same PIN once more to save it"
                  )
                ) : person && status ? (
                  shiftLine(person, status, t)
                ) : (
"Enter your PIN to sign in"
                )}
              </p>
            </div>

            <div ref={dots} className="mt-7 flex justify-center gap-4 [@media(max-height:820px)]:mt-5" aria-live="polite" aria-label={`${pin.length} of ${length} digits entered`}>
              {Array.from({ length }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    "size-3.5 rounded-full transition-colors",
                    i < pin.length ? (error ? "bg-[#dc2626] dark:bg-[#f87171]" : "bg-[#1c1917] dark:bg-foreground") : error ? "border-[1.5px] border-[#f87171]" : "border-[1.5px] border-[#d6d3d1] dark:border-white/25",
                  )}
                />
              ))}
            </div>
            <p className={cn("mt-2 min-h-4 text-center text-[13px] leading-4", error ? "text-[#dc2626] dark:text-[#f87171]" : info ? "text-[#57534e] dark:text-muted-foreground" : "text-transparent")}>{error ?? info ?? "."}</p>

            <div className="mx-auto mt-3 grid w-fit grid-cols-3 gap-x-5 gap-y-3 [@media(max-height:820px)]:mt-2 [@media(max-height:820px)]:gap-y-2.5">
              {KEYS.map((k) => {
                const fn = k === "clear" || k === "del";
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => press(k)}
                    aria-label={k === "del" ? "Delete last digit" : k === "clear" ? "Clear PIN" : k}
                    className={cn(
                      "grid size-[70px] place-items-center rounded-full transition-[background-color,transform] duration-100 active:scale-95 [@media(max-height:820px)]:size-[60px]",
                      fn ? "text-[14.5px] font-medium text-[#78716c] hover:bg-[#f4f2ef] hover:text-[#1c1917] dark:text-muted-foreground dark:hover:bg-white/[0.06] dark:hover:text-foreground" : "bg-[#f4f2ef] text-[26px] tabular-nums hover:bg-[#ebe7e3] dark:bg-white/[0.06] dark:hover:bg-white/[0.1]",
                    )}
                  >
                    {k === "del" ? <Delete className="size-[22px] stroke-[1.6]" /> : k === "clear" ? "Clear" : k}
                  </button>
                );
              })}
            </div>

            {resetting ? (
              <button
                type="button"
                onClick={cancelReset}
                className="mt-7 grid h-12 w-full place-items-center rounded-full border border-[#e7e5e4] text-[15px] font-semibold text-[#1c1917] transition-colors hover:bg-[#f4f2ef] dark:border-white/12 dark:text-foreground dark:hover:bg-white/[0.06] [@media(max-height:820px)]:mt-5"
              >
                Cancel, keep my old PIN
              </button>
            ) : (
              <button
                type="button"
                disabled={pin.length < length || !!error}
                onClick={login}
                className="mt-7 grid h-12 w-full place-items-center rounded-full bg-[#e2541b] text-[15px] font-semibold text-white transition-colors enabled:hover:bg-[#c94512] disabled:bg-[#e2541b]/40 dark:disabled:bg-[#e2541b]/30 dark:disabled:text-white/60 [@media(max-height:820px)]:mt-5"
              >
                Login
              </button>
            )}
            <p className="mt-4 text-center text-[13.5px] text-[#78716c] dark:text-muted-foreground">
              {mode === "manager" ? (
                managers.length ? "Only a manager can approve a new PIN" : "No other manager has a PIN. Ask the owner to reset it in Staff."
              ) : resetting ? (
                `${approver ?? "A manager"} approved this change`
              ) : (
                <button type="button" onClick={forgot} className="hover:text-[#1c1917] dark:hover:text-foreground">
                  Forgot your PIN? <span className="font-medium text-[#1c1917] underline-offset-2 hover:underline dark:text-foreground">Reset it with a manager</span>
                </button>
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
