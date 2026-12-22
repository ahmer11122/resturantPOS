"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Delete, Search, UserRound, X } from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { loginWithPin, type SessionMember } from "@/lib/session";
import { initials, type RoleId } from "@/lib/staff-data";
import { timeText, useSettings } from "@/lib/use-settings";
import { cn } from "@/lib/utils";

/* The dining room behind the sign-in (Unsplash, free licence). */
const ROOM = "https://images.unsplash.com/photo-1776763255189-3c8237aec808?w=2400&q=80";
const BIRD = "M3 9c5.5 0 9.4 2.3 12.2 7.2L19 6.5c.4-1 1.8-1.1 2.3-.2l1.2 2.1L29 7.6l-4.8 4.6-3.8 13.3c-.3 1-1.6 1.2-2.2.4l-3.6-4.6C9.3 20 5.2 15.6 3 9Z";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "del"] as const;

/** The categories on the sign-in screen, in display order. */
const CATEGORIES: { label: string; roles: RoleId[] }[] = [
  { label: "Manager", roles: ["manager"] },
  { label: "Kitchen", roles: ["kitchen-lead", "kitchen"] },
  { label: "Delivery", roles: ["rider"] },
  { label: "Cashier", roles: ["cashier"] },
  { label: "Waiters", roles: ["host", "waiter"] },
];

interface RosterMember {
  id: string;
  empId: string;
  name: string;
  title: string;
  photoUrl: string;
  role: RoleId;
  workplaceStation: string;
  pinLength: number;
  hasPin: boolean;
}

function Avatar({ name, photoUrl, className }: { name: string; photoUrl?: string; className: string }) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  return photoUrl && brokenSrc !== photoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={photoUrl}
      alt=""
      onError={() => setBrokenSrc(photoUrl)}
      className={cn("shrink-0 rounded-full object-cover", className)}
    />
  ) : (
    <span className={cn("grid shrink-0 place-items-center rounded-full bg-white/15 font-semibold", className)}>
      {initials(name)}
    </span>
  );
}

function PersonRow({
  m,
  picked,
  onSelect,
}: {
  m: RosterMember;
  picked: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={picked || undefined}
      className={cn(
        "flex h-[60px] w-full shrink-0 items-center gap-3.5 rounded-[14px] px-3 text-left transition-colors select-none",
        picked
          ? "bg-white text-[#1c1917] dark:bg-white/[0.14] dark:text-white"
          : "text-white hover:bg-white/[0.07]",
      )}
    >
      <Avatar name={m.name} photoUrl={m.photoUrl} className="size-10 text-[14px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] leading-tight font-semibold">{m.name}</span>
        <span
          className={cn(
            "mt-0.5 block truncate text-[13.5px]",
            picked ? "text-[#78716c] dark:text-white/65" : "text-white/60",
          )}
        >
          {m.title}
          {m.workplaceStation ? `, ${m.workplaceStation}` : ""}
        </span>
      </span>
      <span
        className={cn(
          "shrink-0 text-[12.5px] tabular-nums",
          picked ? "font-medium text-[#1c1917] dark:text-white" : "text-white/65",
        )}
      >
        {m.empId}
      </span>
      {picked && <ChevronRight className="size-[18px] shrink-0 stroke-[1.8] text-[#1c1917] dark:text-white" />}
    </button>
  );
}

/**
 * Server-backed till sign-in screen.
 * Loads active staff roster from `GET /api/auth/staff-list` (never receives plaintext PINs or hashes)
 * and authenticates via `POST /api/auth/login` with an HTTP-only cookie.
 */
