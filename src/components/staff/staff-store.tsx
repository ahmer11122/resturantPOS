"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import { uploadResizedImage } from "@/lib/image-resize";
import { refreshSession, useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import {
  nextEmpId as computeNextEmpId,
  SEED_ROLES,
  TEAM_OF_ROLE,
  type Member,
  type PastDay,
  type Perm,
  type Role,
  type RoleId,
  type TeamId,
} from "@/lib/staff-data";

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

interface ServerAttendancePunchDto {
  id: string;
  businessDate: string;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  clockIn: number | null;
  clockOut: number | null;
  breakStartedAt: number | null;
  breakMins: number;
  workedMins: number;
  status: "scheduled" | "clocked_in" | "on_break" | "clocked_out" | "off";
}

interface ServerStaffMemberDto {
  id: string;
  branchId: string;
  empId: string;
  name: string;
  title: string;
  photoUrl: string;
  role: RoleId;
  workplaceStation: string;
  kdsStation: "Kitchen" | "BBQ" | "Tandoor" | "Bar" | null;
  team: TeamId;
  hasPin: boolean;
  pinLength: number;
  active: boolean;
  joinedAt: number;
  todayPunch: ServerAttendancePunchDto | null;
  pastPunches: ServerAttendancePunchDto[];
  phone?: string;
  hourlyRate?: number;
  extraPerms?: Perm[];
  revokedPerms?: Perm[];
}

interface ServerStaffListResponse {
  branchId: string;
  businessDate: string;
  dayClosesAt: string;
  paidBreaks: boolean;
  canManageStaff: boolean;
  roles: Role[];
  staff: ServerStaffMemberDto[];
  nextEmpId?: string;
}

interface StaffState {
  members: Member[];
  roles: Role[];
  canManageStaff: boolean;
  roleOf: (id: RoleId) => Role | undefined;
  clockIn: (id: string) => Promise<void>;
  startBreak: (id: string) => Promise<void>;
  endBreak: (id: string) => Promise<void>;
  clockOut: (id: string) => Promise<void>;
  /** gives the member a fresh server-generated PIN and returns it once */
  resetPin: (id: string) => Promise<string>;
  /** sets a chosen PIN (pass currentPin for self-service change) */
  setPin: (id: string, pin: string, currentPin?: string) => Promise<void>;
  setActive: (id: string, active: boolean) => Promise<void>;
  saveAccess: (id: string, access: { role: RoleId; extra: Perm[]; revoked: Perm[] }) => Promise<void>;
  setRolePerm: (role: RoleId, perm: Perm, on: boolean) => Promise<void>;
  /** the employee ID the server will give the next person added */
  nextId: string;
  add: (m: NewMember) => Promise<Member>;
  update: (id: string, changes: Partial<NewMember>) => Promise<void>;
  setPhoto: (id: string, photo: string | undefined) => Promise<void>;
  /** soft-deletes the member on the server */
  remove: (id: string) => Promise<void>;
}

const Ctx = createContext<StaffState | null>(null);
const NOBODY: Member[] = [];
const DAY_MS = 86_400_000;

function dateToUtcMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function diffDays(later: string, earlier: string): number {
  return Math.round((dateToUtcMs(later) - dateToUtcMs(earlier)) / DAY_MS);
}

function minuteOfDay(epochMs: number): number {
  const d = new Date(epochMs);
  return d.getHours() * 60 + d.getMinutes();
}

function toUiPast(punch: ServerAttendancePunchDto, businessDate: string): PastDay | null {
  const ago = diffDays(businessDate, punch.businessDate);
  if (ago <= 0) return null;
  if (punch.clockIn === null) {
    return { ago, breakMins: punch.breakMins, workedMins: 0 };
  }
  return {
    ago,
    in: minuteOfDay(punch.clockIn),
    out: punch.clockOut !== null ? minuteOfDay(punch.clockOut) : undefined,
    breakMins: punch.breakMins,
    workedMins: punch.workedMins,
  };
}

function toUiMember(dto: ServerStaffMemberDto, businessDate: string): Member {
  const p = dto.todayPunch;
  const past: PastDay[] = (dto.pastPunches ?? [])
    .map((punch) => toUiPast(punch, businessDate))
    .filter((d): d is PastDay => d !== null)
    .sort((a, b) => a.ago - b.ago);

  return {
    id: dto.id,
    empId: dto.empId,
    photo: dto.photoUrl || undefined,
    name: dto.name,
    phone: dto.phone ?? "",
    title: dto.title,
    role: dto.role,
    station: dto.workplaceStation,
    team: dto.team,
    rate: dto.hourlyRate ?? 0,
    joined: new Date(dto.joinedAt).toLocaleDateString("en-GB", {
      month: "short",
      year: "numeric",
    }),
    // Never store or expose plaintext PINs in client state
    pin: dto.hasPin ? "•".repeat(dto.pinLength || 4) : null,
    active: dto.active,
    extra: dto.extraPerms ?? [],
    revoked: dto.revokedPerms ?? [],
    shift:
      p?.scheduledStart != null && p?.scheduledEnd != null
        ? { start: p.scheduledStart, end: p.scheduledEnd }
        : undefined,
    in: p?.clockIn ?? undefined,
    out: p?.clockOut ?? undefined,
    breakAt: p?.breakStartedAt ?? undefined,
    breakMins: p?.breakMins ?? 0,
    past,
  };
}

async function resolvePhotoUrl(photo: string | undefined): Promise<string> {
  if (!photo) return "";
  if (!photo.startsWith("data:image/")) return photo;
  try {
    return await uploadResizedImage(photo, { maxLongSide: 256, quality: 0.85 });
  } catch {
    return photo;
  }
}

export function StaffProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const enabled = Boolean(session && !session.locked);
  const hasStaffPerm = Boolean(session?.perms?.includes("staff"));
  const branchKey = session?.branchId ?? "default";
  const memberKey = session?.memberId ?? "anon";
  const scopeKey = hasStaffPerm ? "full" : "roster";

  const staffQuery = useQuery({
    queryKey: ["staff", branchKey, memberKey, scopeKey],
    queryFn: () => apiGet<ServerStaffListResponse>("/api/staff"),
    enabled,
    staleTime: 30_000,
  });

  const serverData = staffQuery.data;
  const members = useMemo(() => {
    if (!serverData) return NOBODY;
    return serverData.staff.map((dto) => toUiMember(dto, serverData.businessDate));
  }, [serverData]);

  const roles = useMemo(() => serverData?.roles ?? SEED_ROLES, [serverData]);
  const canManageStaff = Boolean(serverData?.canManageStaff ?? hasStaffPerm);

  const membersRef = useRef(members);
  const rolesRef = useRef(roles);
  const businessDateRef = useRef(serverData?.businessDate ?? "");
  useEffect(() => {
    membersRef.current = members;
    rolesRef.current = roles;
    businessDateRef.current = serverData?.businessDate ?? "";
  }, [members, roles, serverData?.businessDate]);

  const invalidateStaff = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["staff"] });
  }, [queryClient]);

  const punch = useCallback(
    async (id: string, action: "clock_in" | "break_start" | "break_end" | "clock_out") => {
      await apiPost(`/api/staff/${encodeURIComponent(id)}/punch`, { action });
      await invalidateStaff();
    },
    [invalidateStaff],
  );

  const clockIn = useCallback((id: string) => punch(id, "clock_in"), [punch]);
  const startBreak = useCallback((id: string) => punch(id, "break_start"), [punch]);
  const endBreak = useCallback((id: string) => punch(id, "break_end"), [punch]);
  const clockOut = useCallback((id: string) => punch(id, "clock_out"), [punch]);

  const resetPin = useCallback(
    async (id: string): Promise<string> => {
      const res = await apiPost<{ memberId: string; pin: string }>(
        `/api/staff/${encodeURIComponent(id)}/reset-pin`,
        {},
      );
      await invalidateStaff();
      return res.pin;
    },
    [invalidateStaff],
  );

  const setPin = useCallback(
    async (id: string, pin: string, currentPin?: string): Promise<void> => {
      await apiPost(`/api/staff/${encodeURIComponent(id)}/reset-pin`, {
        pin,
        ...(currentPin !== undefined ? { currentPin } : {}),
      });
      await invalidateStaff();
    },
    [invalidateStaff],
  );

  const setActive = useCallback(
    async (id: string, active: boolean): Promise<void> => {
      await apiPatch(`/api/staff/${encodeURIComponent(id)}`, { active });
      await invalidateStaff();
    },
    [invalidateStaff],
  );

  const saveAccess = useCallback<StaffState["saveAccess"]>(
    async (id, access) => {
      await apiPatch(`/api/staff/${encodeURIComponent(id)}`, {
        role: access.role,
        extraPerms: access.extra,
        revokedPerms: access.revoked,
      });
      await invalidateStaff();
      if (id === session?.memberId) {
        await refreshSession();
      }
    },
    [invalidateStaff, session?.memberId],
  );

  const setRolePerm = useCallback(
    async (role: RoleId, perm: Perm, on: boolean): Promise<void> => {
      if (role === "manager") return;
      const current = rolesRef.current.find((r) => r.id === role);
      const existingPerms = current?.perms ?? [];
      const nextPerms = on
        ? [...new Set([...existingPerms, perm])]
        : existingPerms.filter((p) => p !== perm);

      await apiPatch("/api/settings", {
        securityConfig: {
          rolePerms: {
            [role]: nextPerms,
          },
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
        refreshSession(),
      ]);
    },
    [queryClient],
  );

  const nextId = serverData?.nextEmpId ?? computeNextEmpId(members);

  const add = useCallback(
    async (n: NewMember): Promise<Member> => {
      const photoUrl = await resolvePhotoUrl(n.photo);
      const created = await apiPost<{
        member: ServerStaffMemberDto;
        generatedPin: string;
      }>("/api/staff", {
        name: n.name,
        phone: n.phone,
        title: n.title,
        role: n.role,
        workplaceStation: n.station,
        team: TEAM_OF_ROLE[n.role],
        hourlyRate: Math.round(n.rate),
        photoUrl,
        shift: n.shift ?? null,
      });
      await invalidateStaff();
      const bDate = businessDateRef.current || new Date().toISOString().slice(0, 10);
      return {
        ...toUiMember(created.member, bDate),
        // Expose generated PIN ONCE on this return value so MemberDialog toast shows it
        pin: created.generatedPin,
      };
    },
    [invalidateStaff],
  );

  const update = useCallback(
    async (id: string, changes: Partial<NewMember>): Promise<void> => {
      const existing = membersRef.current.find((m) => m.id === id);
      const payload: Record<string, unknown> = {};

      if (changes.name !== undefined) payload.name = changes.name;
      if (changes.phone !== undefined) payload.phone = changes.phone;
      if (changes.title !== undefined) payload.title = changes.title;
      if (changes.role !== undefined) {
        payload.role = changes.role;
        if (existing && changes.role !== existing.role) {
          payload.extraPerms = [];
          payload.revokedPerms = [];
        }
      }
      if (changes.station !== undefined) payload.workplaceStation = changes.station;
      if (changes.rate !== undefined) payload.hourlyRate = Math.round(changes.rate);
      if ("photo" in changes) {
        payload.photoUrl = await resolvePhotoUrl(changes.photo);
      }
      if ("shift" in changes) {
        payload.shift = changes.shift ?? null;
      }

      await apiPatch(`/api/staff/${encodeURIComponent(id)}`, payload);
      await invalidateStaff();
    },
    [invalidateStaff],
  );

  const setPhoto = useCallback(
    async (id: string, photo: string | undefined): Promise<void> => {
      try {
        const photoUrl = await resolvePhotoUrl(photo);
        await apiPatch(`/api/staff/${encodeURIComponent(id)}`, { photoUrl });
        await invalidateStaff();
      } catch (err) {
        toast.error("Could not update photo", {
          description: err instanceof ApiClientError ? err.message : "Please try again.",
        });
        throw err;
      }
    },
    [invalidateStaff],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      await apiDelete(`/api/staff/${encodeURIComponent(id)}`);
      await invalidateStaff();
    },
    [invalidateStaff],
  );

  const roleOf = useCallback((id: RoleId) => roles.find((r) => r.id === id), [roles]);

  const value = useMemo(
    () => ({
      members,
      roles,
      canManageStaff,
      roleOf,
      clockIn,
      startBreak,
      endBreak,
      clockOut,
      resetPin,
      setPin,
      setActive,
      saveAccess,
      setRolePerm,
      add,
      nextId,
      update,
      setPhoto,
      remove,
    }),
    [
      members,
      roles,
      canManageStaff,
      roleOf,
      clockIn,
      startBreak,
      endBreak,
      clockOut,
      resetPin,
      setPin,
      setActive,
      saveAccess,
      setRolePerm,
      add,
      nextId,
      update,
      setPhoto,
      remove,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStaff() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStaff must be used inside <StaffProvider>");
  return ctx;
}
