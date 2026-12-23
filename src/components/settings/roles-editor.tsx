"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Bike, ChefHat, ChevronRight, CookingPot, DoorOpen, HandPlatter, Lock, Phone, ShieldCheck, UserPlus, Wallet, type LucideIcon } from "lucide-react";
import { toast } from "@/lib/toast";
import { ApiClientError } from "@/lib/api-client";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStaff } from "@/components/staff/staff-store";
import { Access, PERM_ICON } from "@/components/staff/member-panel";
import { EmpId, MemberAvatar, StatusPill } from "@/components/staff/staff-bits";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useSession } from "@/lib/session";
import { PERMS, statusOf, TEAM_OF_ROLE, TEAMS, type Member, type Perm, type RoleId, type TeamId } from "@/lib/staff-data";
import { phoneText } from "@/lib/use-settings";
import { cn } from "@/lib/utils";
import { LINE, LINK_ACTION, MUTED, Toggle } from "./settings-bits";

/** What each permission lets someone do, in one line. */
const PERM_HELP: Record<Perm, string> = {
  orders: "Ring up dine-in, takeaway and delivery orders.",
  discounts: "Give a discount, up to the limit set under Discounts.",
  voids: "Take items off an order that was already sent.",
  refunds: "Give money back on a paid bill.",
  drawer: "Open the cash drawer without a sale.",
  menu: "Add dishes, change prices, mark sold out.",
  reports: "See sales, expenses and staff reports.",
  staff: "Add people, change roles and reset PINs.",
  dayClose: "Count the cash and close the business day.",
};

const TEAM_HELP: Record<TeamId, string> = {
  front: "Managers, waiters and hosts on the floor",
  counter: "Cashiers at the till and takeaway counter",
  kitchen: "Chefs and kitchen staff on the KDS",
  delivery: "Riders taking orders out",
};

const teamLabel = (t: TeamId) => TEAMS.find((x) => x.id === t)?.label ?? t;
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
/* ------------------------------------------------------------ the card on Settings */

/** A category's name for the people in it. */
const plural = (id: RoleId, name: string) => (id === "kitchen" ? "Kitchen staff" : `${name}s`);

const ROLE_ICON: Record<RoleId, LucideIcon> = {
  manager: ShieldCheck,
  cashier: Wallet,
  waiter: HandPlatter,
  host: DoorOpen,
  "kitchen-lead": ChefHat,
  kitchen: CookingPot,
  rider: Bike,
};

/**
 * Settings › Staff & permissions › Roles: staff categories down the left (each role under its team,
 * with how many people are in it); the picked one shows its people and permissions on the right.
 */