export function LoginScreen({
  remembered,
  rememberedMember,
}: {
  remembered?: string;
  rememberedMember?: SessionMember;
}) {
  const s = useSettings();
  const { now, branch } = useDashboard();

  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [rosterLoading, setRosterLoading] = useState(true);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [roomFailed, setRoomFailed] = useState(false);
  const [maxPinLength, setMaxPinLength] = useState(4);
  const [pickedId, setPickedId] = useState<string | null>(remembered ?? null);
  const [explicitSelection, setExplicitSelection] = useState(false);
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const dots = useRef<HTMLDivElement>(null);

  const loadRoster = useCallback(async () => {
    setRosterLoading(true);
    setRosterError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("Request timed out", "AbortError"));
    }, 8_000);
    try {
      const res = await fetch("/api/auth/staff-list", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        ok: boolean;
        data?: { staff: RosterMember[]; maxPinLength?: number };
      };
      if (json.ok && json.data) {
        setRoster(json.data.staff.filter((m) => m.hasPin));
        setMaxPinLength(Math.max(4, json.data.maxPinLength ?? 4));
      } else {
        setRosterError("Could not load staff list. Check your LAN connection.");
      }
    } catch {
      setRosterError("Cannot reach the POS server. Check your LAN connection.");
    } finally {
      clearTimeout(timer);
      setRosterLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("Request timed out", "AbortError"));
    }, 8_000);
    (async () => {
      try {
        const res = await fetch("/api/auth/staff-list", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          ok: boolean;
          data?: { staff: RosterMember[]; maxPinLength?: number };
        };
        if (!cancelled) {
          if (json.ok && json.data) {
            setRoster(json.data.staff.filter((m) => m.hasPin));
            setMaxPinLength(Math.max(4, json.data.maxPinLength ?? 4));
          } else {
            setRosterError("Could not load staff list. Check your LAN connection.");
          }
        }
      } catch {
        if (!cancelled) {
          setRosterError("Cannot reach the POS server. Check your LAN connection.");
        }
      } finally {
        clearTimeout(timer);
        if (!cancelled) setRosterLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const person = useMemo(() => {
    if (!pickedId) return undefined;
    const fromRoster = roster.find((m) => m.id === pickedId);
    if (fromRoster) return fromRoster;
    if (rememberedMember && rememberedMember.id === pickedId) {
      return {
        id: rememberedMember.id,
        empId: rememberedMember.empId,
        name: rememberedMember.name,
        title: rememberedMember.title,
        photoUrl: rememberedMember.photoUrl,
        role: rememberedMember.role,
        workplaceStation: rememberedMember.workplaceStation,
        pinLength: rememberedMember.pinLength,
        hasPin: true,
      };
    }
    return undefined;
  }, [pickedId, roster, rememberedMember]);

  const length = person ? Math.max(4, person.pinLength) : maxPinLength;
  const minLength = explicitSelection && person ? Math.max(4, person.pinLength) : 4;

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const found = roster.filter((m) =>
      [m.name, m.title, m.workplaceStation, m.empId].some((v) => v.toLowerCase().includes(q)),
    );
    return CATEGORIES.map((c) => ({
      ...c,
      people: found
        .filter((m) => c.roles.includes(m.role))
        .sort(
          (a, b) =>
            c.roles.indexOf(a.role) - c.roles.indexOf(b.role) || a.name.localeCompare(b.name),
        ),
    })).filter((g) => g.people.length > 0);
  }, [roster, q]);

  const shake = useCallback((message: string) => {
    setError(message);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dots.current?.animate(
        [
          { transform: "translateX(0)" },
          { transform: "translateX(-9px)" },
          { transform: "translateX(8px)" },
          { transform: "translateX(-5px)" },
          { transform: "translateX(3px)" },
          { transform: "translateX(0)" },
        ],
        { duration: 380, easing: "ease-out" },
      );
    }
  }, []);

  const submit = useCallback(
    async (value: string) => {
      if (submitting || value.length < 4) return;
      setSubmitting(true);
      setError(null);
      setInfo(null);

      const res = await loginWithPin({
        pin: value,
        // Explicit row tap enforces strict single-member auth; locked till uses preferredMemberId so another staff member can still switch in
        memberId: explicitSelection && pickedId ? pickedId : undefined,
        preferredMemberId: !explicitSelection && pickedId ? pickedId : undefined,
      });

      setSubmitting(false);
      if (!res.ok) {
        shake(res.message);
      }
    },
    [submitting, explicitSelection, pickedId, shake],
  );

  const typeDigits = useCallback(
    (digits: string) => {
      if (submitting) return;
      const current = error ? "" : pin;
      setError(null);
      setInfo(null);
      setPin((current + digits).slice(0, length));
    },
    [submitting, error, pin, length],
  );

  const press = useCallback(
    (k: (typeof KEYS)[number]) => {
      if (submitting) return;
      if (k === "clear" || k === "del") {
        const current = error ? "" : pin;
        setError(null);
        setInfo(null);
        setPin(k === "clear" ? "" : current.slice(0, -1));
        return;
      }
      typeDigits(k);
    },
    [submitting, error, pin, typeDigits],
  );

  const login = useCallback(() => {
    if (pin.length >= minLength && !error && !submitting) {
      void submit(pin);
    }
  }, [pin, minLength, error, submitting, submit]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "Backspace") press("del");
      else if (e.key === "Escape") press("clear");
      else if (e.key === "Enter") login();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, login]);

  const [hhmm, ampm] = now ? timeText(now, s).split(" ") : ["", ""];
  const day = now
    ? `${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${now.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`
    : "";
  const place = branch.id === "all" ? s.name : branch.name;
  const [brandFirst, ...brandRest] = (s.name.trim() || "Spice Route").split(/\s+/);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Sign in to ${s.name}`}
      className="fixed inset-0 z-[100] overflow-hidden bg-[#1f150f] font-sans text-white"
    >
      {!roomFailed && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={ROOM}
          alt=""
          onError={() => setRoomFailed(true)}
          className="absolute inset-0 size-full object-cover object-[55%_50%] saturate-[.78]"
        />
      )}
      <div className="absolute inset-0 bg-[#120c08]/60 lg:bg-transparent lg:bg-[linear-gradient(to_right,rgba(18,12,8,0.9)_0%,rgba(18,12,8,0.82)_40%,rgba(18,12,8,0.25)_66%,rgba(18,12,8,0.12)_100%)]" />

      <div className="relative flex h-full">
        <aside className="hidden w-[min(500px,40vw)] shrink-0 flex-col py-10 pl-14 lg:flex [@media(max-height:760px)]:py-7">
          {Logo}

          <div className="mt-10 [@media(max-height:900px)]:mt-5">
            <p className="flex items-baseline gap-2 leading-none">
              <span className="text-[56px] font-light tracking-[-0.045em] tabular-nums [@media(max-height:900px)]:text-[44px]">
                {hhmm}
              </span>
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
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="-mr-1 grid size-6 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </label>
          </div>

          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-10 [mask-image:linear-gradient(to_bottom,black_calc(100%-48px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {groups.map((g) => (
              <section key={g.label} aria-label={g.label}>
                <h2 className="mt-4 mb-1 px-3 text-[13px] leading-5 text-white/55">{g.label}</h2>
                {g.people.map((m) => (
                  <PersonRow
                    key={m.id}
                    m={m}
                    picked={m.id === pickedId}
                    onSelect={() => {
                      if (pickedId === m.id && explicitSelection) {
                        setPickedId(null);
                        setExplicitSelection(false);
                      } else {
                        setPickedId(m.id);
                        setExplicitSelection(true);
                      }
                      setPin("");
                      setError(null);
                      setInfo(null);
                    }}
                  />
                ))}
              </section>
            ))}
            {!rosterLoading && rosterError && (
              <div className="px-2 py-4 text-[14px] text-white/80">
                <p>{rosterError}</p>
                <button
                  type="button"
                  onClick={() => void loadRoster()}
                  className="mt-3 rounded-full border border-white/25 bg-white/10 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-white/20"
                >
                  Retry
                </button>
              </div>
            )}
            {!rosterLoading && !rosterError && groups.length === 0 && (
              <p className="px-2 py-4 text-[14px] text-white/60">
                {q ? <>Nobody with access matches &ldquo;{query.trim()}&rdquo;.</> : "No active staff with a PIN yet."}
              </p>
            )}
          </div>
        </aside>

        <header className="absolute inset-x-6 top-6 flex items-center justify-between lg:hidden">
          {Logo}
          <span className="text-[15px] text-white/80 tabular-nums">{now ? timeText(now, s) : ""}</span>
        </header>

        <div className="flex flex-1 items-center justify-center px-4 pt-20 pb-6 lg:justify-end lg:p-0 lg:pr-16">
          <section className="w-full max-w-[400px] rounded-[24px] bg-white px-8 pt-8 pb-7 text-[#1c1917] shadow-[0_30px_80px_-24px_rgba(0,0,0,0.55)] dark:bg-card dark:text-foreground dark:ring-1 dark:ring-white/[0.08] [@media(max-height:820px)]:pt-6 [@media(max-height:820px)]:pb-5">
            <div className="flex flex-col items-center text-center">
              {person ? (
                <Avatar
                  name={person.name}
                  photoUrl={person.photoUrl}
                  className="size-16 bg-[#f4f2ef] text-[20px] text-[#57534e] dark:bg-muted dark:text-muted-foreground [@media(max-height:820px)]:size-14"
                />
              ) : (
                <span className="grid size-16 place-items-center rounded-full bg-[#f4f2ef] text-[#a8a29e] dark:bg-muted dark:text-muted-foreground [@media(max-height:820px)]:size-14">
                  <UserRound className="size-7 stroke-[1.6]" />
                </span>
              )}
              <h1 className="mt-3.5 text-[22px] font-semibold tracking-[-0.02em]">
                {person ? person.name : "Login"}
              </h1>
              <p className="mt-1 text-[14px] text-[#78716c] dark:text-muted-foreground">
                {person
                  ? `${person.title}${person.workplaceStation ? ` · ${person.workplaceStation}` : ""}`
                  : "Enter your PIN to sign in"}
              </p>
            </div>

            <div
              ref={dots}
              className="mt-7 flex justify-center gap-4 [@media(max-height:820px)]:mt-5"
              aria-live="polite"
              aria-label={`${pin.length} of ${length} digits entered`}
            >
              {Array.from({ length }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    "size-3.5 rounded-full transition-colors",
                    i < pin.length
                      ? error
                        ? "bg-[#dc2626] dark:bg-[#f87171]"
                        : "bg-[#1c1917] dark:bg-foreground"
                      : error
                        ? "border-[1.5px] border-[#f87171]"
                        : "border-[1.5px] border-[#d6d3d1] dark:border-white/25",
                  )}
                />
              ))}
            </div>
            <p
              role={error || rosterError ? "alert" : undefined}
              className={cn(
                "mt-2 min-h-4 text-center text-[13px] leading-4",
                error || rosterError
                  ? "text-[#dc2626] dark:text-[#f87171]"
                  : info
                    ? "text-[#57534e] dark:text-muted-foreground"
                    : "text-transparent",
              )}
            >
              {error ?? rosterError ?? info ?? "."}
            </p>
            {rosterError && !rosterLoading && (
              <div className="mt-2 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadRoster()}
                  className="rounded-full border border-[#d6d3d1] px-3.5 py-1 text-[12.5px] font-medium text-[#1c1917] hover:bg-[#f4f2ef] dark:border-white/20 dark:text-white dark:hover:bg-white/10"
                >
                  Retry loading staff
                </button>
              </div>
            )}

            <div className="mx-auto mt-3 grid w-fit grid-cols-3 gap-x-5 gap-y-3 [@media(max-height:820px)]:mt-2 [@media(max-height:820px)]:gap-y-2.5">
              {KEYS.map((k) => {
                const fn = k === "clear" || k === "del";
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={submitting}
                    onClick={() => press(k)}
                    aria-label={k === "del" ? "Delete last digit" : k === "clear" ? "Clear PIN" : k}
                    className={cn(
                      "grid size-[70px] place-items-center rounded-full transition-[background-color,transform] duration-100 active:scale-95 disabled:opacity-50 [@media(max-height:820px)]:size-[60px]",
                      fn
                        ? "text-[14.5px] font-medium text-[#78716c] hover:bg-[#f4f2ef] hover:text-[#1c1917] dark:text-muted-foreground dark:hover:bg-white/[0.06] dark:hover:text-foreground"
                        : "bg-[#f4f2ef] text-[26px] tabular-nums hover:bg-[#ebe7e3] dark:bg-white/[0.06] dark:hover:bg-white/[0.1]",
                    )}
                  >
                    {k === "del" ? <Delete className="size-[22px] stroke-[1.6]" /> : k === "clear" ? "Clear" : k}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={pin.length < minLength || !!error || submitting}
              onClick={login}
              className="mt-7 grid h-12 w-full place-items-center rounded-full bg-[#e2541b] text-[15px] font-semibold text-white transition-colors enabled:hover:bg-[#c94512] disabled:bg-[#e2541b]/40 dark:disabled:bg-[#e2541b]/30 dark:disabled:text-white/60 [@media(max-height:820px)]:mt-5"
            >
              {submitting ? "Signing in..." : "Login"}
            </button>

            <p className="mt-4 text-center text-[13.5px] text-[#78716c] dark:text-muted-foreground">
              {explicitSelection ? (
                <button
                  type="button"
                  onClick={() => {
                    setPickedId(null);
                    setExplicitSelection(false);
                    setPin("");
                    setError(null);
                  }}
                  className="font-medium text-[#1c1917] underline-offset-2 hover:underline dark:text-foreground"
                >
                  Sign in as someone else
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setInfo("Ask a manager to reset your PIN in Staff.");
                  }}
                  className="hover:text-[#1c1917] dark:hover:text-foreground"
                >
                  Forgot your PIN?{" "}
                  <span className="font-medium text-[#1c1917] underline-offset-2 hover:underline dark:text-foreground">
                    Ask a manager
                  </span>
                </button>
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
