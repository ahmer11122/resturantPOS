"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { onStorageKey, readJson, writeJson } from "@/lib/persist";
import { DEMO_PIN, newPin, nextEmpId, seedMembers, SEED_ROLES, TEAM_OF_ROLE, type Member, type Perm, type Role, type RoleId } from "@/lib/staff-data";

export interface NewMember {
  name: string;
  phone: string;
  title: string;
  role: RoleId;
  station: string;
  rate: number;
  photo?: string;
  /** today's rostered shift */
  shift?: Member["shift"];
}

interface StaffState {
  members: Member[];
  roles: Role[];
  roleOf: (id: RoleId) => Role | undefined;
  clockIn: (id: string) => void;
  startBreak: (id: string) => void;
  endBreak: (id: string) => void;
  clockOut: (id: string) => void;
  /** gives the member a fresh PIN and returns it, so it can be told to them once */
  resetPin: (id: string) => string;
  /** the member chose their own PIN (Forgot PIN on the sign-in screen, after a manager approved it) */
  setPin: (id: string, pin: string) => void;
  setActive: (id: string, active: boolean) => void;
  saveAccess: (id: string, access: { role: RoleId; extra: Perm[]; revoked: Perm[] }) => void;
  setRolePerm: (role: RoleId, perm: Perm, on: boolean) => void;
  /** the employee ID the system will give the next person added */
  nextId: string;
  add: (m: NewMember) => Member;
  update: (id: string, changes: Partial<NewMember>) => void;
  setPhoto: (id: string, photo: string | undefined) => void;
  /** takes the member off the team for good */
  remove: (id: string) => void;
}

const Ctx = createContext<StaffState | null>(null);
const MIN = 60_000;

/* ---- kept in the browser (localStorage) until a backend stores it ----
   Only what a manager decides is saved: who is on the team, their details, role, personal
   permissions, PIN and active state, plus each role's permissions. Today's punches and the week's
   timecards are not: they come from the live demo shift, so they never go stale overnight. */
const KEY = "pos-staff";
const DURABLE = ["id", "empId", "photo", "name", "phone", "title", "role", "station", "team", "rate", "joined", "pin", "active", "extra", "revoked"] as const;
type Durable = Pick<Member, (typeof DURABLE)[number]>;
interface Saved {
  members: Durable[];
  /** seeded people who were deleted */
  removed: string[];
  retired: Pick<Member, "empId">[];
  roles: Role[];
}
/* Once per browser: PINs saved before every demo PIN became 1234 are switched to it, so the team can sign in.
   PINs chosen after that (Forgot PIN, Staff › reset PIN) are kept. */
const PIN_RESET_KEY = "pos-staff-pins-1234";
function resetSavedPins() {
  if (typeof window === "undefined" || readJson<boolean>(PIN_RESET_KEY)) return;
  const s = readJson<Saved>(KEY);
  if (s?.members) writeJson(KEY, { ...s, members: s.members.map((m) => ({ ...m, pin: DEMO_PIN })) });
  writeJson(PIN_RESET_KEY, true);
}

const durable = (m: Member) => Object.fromEntries(DURABLE.map((k) => [k, m[k]])) as Durable;
const saved = () => readJson<Saved>(KEY);

/** The demo team with the saved changes laid over it; people added here join with an empty timecard. */
function restore(team: Member[]): Member[] {
  resetSavedPins();
  const s = saved();
  if (!s?.members) return team;
  const byId = new Map(s.members.map((d) => [d.id, d]));
  const kept = team.filter((m) => !s.removed?.includes(m.id)).map((m) => (byId.has(m.id) ? { ...m, ...byId.get(m.id)! } : m));
  const added = s.members.filter((d) => !team.some((m) => m.id === d.id)).map((d): Member => ({ ...d, breakMins: 0, past: [] }));
  return [...kept, ...added];
}

/* The demo team is placed around the moment the app first runs in the browser (never on the server,
   where there is no "now" to place it around), once per page load. */
let seeded: Member[] | null = null;
let raw: Member[] | null = null;
const seed = () => (seeded ??= restore((raw ??= seedMembers(Date.now()))));
const NOBODY: Member[] = [];