export function RolesGroups() {
  const { roles, members } = useStaff();
  const [picked, setPicked] = useState<RoleId>("cashier");

  return (
    <section className={cn("border-t", LINE)}>
      <div className={cn("flex items-center gap-3 border-b px-5 py-3.5", LINE)}>
        <h3 className="flex-1 text-[11px] font-semibold tracking-[0.08em] text-[#78716c] uppercase dark:text-white/50">
          Staff categories · {people(members.length)}
        </h3>
        <Link href="/staff" className={LINK_ACTION}>
          Open Staff <ArrowUpRight className="size-3.5" />
        </Link>
      </div>

      <div className="grid min-h-[480px] md:grid-cols-[224px_minmax(0,1fr)]">
        {/* categories */}
        <nav aria-label="Staff categories" className={cn("border-b bg-[#fbf8f5] p-3 md:border-r md:border-b-0 dark:bg-white/[0.02]", LINE)}>
          {TEAMS.map((team) => {
            const inTeam = roles.filter((r) => TEAM_OF_ROLE[r.id] === team.id);
            if (!inTeam.length) return null;
            return (
              <div key={team.id} className="mb-2 last:mb-0">
                <p className="px-3 pt-2 pb-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-[#a8a29e] uppercase dark:text-white/55">{team.label}</p>
                <ul className="space-y-1">
                  {inTeam.map((r) => {
                    const Icon = ROLE_ICON[r.id];
                    const on = picked === r.id;
                    const n = members.filter((m) => m.role === r.id).length;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          aria-current={on ? "true" : undefined}
                          onClick={() => setPicked(r.id)}
                          className={cn(
                            "relative flex w-full items-center gap-3 rounded-[14px] px-3 py-2 text-left transition-colors",
                            on ? "bg-white shadow-[0_8px_22px_-16px_rgba(60,35,20,0.45)] ring-1 ring-[#efe9e4] dark:bg-white/[0.07] dark:shadow-none dark:ring-white/[0.07]" : "hover:bg-white/70 dark:hover:bg-white/[0.04]",
                          )}
                        >
                          {on && <span aria-hidden className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r-full bg-[#ea580c]" />}
                          <span className={cn("grid size-9 shrink-0 place-items-center rounded-[11px] transition-colors", on ? "bg-[#ea580c] text-white" : "text-[#ea580c] dark:text-[#fb923c]")}>
                            <Icon className="size-[18px]" strokeWidth={1.9} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-[13.5px]", on ? "font-semibold text-foreground" : "font-medium text-[#57534e] dark:text-white/70")}>{plural(r.id, r.name)}</span>
                            <span className="block text-[11.5px] font-semibold text-[#c2410c] dark:text-[#fdba74]">{n ? people(n) : "Nobody yet"}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>

        {/* the picked category */}
        <div className="min-w-0">
          <RoleEditor key={picked} roleId={picked} />
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ one role */

function RoleEditor({ roleId }: { roleId: RoleId }) {
  const session = useSession();
  const isManager = session?.member?.role === "manager";
  const { roles, members, roleOf, setRolePerm, saveAccess } = useStaff();
  const { now } = useDashboard();
  const role = roleOf(roleId)!;
  const [tab, setTab] = useState<"perms" | "people">("people");
  const [person, setPerson] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = members.filter((m) => m.role === roleId);
  const others = members.filter((m) => m.role !== roleId && m.active);
  const locked = roleId === "manager" || !isManager || busy;
  const team = TEAM_OF_ROLE[roleId];

  const picked = person ? members.find((m) => m.id === person) : undefined;
  if (picked) return <PersonView m={picked} now={now?.getTime() ?? 0} onBack={() => setPerson(null)} />;

  const flip = async (p: (typeof PERMS)[number], on: boolean) => {
    if (!isManager || busy) return;
    setBusy(true);
    try {
      await setRolePerm(roleId, p.id, on);
      toast.success(`${role.name}s ${on ? "can now" : "can no longer"} ${p.label.toLowerCase()}`, { description: list.length ? `Applies to ${people(list.length)} right away.` : undefined });
    } catch (err) {
      toast.error("Could not update role permission", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const moveIn = async (id: string) => {
    const m = members.find((x) => x.id === id);
    if (!m || !isManager || busy) return;
    const from = roleOf(m.role)?.name;
    setBusy(true);
    try {
      await saveAccess(m.id, { role: roleId, extra: [], revoked: [] });
      toast.success(`${m.name} is now a ${role.name}`, { description: `Moved from ${from} · ${teamLabel(team)}` });
    } catch (err) {
      toast.error("Could not change member role", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className={cn("flex flex-wrap items-end gap-4 border-b px-6 pt-5 pb-4", LINE)}>
        <div className="min-w-0 flex-1">
          <span className="inline-flex h-6 items-center rounded-full bg-[#fff1e8] px-2.5 text-[11.5px] font-semibold text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">{teamLabel(team)}</span>
          <h2 className="mt-2 text-[20px] font-semibold tracking-tight">{plural(role.id, role.name)}</h2>
          <p className={cn("text-[13px]", MUTED)}>
            {people(list.length)} · {role.perms.length} of {PERMS.length} permissions · {TEAM_HELP[team]}
          </p>
        </div>
        <div className="inline-flex rounded-full bg-[#f4f2ef] p-1 ring-1 ring-[#ece6e1] dark:bg-white/[0.06] dark:ring-white/10">
          {(
            [
              ["people", `Employees · ${list.length}`],
              ["perms", "Permissions"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn("h-8 rounded-full px-4 text-[12.5px] font-semibold transition-colors", tab === id ? "bg-white shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "perms" ? (
        <div className="flex-1">
          <ul className="divide-y divide-[#f1eeeb] dark:divide-white/[0.06]">
            {PERMS.map((p) => {
              const Icon = PERM_ICON[p.id];
              const on = role.perms.includes(p.id);
              return (
                <li key={p.id} className="flex items-center gap-3.5 px-6 py-3.5">
                  <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", on ? "bg-[#fff1e8] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]" : "bg-[#f4f2ef] text-[#a8a29e] dark:bg-white/[0.05]")}>
                    <Icon className="size-4" strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-semibold">{p.label}</span>
                    <span className={cn("block text-[12px] leading-snug", MUTED)}>{PERM_HELP[p.id]}</span>
                  </span>
                  <Toggle on={on} disabled={locked} onChange={(v) => flip(p, v)} label={`${role.name}: ${p.label}`} />
                </li>
              );
            })}
          </ul>
          <p className={cn("mx-6 my-4 flex gap-2 rounded-xl bg-[#faf8f5] px-3.5 py-3 text-[12.5px] leading-[18px] dark:bg-white/[0.03]", MUTED)}>
            <Lock className="mt-0.5 size-3.5 shrink-0 text-[#ea580c]" />
            {!isManager
              ? "Only managers can change role permissions."
              : roleId === "manager"
                ? "Managers always keep every permission, so nobody gets locked out of the till."
                : `Changes apply to everyone in the ${role.name} role at once. To change one person only, open them under People.`}
          </p>
        </div>
      ) : (
        <div className="flex-1">
          {list.length ? (
            <ul className="divide-y divide-[#f1eeeb] dark:divide-white/[0.06]">
              {list.map((m) => {
                const own = m.extra.length + m.revoked.length;
                return (
                  <li key={m.id}>
                    <button type="button" onClick={() => setPerson(m.id)} className="flex w-full items-center gap-3 px-6 py-3 text-left transition-colors hover:bg-[#faf8f5] dark:hover:bg-white/[0.03]">
                      <MemberAvatar name={m.name} photo={m.photo} className="size-10" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold">{m.name}</span>
                        <span className={cn("block truncate text-[12px]", MUTED)}>
                          {m.title} · {m.station}
                          {own ? ` · ${own} personal change${own > 1 ? "s" : ""}` : ""}
                        </span>
                      </span>
                      {now && <StatusPill member={m} status={statusOf(m, now.getTime())} now={now.getTime()} className="hidden sm:inline-flex" />}
                      <ChevronRight className="size-4 shrink-0 text-[#a8a29e]" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={cn("px-6 py-10 text-center text-[13px]", MUTED)}>Nobody has the {role.name} role yet.</p>
          )}

          {others.length > 0 && (
            <div className="border-t px-6 py-4">
              <p className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold">
                <UserPlus className="size-3.5" /> Give someone the {role.name} role
              </p>
              <Select value="" onValueChange={(v) => void moveIn(v)} disabled={!isManager || busy}>
                <SelectTrigger className="h-10! w-full rounded-full px-4" aria-label={`Move someone into ${role.name}`}>
                  <SelectValue placeholder="Pick a person from another role" />
                </SelectTrigger>
                <SelectContent className="max-h-80 rounded-xl">
                  {roles
                    .filter((r) => r.id !== roleId)
                    .map((r) => {
                      const inRole = others.filter((m) => m.role === r.id);
                      return inRole.length ? (
                        <SelectGroup key={r.id}>
                          <SelectLabel>{r.name}</SelectLabel>
                          {inRole.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name} · {m.title}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ) : null;
                    })}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ one person */

function Detail({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <p className={cn("text-[11.5px]", MUTED)}>{k}</p>
      <p className="mt-0.5 truncate text-[13.5px] font-semibold">{v}</p>
    </div>
  );
}

/** Who the person is, then their role and personal permissions (the same editor as on Staff). */
function PersonView({ m, now, onBack }: { m: Member; now: number; onBack: () => void }) {
  const { roleOf } = useStaff();
  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b px-6 pt-5 pb-5">
        <button type="button" onClick={onBack} className="-ml-1 inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[12.5px] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground">
          <ArrowLeft className="size-4" /> Back to {roleOf(m.role)?.name ?? "role"}
        </button>
        <div className="mt-3 flex items-center gap-3.5">
          <MemberAvatar name={m.name} photo={m.photo} className="size-14 text-[16px]" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[20px] font-semibold tracking-tight">{m.name}</h2>
            <p className="text-[13px]">
              {m.title} · {teamLabel(m.team)}
            </p>
          </div>
          {now > 0 && <StatusPill member={m} status={statusOf(m, now)} now={now} />}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3 rounded-2xl bg-[#faf8f5] px-4 py-3 dark:bg-white/[0.03]">
          <Detail k="Employee ID" v={<EmpId id={m.empId} className="h-auto bg-transparent px-0 text-[13.5px] font-semibold text-foreground dark:bg-transparent" />} />
          <Detail k="Station" v={m.station} />
          <Detail k="Joined" v={m.joined} />
          <Detail
            k="Mobile"
            v={
              m.phone ? (
                <a href={`tel:${m.phone.replace(/\s/g, "")}`} className="inline-flex items-center gap-1 hover:underline">
                  <Phone className="size-3" /> {phoneText(m.phone)}
                </a>
              ) : (
                <span className={MUTED}>Hidden</span>
              )
            }
          />
          <Detail k="Status" v={m.active ? "Active" : "Deactivated"} />
          <Detail k="POS PIN" v={m.pin ? "Set" : "Not set"} />
        </div>
      </div>
      <div className="flex-1 px-6 py-5">
        <Access key={`${m.id}-${m.role}-${m.extra.join()}-${m.revoked.join()}`} m={m} />
      </div>
    </div>
  );
}
