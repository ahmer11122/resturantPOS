import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { GET as settingsGet, PATCH as settingsPatch } from "@/app/api/settings/route";
import { GET as staffGet, POST as staffPost } from "@/app/api/staff/route";
import {
  DELETE as staffMemberDelete,
  GET as staffMemberGet,
  PATCH as staffMemberPatch,
} from "@/app/api/staff/[id]/route";
import { POST as staffPunchPost } from "@/app/api/staff/[id]/punch/route";
import { POST as staffResetPinPost } from "@/app/api/staff/[id]/reset-pin/route";
import { GET as staffPayrollGet } from "@/app/api/staff/payroll/route";
import { newId } from "@/lib/id";
import { ALL_PERMS } from "@/lib/permissions";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { attendancePunches, settings, staffMembers } from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

let tmpDir: string;
let prevDbPath: string | undefined;

function lanReq(
  pathname: string,
  init: {
    method?: string;
    body?: unknown;
    cookie?: string;
    ip?: string;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.ip) headers.set("x-forwarded-for", init.ip);
  if (init.body !== undefined) headers.set("content-type", "application/json");

  return new NextRequest(`${LAN_ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in Set-Cookie: "${setCookie}"`);
  }
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

async function loginAs(memberId: string, pin: string, ip = "192.168.1.101"): Promise<string> {
  const res = await loginPost(
    lanReq("/api/auth/login", { method: "POST", body: { memberId, pin }, ip }),
    {},
  );
  expect(res.status).toBe(200);
  return extractSessionCookie(res);
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice10-"));
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  vi.useRealTimers();
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("SLICE-10 Staff Management, Server Attendance, Persisted RolesGroups & Payroll", () => {
  it("1. Enforces staff read privacy, full CRUD, non-reusable empId, and last-manager protection", async () => {
    const waiterCookie = await loginAs("S-03", "3333");
    const managerCookie = await loginAs("S-02", "1234");

    // Waiter GET /api/staff omits phone, hourlyRate, extraPerms, revokedPerms, pinHash
    const waiterListRes = await staffGet(lanReq("/api/staff", { cookie: waiterCookie }), {});
    expect(waiterListRes.status).toBe(200);
    const waiterRaw = await waiterListRes.text();
    expect(waiterRaw).not.toContain("pinHash");
    expect(waiterRaw).not.toContain("scrypt$");
    expect(waiterRaw).not.toContain("hourlyRate");
    expect(waiterRaw).not.toContain("extraPerms");
    expect(waiterRaw).not.toContain("revokedPerms");
    expect(waiterRaw).not.toContain("0300 4412908");

    const waiterList = JSON.parse(waiterRaw) as {
      data: { canManageStaff: boolean; staff: Array<Record<string, unknown>> };
    };
    expect(waiterList.data.canManageStaff).toBe(false);
    expect("phone" in waiterList.data.staff[0]!).toBe(false);
    expect("hourlyRate" in waiterList.data.staff[0]!).toBe(false);

    // Waiter GET /api/staff/S-02 also strips sensitive keys
    const waiterOneRes = await staffMemberGet(
      lanReq("/api/staff/S-02", { cookie: waiterCookie }),
      { params: Promise.resolve({ id: "S-02" }) },
    );
    expect(waiterOneRes.status).toBe(200);
    const waiterOne = (await waiterOneRes.json()) as {
      data: { member: Record<string, unknown> };
    };
    expect("phone" in waiterOne.data.member).toBe(false);
    expect("hourlyRate" in waiterOne.data.member).toBe(false);
    expect("extraPerms" in waiterOne.data.member).toBe(false);
    expect("revokedPerms" in waiterOne.data.member).toBe(false);

    // Waiter is blocked (403) on all staff mutations and payroll
    const blockedCreate = await staffPost(
      lanReq("/api/staff", {
        method: "POST",
        cookie: waiterCookie,
        body: { name: "Blocked User", title: "Waiter", role: "waiter", hourlyRate: 400 },
      }),
      {},
    );
    expect(blockedCreate.status).toBe(403);

    const blockedPatch = await staffMemberPatch(
      lanReq("/api/staff/S-05", {
        method: "PATCH",
        cookie: waiterCookie,
        body: { hourlyRate: 9999 },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(blockedPatch.status).toBe(403);

    const blockedDelete = await staffMemberDelete(
      lanReq("/api/staff/S-05", { method: "DELETE", cookie: waiterCookie }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(blockedDelete.status).toBe(403);

    const blockedReset = await staffResetPinPost(
      lanReq("/api/staff/S-05/reset-pin", { method: "POST", cookie: waiterCookie, body: {} }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(blockedReset.status).toBe(403);

    const blockedPayroll = await staffPayrollGet(
      lanReq("/api/staff/payroll", { cookie: waiterCookie }),
      {},
    );
    expect(blockedPayroll.status).toBe(403);

    // Manager receives full sensitive fields (still zero pinHash)
    const mgrListRes = await staffGet(lanReq("/api/staff", { cookie: managerCookie }), {});
    expect(mgrListRes.status).toBe(200);
    const mgrRaw = await mgrListRes.text();
    expect(mgrRaw).not.toContain("pinHash");
    expect(mgrRaw).not.toContain("scrypt$");
    const mgrList = JSON.parse(mgrRaw) as {
      data: { canManageStaff: boolean; nextEmpId: string; staff: Array<Record<string, unknown>> };
    };
    expect(mgrList.data.canManageStaff).toBe(true);
    expect(mgrList.data.nextEmpId).toBe("SR-1016");
    const mgrFaisal = mgrList.data.staff.find((s) => s.id === "S-02")!;
    expect(mgrFaisal.phone).toBe("0300 4412908");
    expect(mgrFaisal.hourlyRate).toBe(900);

    // Manager creates a new member -> gets SR-1016 + generated scrypt PIN that logs in cleanly
    const now = Date.now();
    const createRes = await staffPost(
      lanReq("/api/staff", {
        method: "POST",
        cookie: managerCookie,
        body: {
          name: "Hira Nawaz",
          phone: "0301 5556677",
          title: "Waiter",
          role: "waiter",
          workplaceStation: "Rooftop",
          hourlyRate: 420,
          shift: { start: now, end: now + 8 * 3_600_000 },
        },
      }),
      {},
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { member: { id: string; empId: string; hourlyRate: number }; generatedPin: string };
    };
    expect(created.data.member.empId).toBe("SR-1016");
    expect(created.data.generatedPin).toMatch(/^\d{4}$/);

    // New member can log in with the generated PIN
    await loginAs(created.data.member.id, created.data.generatedPin);

    // Update member details and clear shift
    const updateRes = await staffMemberPatch(
      lanReq(`/api/staff/${created.data.member.id}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { title: "Senior Waiter", hourlyRate: 460, shift: null },
      }),
      { params: Promise.resolve({ id: created.data.member.id }) },
    );
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as {
      data: { member: { title: string; hourlyRate: number; todayPunch: { status: string } | null } };
    };
    expect(updated.data.member.title).toBe("Senior Waiter");
    expect(updated.data.member.hourlyRate).toBe(460);
    expect(updated.data.member.todayPunch?.status).toBe("off");

    // Soft-delete member; next created member must get SR-1017 (never reuse SR-1016)
    const delRes = await staffMemberDelete(
      lanReq(`/api/staff/${created.data.member.id}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: created.data.member.id }) },
    );
    expect(delRes.status).toBe(200);

    const create2Res = await staffPost(
      lanReq("/api/staff", {
        method: "POST",
        cookie: managerCookie,
        body: {
          name: "Tariq Mehmood",
          title: "Cook",
          role: "kitchen",
          workplaceStation: "BBQ",
          hourlyRate: 530,
        },
      }),
      {},
    );
    expect(create2Res.status).toBe(201);
    const created2 = (await create2Res.json()) as {
      data: { member: { empId: string; kdsStation: string | null } };
    };
    expect(created2.data.member.empId).toBe("SR-1017");
    expect(created2.data.member.kdsStation).toBe("BBQ");

    // Sole active manager cannot be deleted or deactivated
    const delSelf = await staffMemberDelete(
      lanReq("/api/staff/S-02", { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: "S-02" }) },
    );
    expect(delSelf.status).toBe(409);

    const deactivateMgr = await staffMemberPatch(
      lanReq("/api/staff/S-02", {
        method: "PATCH",
        cookie: managerCookie,
        body: { active: false },
      }),
      { params: Promise.resolve({ id: "S-02" }) },
    );
    expect(deactivateMgr.status).toBe(409);
    const deactivateErr = (await deactivateMgr.json()) as { error: { code: string } };
    expect(deactivateErr.error.code).toBe("LAST_MANAGER_REQUIRED");
  });

  it("2. Revokes sessions immediately on PIN reset and deactivate, and supports self-service PIN change", async () => {
    const managerCookie = await loginAs("S-02", "1234", "192.168.1.10");

    // Cashier logs in on two tablets and clocks in
    const cashierTab1 = await loginAs("S-05", "2222", "192.168.1.11");
    const cashierTab2 = await loginAs("S-05", "2222", "192.168.1.12");

    const punchInRes = await staffPunchPost(
      lanReq("/api/staff/S-05/punch", {
        method: "POST",
        cookie: cashierTab1,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(punchInRes.status).toBe(200);

    // Manager resets Cashier's PIN -> BOTH sessions revoked immediately
    const resetRes = await staffResetPinPost(
      lanReq("/api/staff/S-05/reset-pin", {
        method: "POST",
        cookie: managerCookie,
        body: {},
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as {
      data: { pin: string; sessionsRevoked: number; selfChanged: boolean };
    };
    expect(resetJson.data.pin).toMatch(/^\d{4}$/);
    expect(resetJson.data.sessionsRevoked).toBe(2);
    expect(resetJson.data.selfChanged).toBe(false);

    expect((await meGet(lanReq("/api/auth/me", { cookie: cashierTab1 }), {})).status).toBe(401);
    expect((await meGet(lanReq("/api/auth/me", { cookie: cashierTab2 }), {})).status).toBe(401);

    // Old PIN fails; new PIN succeeds
    const oldLogin = await loginPost(
      lanReq("/api/auth/login", { method: "POST", body: { memberId: "S-05", pin: "2222" } }),
      {},
    );
    expect(oldLogin.status).toBe(401);

    const newPin = resetJson.data.pin;
    const newTab1 = await loginAs("S-05", newPin, "192.168.1.21");
    const newTab2 = await loginAs("S-05", newPin, "192.168.1.22");

    // Self-service PIN change: wrong currentPin -> 401; same PIN -> 400; valid -> keeps current session, revokes other
    const wrongCurrent = await staffResetPinPost(
      lanReq("/api/staff/S-05/reset-pin", {
        method: "POST",
        cookie: newTab1,
        body: { currentPin: "0000", pin: "8421" },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(wrongCurrent.status).toBe(401);

    const samePin = await staffResetPinPost(
      lanReq("/api/staff/S-05/reset-pin", {
        method: "POST",
        cookie: newTab1,
        body: { currentPin: newPin, pin: newPin },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(samePin.status).toBe(400);

    const selfChange = await staffResetPinPost(
      lanReq("/api/staff/S-05/reset-pin", {
        method: "POST",
        cookie: newTab1,
        body: { currentPin: newPin, pin: "8421" },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(selfChange.status).toBe(200);
    const selfJson = (await selfChange.json()) as {
      data: { selfChanged: boolean; sessionsRevoked: number; pin?: string };
    };
    expect(selfJson.data.selfChanged).toBe(true);
    expect(selfJson.data.sessionsRevoked).toBe(1);
    expect(selfJson.data.pin).toBeUndefined();

    // Current session stays alive; other tablet session was revoked
    expect((await meGet(lanReq("/api/auth/me", { cookie: newTab1 }), {})).status).toBe(200);
    expect((await meGet(lanReq("/api/auth/me", { cookie: newTab2 }), {})).status).toBe(401);

    // Manager deactivates Cashier -> revokes session immediately AND auto-clocks out open punch
    const deactivateRes = await staffMemberPatch(
      lanReq("/api/staff/S-05", {
        method: "PATCH",
        cookie: managerCookie,
        body: { active: false },
      }),
      { params: Promise.resolve({ id: "S-05" }) },
    );
    expect(deactivateRes.status).toBe(200);
    const deactivateJson = (await deactivateRes.json()) as {
      data: { sessionsRevoked: number; member: { active: boolean } };
    };
    expect(deactivateJson.data.member.active).toBe(false);
    expect(deactivateJson.data.sessionsRevoked).toBe(1);

    expect((await meGet(lanReq("/api/auth/me", { cookie: newTab1 }), {})).status).toBe(401);

    const openPunches = getDb()
      .select()
      .from(attendancePunches)
      .where(eq(attendancePunches.memberId, "S-05"))
      .all();
    expect(openPunches.length).toBe(1);
    expect(openPunches[0]!.clockOut).not.toBeNull();
    expect(openPunches[0]!.status).toBe("clocked_out");

    const loginInactive = await loginPost(
      lanReq("/api/auth/login", { method: "POST", body: { memberId: "S-05", pin: "8421" } }),
      {},
    );
    expect(loginInactive.status).toBe(401);
  });

  it("3. Persists 7-role x 9-perm RolesGroups changes in DB and locks manager role", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const cashierCookie = await loginAs("S-05", "2222");

    // Attempt to strip a permission from manager -> 400 MANAGER_ROLE_LOCKED
    const stripMgr = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          securityConfig: {
            rolePerms: {
              manager: ALL_PERMS.filter((p) => p !== "staff"),
            },
          },
        },
      }),
      {},
    );
    expect(stripMgr.status).toBe(400);
    expect(((await stripMgr.json()) as { error: { code: string } }).error.code).toBe(
      "MANAGER_ROLE_LOCKED",
    );

    // Grant "voids" to cashier
    const grantRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          securityConfig: {
            rolePerms: {
              cashier: ["orders", "discounts", "dayClose", "voids"],
            },
          },
        },
      }),
      {},
    );
    expect(grantRes.status).toBe(200);

    // Reflected immediately in settings, GET /api/staff roles, and Cashier's live /api/auth/me perms
    const staffRes = await staffGet(lanReq("/api/staff", { cookie: managerCookie }), {});
    const staffJson = (await staffRes.json()) as {
      data: { roles: Array<{ id: string; perms: string[] }> };
    };
    const cashierRole = staffJson.data.roles.find((r) => r.id === "cashier")!;
    expect(cashierRole.perms).toContain("voids");

    const meWithVoid = (await (
      await meGet(lanReq("/api/auth/me", { cookie: cashierCookie }), {})
    ).json()) as { data: { perms: string[] } };
    expect(meWithVoid.data.perms).toContain("voids");

    // Revoke "voids" back -> disappears immediately
    const revokeRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          securityConfig: {
            rolePerms: {
              cashier: ["orders", "discounts", "dayClose"],
            },
          },
        },
      }),
      {},
    );
    expect(revokeRes.status).toBe(200);

    const meWithoutVoid = (await (
      await meGet(lanReq("/api/auth/me", { cookie: cashierCookie }), {})
    ).json()) as { data: { perms: string[] } };
    expect(meWithoutVoid.data.perms).not.toContain("voids");

    const storedSettings = (await (
      await settingsGet(lanReq("/api/settings", { cookie: managerCookie }), {})
    ).json()) as { data: { securityConfig: { rolePerms: Record<string, string[]> } } };
    expect(storedSettings.data.securityConfig.rolePerms.cashier).not.toContain("voids");
    expect(storedSettings.data.securityConfig.rolePerms.manager.length).toBe(ALL_PERMS.length);
  });

  it("4. Tracks server-timestamped attendance punches using 4 AM Asia/Karachi business date and spillover close", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    // 2026-12-20 22:00 PKT (17:00 UTC)
    vi.setSystemTime(new Date("2026-12-20T17:00:00Z"));
    const cookCookie = await loginAs("S-01", "5555");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter cannot punch a coworker
    const forbidPunch = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: waiterCookie,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(forbidPunch.status).toBe(403);

    // Clock in at 22:00 PKT -> businessDate "2026-12-20"
    const inRes = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(inRes.status).toBe(200);
    const inJson = (await inRes.json()) as {
      data: { businessDate: string; punch: { status: string } };
    };
    expect(inJson.data.businessDate).toBe("2026-12-20");
    expect(inJson.data.punch.status).toBe("clocked_in");

    // Duplicate clock-in rejected
    const dupIn = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(dupIn.status).toBe(409);

    // 2026-12-21 02:30 PKT (21:30 UTC) -> still businessDate "2026-12-20"
    vi.setSystemTime(new Date("2026-12-20T21:30:00Z"));
    const brkStart = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "break_start" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(brkStart.status).toBe(200);

    // 2026-12-21 03:00 PKT (22:00 UTC) -> 30 min break ends
    vi.setSystemTime(new Date("2026-12-20T22:00:00Z"));
    const brkEnd = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "break_end" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(brkEnd.status).toBe(200);

    // 2026-12-21 03:30 PKT (22:30 UTC) -> clock out: 5h30m gross - 30m break = 300m
    vi.setSystemTime(new Date("2026-12-20T22:30:00Z"));
    const outRes = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "clock_out" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(outRes.status).toBe(200);
    const outJson = (await outRes.json()) as {
      data: { businessDate: string; punch: { breakMins: number; workedMins: number; status: string } };
    };
    expect(outJson.data.businessDate).toBe("2026-12-20");
    expect(outJson.data.punch.breakMins).toBe(30);
    expect(outJson.data.punch.workedMins).toBe(300);
    expect(outJson.data.punch.status).toBe("clocked_out");

    // 2026-12-21 04:05 PKT (23:05 UTC) -> new businessDate "2026-12-21"
    vi.setSystemTime(new Date("2026-12-20T23:05:00Z"));
    const nextDayIn = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(nextDayIn.status).toBe(200);
    expect(((await nextDayIn.json()) as { data: { businessDate: string } }).data.businessDate).toBe(
      "2026-12-21",
    );

    // Close 2026-12-21 shift so spillover test starts clean
    await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: cookCookie,
        body: { action: "clock_out" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );

    // Post-4AM spillover: clock in 2026-12-22 23:00 PKT, break 03:45 PKT, clock out 04:15 PKT
    vi.setSystemTime(new Date("2026-12-22T18:00:00Z"));
    const spilloverCookCookie = await loginAs("S-01", "5555");
    await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: spilloverCookCookie,
        body: { action: "clock_in" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    vi.setSystemTime(new Date("2026-12-22T22:45:00Z"));
    await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: spilloverCookCookie,
        body: { action: "break_start" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    vi.setSystemTime(new Date("2026-12-22T23:15:00Z"));
    const spillOut = await staffPunchPost(
      lanReq("/api/staff/S-01/punch", {
        method: "POST",
        cookie: spilloverCookCookie,
        body: { action: "clock_out" },
      }),
      { params: Promise.resolve({ id: "S-01" }) },
    );
    expect(spillOut.status).toBe(200);
    const spillJson = (await spillOut.json()) as {
      data: { businessDate: string; punch: { breakMins: number; workedMins: number; status: string } };
    };
    expect(spillJson.data.businessDate).toBe("2026-12-22");
    expect(spillJson.data.punch.breakMins).toBe(30);
    expect(spillJson.data.punch.workedMins).toBe(285);
    expect(spillJson.data.punch.status).toBe("clocked_out");
  });

  it("5. Calculates 48h regular + 1.5x overtime payroll, honors paidBreaks, and exports XLSX/CSV", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const db = getDb();

    // Seed 5 days (Mon-Fri 2026-12-14..2026-12-18) for Waiter S-03 (Rs 400/hr):
    // 10h 30m gross - 30m break = 10h net/day -> 50h/wk (48h reg + 2h OT @ 1.5x)
    const dates = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];
    const nowMs = Date.now();
    for (const date of dates) {
      const startMs = Date.parse(`${date}T05:00:00Z`); // 10:00 PKT
      const endMs = startMs + 630 * 60_000; // 20:30 PKT (10h 30m gross)
      db.insert(attendancePunches)
        .values({
          id: newId(),
          branchId: DEFAULT_BRANCH_ID,
          memberId: "S-03",
          businessDate: date,
          scheduledStart: startMs,
          scheduledEnd: endMs,
          clockIn: startMs,
          clockOut: endMs,
          breakStartedAt: null,
          breakMins: 30,
          status: "clocked_out",
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();
    }

    // Verify unpaid breaks payroll (default)
    const jsonRes = await staffPayrollGet(
      lanReq("/api/staff/payroll?from=2026-12-14&to=2026-12-20&format=json", {
        cookie: managerCookie,
      }),
      {},
    );
    expect(jsonRes.status).toBe(200);
    const report = (await jsonRes.json()) as {
      data: {
        paidBreaks: boolean;
        rows: Array<{
          memberId: string;
          regularMins: number;
          overtimeMins: number;
          regularPay: number;
          overtimePay: number;
          grossPay: number;
        }>;
      };
    };
    expect(report.data.paidBreaks).toBe(false);
    const ayesha = report.data.rows.find((r) => r.memberId === "S-03")!;
    expect(ayesha.regularMins).toBe(2880);
    expect(ayesha.overtimeMins).toBe(120);
    expect(ayesha.regularPay).toBe(19200);
    expect(ayesha.overtimePay).toBe(1200);
    expect(ayesha.grossPay).toBe(20400);

    // Toggle prefs.paidBreaks = true -> 5 * 630 = 3150m (48h reg + 4.5h OT)
    const patchPrefs = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: { prefs: { paidBreaks: true } },
      }),
      {},
    );
    expect(patchPrefs.status).toBe(200);

    const paidBreakRes = await staffPayrollGet(
      lanReq("/api/staff/payroll?from=2026-12-14&to=2026-12-20", { cookie: managerCookie }),
      {},
    );
    const paidReport = (await paidBreakRes.json()) as {
      data: { paidBreaks: boolean; rows: Array<{ memberId: string; regularMins: number; overtimeMins: number }> };
    };
    expect(paidReport.data.paidBreaks).toBe(true);
    const ayeshaPaid = paidReport.data.rows.find((r) => r.memberId === "S-03")!;
    expect(ayeshaPaid.regularMins).toBe(2880);
    expect(ayeshaPaid.overtimeMins).toBe(270);

    // Verify XLSX download (valid ZIP header PK\x03\x04 containing xl/worksheets/sheet1.xml)
    const xlsxRes = await staffPayrollGet(
      lanReq("/api/staff/payroll?from=2026-12-14&to=2026-12-20&format=xlsx", {
        cookie: managerCookie,
      }),
      {},
    );
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(xlsxRes.headers.get("content-disposition")).toContain(
      'filename="payroll-2026-12-14-to-2026-12-20.xlsx"',
    );
    const bytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(bytes[0]).toBe(0x50); // P
    expect(bytes[1]).toBe(0x4b); // K
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const zipText = Buffer.from(bytes).toString("latin1");
    expect(zipText).toContain("xl/worksheets/sheet1.xml");
    expect(zipText).toContain("Ayesha Rauf");

    // Verify CSV download
    const csvRes = await staffPayrollGet(
      lanReq("/api/staff/payroll?from=2026-12-14&to=2026-12-20&format=csv", {
        cookie: managerCookie,
      }),
      {},
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("SR-1007,Ayesha Rauf,Waiter,Waiter,5,400");

    // Confirm S-03 still exists in settings-scoped DB cleanly
    expect(
      db.select().from(settings).where(eq(settings.branchId, DEFAULT_BRANCH_ID)).get(),
    ).toBeDefined();
    expect(db.select().from(staffMembers).where(eq(staffMembers.id, "S-03")).get()).toBeDefined();
  });
});
