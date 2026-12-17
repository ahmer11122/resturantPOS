import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approvePost } from "@/app/api/auth/approve/route";
import { POST as lockPost } from "@/app/api/auth/lock/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { GET as staffListGet } from "@/app/api/auth/staff-list/route";
import { GET as staffDirectoryGet } from "@/app/api/staff/directory/route";
import { DEFAULT_ROLE_PERMS, effectivePerms } from "@/lib/permissions";
import {
  assertBranchScope,
  consumeApprovalToken,
  requireAuth,
  requirePerm,
} from "@/server/auth/guard";
import { hashPin, hashToken, verifyPin } from "@/server/auth/password";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { revokeMemberSessions, SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { approvalTokens, auditLogs, staffMembers } from "@/server/db/schema";
import { DEFAULT_BRANCH_ID, seedAll } from "@/server/db/seed";
import { ApiError } from "@/server/http";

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
    origin?: string | null;
    secFetchSite?: string;
  } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  if (init.origin !== null) {
    headers.set("origin", init.origin ?? LAN_ORIGIN);
  }
  if (init.secFetchSite) {
    headers.set("sec-fetch-site", init.secFetchSite);
  }
  if (init.cookie) {
    headers.set("cookie", init.cookie);
  }
  if (init.ip) {
    headers.set("x-forwarded-for", init.ip);
  }
  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
  }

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
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in Set-Cookie header: "${setCookie}"`);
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice02-"));
  process.env.DB_PATH = path.join(tmpDir, "pos.db");
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("SLICE-02 Auth, Async scrypt, 7x9 RBAC, Scoped Approvals & Staff Directory", () => {
  it("1. Async scrypt hashes and verifies PINs cleanly without leaking plaintext", async () => {
    const hashA = await hashPin("1234");
    const hashB = await hashPin("1234");

    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(hashA).not.toBe(hashB); // unique random salt per hash
    expect(hashA).not.toContain("1234");

    expect(await verifyPin("1234", hashA)).toBe(true);
    expect(await verifyPin("1235", hashA)).toBe(false);
    expect(await verifyPin("1234", "corrupted-hash")).toBe(false);
    expect(await verifyPin("1234", null)).toBe(false);
  });

  it("2. Per-member PIN lockout (5/5m -> 120s) does not block another staff member on the same IP", async () => {
    const sharedIp = "192.168.1.77";

    // 5 failed attempts for Cashier Usman (S-05)
    for (let i = 0; i < 5; i++) {
      const res = await loginPost(
        lanReq("/api/auth/login", {
          method: "POST",
          body: { memberId: "S-05", pin: "9999" },
          ip: sharedIp,
        }),
        {},
      );
      expect(res.status).toBe(401);
    }

    // 6th attempt for S-05 is locked out with 429 RATE_LIMITED + Retry-After
    const lockedRes = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        body: { memberId: "S-05", pin: "2222" },
        ip: sharedIp,
      }),
      {},
    );
    expect(lockedRes.status).toBe(429);
    expect(Number(lockedRes.headers.get("retry-after"))).toBeGreaterThan(0);
    const lockedJson = (await lockedRes.json()) as { ok: false; error: { code: string } };
    expect(lockedJson.error.code).toBe("RATE_LIMITED");

    // Meanwhile Manager Faisal (S-02) on the EXACT SAME IP can still log in cleanly
    const managerRes = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        body: { memberId: "S-02", pin: "1234" },
        ip: sharedIp,
      }),
      {},
    );
    expect(managerRes.status).toBe(200);
  });

  it("3. Exact 7x9 RBAC effectivePerms, login/me/lock/logout lifecycle, and immediate revocation", async () => {
    // Waiter Ayesha (S-03) has base waiter=[orders] + extra=[discounts]
    const waiterPerms = effectivePerms("waiter", DEFAULT_ROLE_PERMS, ["discounts"], []);
    expect([...waiterPerms].sort()).toEqual(["discounts", "orders"]);

    // Revoking overrides role grants
    const restrictedCashier = effectivePerms("cashier", DEFAULT_ROLE_PERMS, ["voids"], ["discounts"]);
    expect(restrictedCashier.has("discounts")).toBe(false);
    expect(restrictedCashier.has("voids")).toBe(true);
    expect(restrictedCashier.has("dayClose")).toBe(true);

    // Login as Ayesha (S-03) via PIN-only login
    const loginRes = await loginPost(
      lanReq("/api/auth/login", { method: "POST", body: { pin: "3333" } }),
      {},
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(setCookie).toContain("Max-Age=43200");

    const loginJson = (await loginRes.json()) as {
      ok: true;
      data: {
        session: { memberId: string; locked: boolean };
        member: Record<string, unknown>;
        perms: string[];
      };
    };
    expect(loginJson.data.session.memberId).toBe("S-03");
    expect(loginJson.data.perms.sort()).toEqual(["discounts", "orders"]);
    // Zero sensitive leakage
    expect(loginJson.data.member.pinHash).toBeUndefined();
    expect(loginJson.data.member.phone).toBeUndefined();
    expect(loginJson.data.member.hourlyRate).toBeUndefined();

    const cookie = extractSessionCookie(loginRes);

    // /api/auth/me returns unlocked session
    const meRes = await meGet(lanReq("/api/auth/me", { cookie }), {});
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as { ok: true; data: { session: { locked: boolean } } };
    expect(meJson.data.session.locked).toBe(false);

    // requirePerm & assertBranchScope guards
    const auth = requireAuth(lanReq("/api/test", { cookie }), getDb());
    expect(() => requirePerm(auth, "orders")).not.toThrow();
    expect(() => requirePerm(auth, "refunds")).toThrow(ApiError);
    expect(() => assertBranchScope(auth, DEFAULT_BRANCH_ID)).not.toThrow();
    expect(() => assertBranchScope(auth, "other-branch")).toThrow(ApiError);

    // Lock session -> /api/auth/me still returns locked=true, but protected endpoints reject 401 SESSION_LOCKED
    const lockRes = await lockPost(lanReq("/api/auth/lock", { method: "POST", cookie }), {});
    expect(lockRes.status).toBe(200);

    const meLockedRes = await meGet(lanReq("/api/auth/me", { cookie }), {});
    expect(meLockedRes.status).toBe(200);
    expect(((await meLockedRes.json()) as { data: { session: { locked: boolean } } }).data.session.locked).toBe(
      true,
    );

    const dirWhenLocked = await staffDirectoryGet(lanReq("/api/staff/directory", { cookie }), {});
    expect(dirWhenLocked.status).toBe(401);

    // Logout deletes session and clears cookie
    const logoutRes = await logoutPost(lanReq("/api/auth/logout", { method: "POST", cookie }), {});
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

    const meAfterLogout = await meGet(lanReq("/api/auth/me", { cookie }), {});
    expect(meAfterLogout.status).toBe(401);

    // Immediate revocation when deactivating staff or revoking sessions
    const freshCookie = await loginAs("S-05", "2222");
    expect(revokeMemberSessions(getDb(), "S-05")).toBe(1);
    const meAfterRevoke = await meGet(lanReq("/api/auth/me", { cookie: freshCookie }), {});
    expect(meAfterRevoke.status).toBe(401);

    // Deactivating staff invalidates existing sessions immediately
    const activeCookie = await loginAs("S-05", "2222");
    getDb().update(staffMembers).set({ active: 0 }).where(eq(staffMembers.id, "S-05")).run();
    const meAfterDeactivate = await meGet(lanReq("/api/auth/me", { cookie: activeCookie }), {});
    expect(meAfterDeactivate.status).toBe(401);
  });

  it("4. Server-side scoped approval tokens succeed once for exact scope and reject replay or mismatch (403)", async () => {
    const cashierCookie = await loginAs("S-05", "2222");

    // Non-manager PIN (waiter 3333) rejected with 403
    const badPinRes = await approvePost(
      lanReq("/api/auth/approve", {
        method: "POST",
        cookie: cashierCookie,
        body: {
          pin: "3333",
          action: "refund",
          entityId: "order-1053",
          maxAmount: 1500,
          params: { method: "Cash", reason: "Overcharged" },
        },
      }),
      {},
    );
    expect(badPinRes.status).toBe(403);

    // Manager PIN (Faisal 1234) succeeds and issues a scoped 60s token
    const okRes = await approvePost(
      lanReq("/api/auth/approve", {
        method: "POST",
        cookie: cashierCookie,
        body: {
          pin: "1234",
          action: "refund",
          entityId: "order-1053",
          maxAmount: 1500,
          params: { reason: "Overcharged", method: "Cash" },
        },
      }),
      {},
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: true;
      data: { approvalToken: string; approvedBy: { id: string; name: string }; expiresAt: number };
    };
    const token = okJson.data.approvalToken;
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(okJson.data.approvedBy.id).toBe("S-02");

    // Raw token is NOT stored in DB; only its SHA-256 hash is persisted
    const db = getDb();
    const storedRow = db
      .select()
      .from(approvalTokens)
      .where(eq(approvalTokens.tokenHash, hashToken(token)))
      .get();
    expect(storedRow).toBeDefined();
    expect(storedRow?.tokenHash).not.toBe(token);

    // Audit log recorded the approval grant
    const logs = db.select().from(auditLogs).all();
    expect(logs.some((l) => l.kind === "approval_granted" && l.approvedById === "S-02")).toBe(true);

    // Mismatched action -> 403
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-05",
          action: "void",
          entityId: "order-1053",
          amount: 1000,
          params: { method: "Cash", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_SCOPE_MISMATCH" }));

    // Mismatched entityId -> 403
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-05",
          action: "refund",
          entityId: "order-9999",
          amount: 1000,
          params: { method: "Cash", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_SCOPE_MISMATCH" }));

    // Amount exceeding maxAmount -> 403
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-05",
          action: "refund",
          entityId: "order-1053",
          amount: 1501,
          params: { method: "Cash", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_AMOUNT_EXCEEDED" }));

    // Mismatched params -> 403
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-05",
          action: "refund",
          entityId: "order-1053",
          amount: 1200,
          params: { method: "Card", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_PARAMS_MISMATCH" }));

    // Different requester trying to use cashier's token -> 403
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-03",
          action: "refund",
          entityId: "order-1053",
          amount: 1200,
          params: { method: "Cash", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_SCOPE_MISMATCH" }));

    // Exact match (with reordered canonical params keys!) succeeds ONCE
    const consumed = db.transaction((tx) =>
      consumeApprovalToken(tx, {
        token,
        branchId: DEFAULT_BRANCH_ID,
        requestedById: "S-05",
        action: "refund",
        entityId: "order-1053",
        amount: 1200,
        params: { method: "Cash", reason: "Overcharged" },
      }),
    );
    expect(consumed.approvedById).toBe("S-02");
    expect(consumed.action).toBe("refund");

    // Replay of the already-consumed token -> 403 APPROVAL_ALREADY_USED
    expect(() =>
      db.transaction((tx) =>
        consumeApprovalToken(tx, {
          token,
          branchId: DEFAULT_BRANCH_ID,
          requestedById: "S-05",
          action: "refund",
          entityId: "order-1053",
          amount: 1200,
          params: { method: "Cash", reason: "Overcharged" },
        }),
      ),
    ).toThrowError(expect.objectContaining({ status: 403, code: "APPROVAL_ALREADY_USED" }));
  });

  it("5. CSRF guard rejects missing Origin, mismatched Origin, and cross-site Sec-Fetch-Site on auth mutations", async () => {
    const missingOrigin = await loginPost(
      lanReq("/api/auth/login", { method: "POST", origin: null, body: { pin: "1234" } }),
      {},
    );
    expect(missingOrigin.status).toBe(403);

    const evilOrigin = await loginPost(
      lanReq("/api/auth/login", {
        method: "POST",
        origin: "http://attacker.local:3000",
        body: { pin: "1234" },
      }),
      {},
    );
    expect(evilOrigin.status).toBe(403);

    const crossSite = await logoutPost(
      lanReq("/api/auth/logout", { method: "POST", secFetchSite: "cross-site" }),
      {},
    );
    expect(crossSite.status).toBe(403);
  });

  it("6. GET /api/auth/staff-list and GET /api/staff/directory never leak pinHash, phone, or hourlyRate", async () => {
    // Public staff-list for login screen
    const listRes = await staffListGet(lanReq("/api/auth/staff-list"), {});
    expect(listRes.status).toBe(200);
    const listRaw = await listRes.text();
    expect(listRaw).not.toContain("pinHash");
    expect(listRaw).not.toContain("scrypt$");
    expect(listRaw).not.toContain("hourlyRate");
    expect(listRaw).not.toContain("0300 4412908");
    const listJson = JSON.parse(listRaw) as {
      ok: true;
      data: { staff: Array<Record<string, unknown>>; maxPinLength: number };
    };
    expect(listJson.data.staff.length).toBe(15);
    expect(listJson.data.maxPinLength).toBe(4);

    // /api/staff/directory blocks unauthenticated callers with 401
    const unauthDir = await staffDirectoryGet(lanReq("/api/staff/directory"), {});
    expect(unauthDir.status).toBe(401);

    // Authenticated waiter gets picker-safe directory without sensitive fields
    const waiterCookie = await loginAs("S-03", "3333");
    const dirRes = await staffDirectoryGet(
      lanReq("/api/staff/directory", { cookie: waiterCookie }),
      {},
    );
    expect(dirRes.status).toBe(200);
    const dirRaw = await dirRes.text();
    expect(dirRaw).not.toContain("pinHash");
    expect(dirRaw).not.toContain("scrypt$");
    expect(dirRaw).not.toContain("hourlyRate");
    expect(dirRaw).not.toContain("0300 4412908");
    expect(dirRaw).not.toContain("extraPerms");
    expect(dirRaw).not.toContain("revokedPerms");
    const dirJson = JSON.parse(dirRaw) as { ok: true; data: { staff: Array<Record<string, unknown>> } };
    expect(dirJson.data.staff.length).toBe(15);
  });
});