export function StaffProvider({ children }: { children: ReactNode }) {
  const { now } = useDashboard();
  // null until the first change; until then the team is the seed (empty on the server)
  const [edited, setEdited] = useState<Member[] | null>(null);
  const members = edited ?? (now ? seed() : NOBODY);
  const setMembers = useCallback((fn: (l: Member[]) => Member[]) => setEdited((l) => fn(l ?? seed())), []);
  // IDs of deleted people, so a number is never handed to someone else
  const [retiredEdit, setRetiredEdit] = useState<Pick<Member, "empId">[] | null>(null);
  const retired = retiredEdit ?? (now ? (saved()?.retired ?? []) : []);
  const setRetired = useCallback((fn: (l: Pick<Member, "empId">[]) => Pick<Member, "empId">[]) => setRetiredEdit((l) => fn(l ?? saved()?.retired ?? [])), []);
  const [rolesEdit, setRolesEdit] = useState<Role[] | null>(null);
  // saved roles once in the browser; the defaults on the server, so both first renders match
  const roles = rolesEdit ?? (now ? (saved()?.roles ?? SEED_ROLES) : SEED_ROLES);
  const setRoles = useCallback((fn: (l: Role[]) => Role[]) => setRolesEdit((l) => fn(l ?? saved()?.roles ?? SEED_ROLES)), []);

  // save every change a manager makes (nothing is written until something is edited)
  useEffect(() => {
    if (!edited && !rolesEdit && !retiredEdit) return;
    const team = edited ?? seed();
    writeJson(KEY, {
      members: team.map(durable),
      removed: (raw ?? []).filter((m) => !team.some((x) => x.id === m.id)).map((m) => m.id),
      retired: retiredEdit ?? saved()?.retired ?? [],
      roles: rolesEdit ?? saved()?.roles ?? SEED_ROLES,
    } satisfies Saved);
  }, [edited, rolesEdit, retiredEdit]);

  // another tab changed the team: start again from what it saved
  useEffect(
    () =>
      onStorageKey(KEY, () => {
        seeded = raw ? restore(raw) : null;
        setEdited(null);
        setRolesEdit(null);
        setRetiredEdit(null);
      }),
    [],
  );

  const patch = useCallback((id: string, fn: (m: Member) => Partial<Member>) => setMembers((l) => l.map((m) => (m.id === id ? { ...m, ...fn(m) } : m))), [setMembers]);

  const clockIn = useCallback((id: string) => patch(id, () => ({ in: Date.now(), out: undefined, breakAt: undefined, breakMins: 0 })), [patch]);
  const startBreak = useCallback((id: string) => patch(id, () => ({ breakAt: Date.now() })), [patch]);
  const endBreak = useCallback(
    (id: string) => patch(id, (m) => ({ breakAt: undefined, breakMins: m.breakMins + (m.breakAt ? Math.round((Date.now() - m.breakAt) / MIN) : 0) })),
    [patch],
  );
  const clockOut = useCallback(
    (id: string) =>
      patch(id, (m) => {
        const now = Date.now();
        return { out: now, breakAt: undefined, breakMins: m.breakMins + (m.breakAt ? Math.round((now - m.breakAt) / MIN) : 0) };
      }),
    [patch],
  );

  const resetPin = useCallback(
    (id: string) => {
      const pin = newPin();
      patch(id, () => ({ pin }));
      return pin;
    },
    [patch],
  );

  const setPin = useCallback((id: string, pin: string) => patch(id, () => ({ pin })), [patch]);

  const setActive = useCallback(
    (id: string, active: boolean) =>
      patch(id, (m) => {
        // deactivating someone mid-shift clocks them out first
        if (!active && m.in && !m.out) {
          const now = Date.now();
          return { active, out: now, breakAt: undefined, breakMins: m.breakMins + (m.breakAt ? Math.round((now - m.breakAt) / MIN) : 0) };
        }
        return { active };
      }),
    [patch],
  );

  // a new role also moves the person into that role's team (kitchen, counter…)
  const saveAccess = useCallback<StaffState["saveAccess"]>((id, access) => patch(id, (m) => (access.role !== m.role ? { ...access, team: TEAM_OF_ROLE[access.role] } : access)), [patch]);

  const setRolePerm = useCallback(
    (role: RoleId, perm: Perm, on: boolean) =>
      setRoles((l) => l.map((r) => (r.id === role ? { ...r, perms: on ? [...new Set([...r.perms, perm])] : r.perms.filter((p) => p !== perm) } : r))),
    [setRoles],
  );

  // numbers only ever go up: past the highest in the team and any that were deleted
  const nextId = nextEmpId([...members, ...retired]);

  const add = useCallback(
    (n: NewMember) => {
      const member: Member = {
        ...n,
        id: `S-${Date.now().toString(36)}`,
        empId: nextId,
        team: TEAM_OF_ROLE[n.role],
        joined: new Date().toLocaleDateString("en-GB", { month: "short", year: "numeric" }),
        pin: newPin(),
        active: true,
        extra: [],
        revoked: [],
        breakMins: 0,
        past: [],
      };
      setMembers((l) => [...l, member]);
      return member;
    },
    [nextId, setMembers],
  );

  const remove = useCallback(
    (id: string) => {
      const gone = members.find((m) => m.id === id);
      if (!gone) return;
      setRetired((l) => [...l, { empId: gone.empId }]);
      setMembers((l) => l.filter((m) => m.id !== id));
    },
    [members, setMembers, setRetired],
  );

  const update = useCallback(
    (id: string, changes: Partial<NewMember>) =>
      patch(id, (m) =>
        // a new role brings its own team and access
        changes.role && changes.role !== m.role ? { ...changes, team: TEAM_OF_ROLE[changes.role], extra: [], revoked: [] } : changes,
      ),
    [patch],
  );

  const setPhoto = useCallback((id: string, photo: string | undefined) => patch(id, () => ({ photo })), [patch]);

  const roleOf = useCallback((id: RoleId) => roles.find((r) => r.id === id), [roles]);

  const value = useMemo(
    () => ({ members, roles, roleOf, clockIn, startBreak, endBreak, clockOut, resetPin, setPin, setActive, saveAccess, setRolePerm, add, nextId, update, setPhoto, remove }),
    [members, roles, roleOf, clockIn, startBreak, endBreak, clockOut, resetPin, setPin, setActive, saveAccess, setRolePerm, add, nextId, update, setPhoto, remove],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStaff() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStaff must be used inside <StaffProvider>");
  return ctx;
}
