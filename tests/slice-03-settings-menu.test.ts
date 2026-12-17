import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { PATCH as branchPatch } from "@/app/api/branches/[id]/route";
import { GET as foodTypesGet, POST as foodTypesPost } from "@/app/api/menu/food-types/route";
import { DELETE as itemDelete, PATCH as itemPatch } from "@/app/api/menu/items/[id]/route";
import { PATCH as itemSoldOutPatch } from "@/app/api/menu/items/[id]/sold-out/route";
import { POST as bulkPricePost } from "@/app/api/menu/items/bulk-price/route";
import { POST as itemPost } from "@/app/api/menu/items/route";
import { GET as menuGet } from "@/app/api/menu/route";
import { DELETE as sectionDelete, PATCH as sectionPatch } from "@/app/api/menu/sections/[id]/route";
import { POST as sectionReorderPost } from "@/app/api/menu/sections/reorder/route";
import { POST as sectionPost } from "@/app/api/menu/sections/route";
import { GET as settingsGet, PATCH as settingsPatch } from "@/app/api/settings/route";
import { POST as backupPost } from "@/app/api/system/backup/route";
import { GET as uploadFileGet } from "@/app/api/uploads/[file]/route";
import { POST as uploadPost } from "@/app/api/uploads/route";
import { resetPinRateLimits } from "@/server/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/server/auth/session";
import { closeDb, getDb } from "@/server/db";
import { auditLogs } from "@/server/db/schema";
import { seedAll } from "@/server/db/seed";

const LAN_ORIGIN = "http://192.168.1.50:3000";
const LAN_HOST = "192.168.1.50:3000";

// Minimal valid 12-byte RIFF/WEBP header for upload tests
const TINY_WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x10, 0x00, 0x00, 0x00, // size
  0x57, 0x45, 0x42, 0x50, // WEBP
  0x56, 0x50, 0x38, 0x20, // VP8
  0x04, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00,
]);

let tmpRoot: string;
let prevDbPath: string | undefined;
let prevBackupDir: string | undefined;
let prevUploadsDir: string | undefined;

function lanReq(
  pathname: string,
  init: { method?: string; body?: unknown; cookie?: string } = {},
): NextRequest {
  const headers = new Headers();
  headers.set("host", LAN_HOST);
  headers.set("origin", LAN_ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(`${LAN_ORIGIN}${pathname}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

async function loginAs(memberId: string, pin: string): Promise<string> {
  const res = await loginPost(
    lanReq("/api/auth/login", { method: "POST", body: { memberId, pin } }),
    {},
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match) throw new Error("Missing session cookie");
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

beforeEach(async () => {
  resetPinRateLimits();
  prevDbPath = process.env.DB_PATH;
  prevBackupDir = process.env.BACKUP_DIR;
  prevUploadsDir = process.env.UPLOADS_DIR;

  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pos-slice03-"));
  const dbDir = path.join(tmpRoot, "data");
  const backupDir = path.join(tmpRoot, "backups");
  const uploadsDir = path.join(tmpRoot, "uploads");
  fs.mkdirSync(dbDir, { recursive: true });

  process.env.DB_PATH = path.join(dbDir, "pos.db");
  process.env.BACKUP_DIR = backupDir;
  process.env.UPLOADS_DIR = uploadsDir;
  closeDb();
  await seedAll(getDb());
});

afterEach(() => {
  closeDb();
  resetPinRateLimits();
  if (prevDbPath === undefined) delete process.env.DB_PATH;
  else process.env.DB_PATH = prevDbPath;
  if (prevBackupDir === undefined) delete process.env.BACKUP_DIR;
  else process.env.BACKUP_DIR = prevBackupDir;
  if (prevUploadsDir === undefined) delete process.env.UPLOADS_DIR;
  else process.env.UPLOADS_DIR = prevUploadsDir;
  if (tmpRoot && fs.existsSync(tmpRoot)) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

describe("SLICE-03 Uploads, Settings, Branches, Backup, Menu & Bulk Price", () => {
  it("1. Uploads validate magic bytes, enforce permissions, serve safely, and reject path traversal", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter blocked from uploading (403)
    const waiterForm = new FormData();
    waiterForm.append("file", new Blob([TINY_WEBP], { type: "image/webp" }), "dish.webp");
    const waiterRes = await uploadPost(
      new NextRequest(`${LAN_ORIGIN}/api/uploads`, {
        method: "POST",
        headers: { host: LAN_HOST, origin: LAN_ORIGIN, cookie: waiterCookie },
        body: waiterForm,
      }),
      {},
    );
    expect(waiterRes.status).toBe(403);

    // Non-image bytes disguised as .webp rejected (400)
    const badForm = new FormData();
    badForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "image/webp" }), "evil.webp");
    const badRes = await uploadPost(
      new NextRequest(`${LAN_ORIGIN}/api/uploads`, {
        method: "POST",
        headers: { host: LAN_HOST, origin: LAN_ORIGIN, cookie: managerCookie },
        body: badForm,
      }),
      {},
    );
    expect(badRes.status).toBe(400);

    // Valid WebP upload succeeds (201) and serves exact bytes
    const goodForm = new FormData();
    goodForm.append("file", new Blob([TINY_WEBP], { type: "image/webp" }), "karahi.webp");
    const okRes = await uploadPost(
      new NextRequest(`${LAN_ORIGIN}/api/uploads`, {
        method: "POST",
        headers: { host: LAN_HOST, origin: LAN_ORIGIN, cookie: managerCookie },
        body: goodForm,
      }),
      {},
    );
    expect(okRes.status).toBe(201);
    const uploaded = (await okRes.json()) as {
      ok: true;
      data: { url: string; filename: string; mimeType: string };
    };
    expect(uploaded.data.url).toBe(`/api/uploads/${uploaded.data.filename}`);
    expect(uploaded.data.mimeType).toBe("image/webp");

    const served = await uploadFileGet(lanReq(uploaded.data.url), {
      params: Promise.resolve({ file: uploaded.data.filename }),
    });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/webp");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(TINY_WEBP);

    // Path-traversal attempts rejected with 400 INVALID_FILENAME
    for (const badName of ["../data/pos.db", "..\\pos.db", "nested/file.webp", "script.js", "..webp"]) {
      const travRes = await uploadFileGet(lanReq(`/api/uploads/${encodeURIComponent(badName)}`), {
        params: Promise.resolve({ file: badName }),
      });
      expect(travRes.status).toBe(400);
    }
  });

  it("2. PATCH /api/settings persists deduct_on + rolePerms with audit log; PATCH /api/branches enforces scope; POST /api/system/backup verifies snapshot", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter cannot patch settings (403)
    const denied = await settingsPatch(
      lanReq("/api/settings", { method: "PATCH", cookie: waiterCookie, body: { deductOn: "paid" } }),
      {},
    );
    expect(denied.status).toBe(403);

    // Manager patches deductOn + rolePerms
    const patchRes = await settingsPatch(
      lanReq("/api/settings", {
        method: "PATCH",
        cookie: managerCookie,
        body: {
          deductOn: "paid",
          taxCashBps: 1500,
          securityConfig: {
            rolePerms: {
              waiter: ["orders", "discounts"],
            },
          },
        },
      }),
      {},
    );
    expect(patchRes.status).toBe(200);

    // Read back persisted values via GET /api/settings
    const getRes = await settingsGet(lanReq("/api/settings", { cookie: managerCookie }), {});
    expect(getRes.status).toBe(200);
    const loaded = (await getRes.json()) as {
      ok: true;
      data: {
        deductOn: string;
        taxCashBps: number;
        securityConfig: { rolePerms: Record<string, string[]> };
        receiptConfig: Record<string, unknown>;
      };
    };
    expect(loaded.data.deductOn).toBe("paid");
    expect(loaded.data.taxCashBps).toBe(1500);
    expect(loaded.data.securityConfig.rolePerms.waiter).toEqual(["orders", "discounts"]);
    // Existing rolePerms & receiptConfig were merged, not wiped
    expect(loaded.data.securityConfig.rolePerms.manager).toContain("dayClose");
    expect(loaded.data.receiptConfig.paper).toBe("80");

    // Audit log recorded settings_updated
    const logs = getDb().select().from(auditLogs).all();
    expect(logs.some((l) => l.kind === "settings_updated" && l.actorId === "S-02")).toBe(true);

    // Branch update works for active branch and rejects cross-branch
    const okBranch = await branchPatch(
      lanReq("/api/branches/gulberg", {
        method: "PATCH",
        cookie: managerCookie,
        body: { phone: "042-3577 9999", isOpen: true },
      }),
      { params: Promise.resolve({ id: "gulberg" }) },
    );
    expect(okBranch.status).toBe(200);

    const wrongBranch = await branchPatch(
      lanReq("/api/branches/dha", {
        method: "PATCH",
        cookie: managerCookie,
        body: { isOpen: false },
      }),
      { params: Promise.resolve({ id: "dha" }) },
    );
    expect(wrongBranch.status).toBe(403);

    // Manual backup endpoint
    const waiterBackup = await backupPost(
      lanReq("/api/system/backup", { method: "POST", cookie: waiterCookie }),
      {},
    );
    expect(waiterBackup.status).toBe(403);

    const backupRes = await backupPost(
      lanReq("/api/system/backup", { method: "POST", cookie: managerCookie }),
      {},
    );
    expect(backupRes.status).toBe(200);
    const backupJson = (await backupRes.json()) as {
      ok: true;
      data: { integrity: string; snapshotCount: number; stale: boolean };
    };
    expect(backupJson.data.integrity).toBe("ok");
    expect(backupJson.data.snapshotCount).toBe(1);
    expect(backupJson.data.stale).toBe(false);
  });

  it("3. Bulk percentage price adjustment updates base + variants with Rs 5/Rs 10 rounding and writes audit log", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter blocked with 403
    const waiterRes = await bulkPricePost(
      lanReq("/api/menu/items/bulk-price", {
        method: "POST",
        cookie: waiterCookie,
        body: { sectionId: "breads", pct: 10 },
      }),
      {},
    );
    expect(waiterRes.status).toBe(403);

    // Raise breads by +10% (roti 40 -> 45 [Rs 5 step], garlic-naan 150 -> 170 [Rs 10 step])
    const breadsRes = await bulkPricePost(
      lanReq("/api/menu/items/bulk-price", {
        method: "POST",
        cookie: managerCookie,
        body: { sectionId: "breads", pct: 10 },
      }),
      {},
    );
    expect(breadsRes.status).toBe(200);
    const breadsJson = (await breadsRes.json()) as {
      ok: true;
      data: { updatedCount: number; items: Array<{ id: string; basePrice: number }> };
    };
    expect(breadsJson.data.updatedCount).toBe(5);
    expect(breadsJson.data.items.find((i) => i.id === "roti")?.basePrice).toBe(45);
    expect(breadsJson.data.items.find((i) => i.id === "garlic-naan")?.basePrice).toBe(170);

    // Raise curries by +10% -> updates variant prices too (chk-karahi: 1050/1950 -> 1160/2150)
    const curriesRes = await bulkPricePost(
      lanReq("/api/menu/items/bulk-price", {
        method: "POST",
        cookie: managerCookie,
        body: { sectionId: "curries", pct: 10 },
      }),
      {},
    );
    expect(curriesRes.status).toBe(200);

    const menuRes = await menuGet(lanReq("/api/menu", { cookie: managerCookie }), {});
    const menuData = (await menuRes.json()) as {
      ok: true;
      data: {
        sections: Array<{ id: string; addOns: Array<{ id: string }> }>;
        items: Array<{ id: string; basePrice: number; variants: Array<{ id: string; price: number }> }>;
      };
    };
    const karahi = menuData.data.items.find((i) => i.id === "chk-karahi");
    expect(karahi?.basePrice).toBe(1160);
    expect(karahi?.variants).toEqual([
      { id: "half", label: "Half", price: 1160 },
      { id: "full", label: "Full", price: 2150 },
    ]);
    // Seeded CATEGORY_ADD_ONS persisted on sections
    expect(menuData.data.sections.find((s) => s.id === "curries")?.addOns.length).toBe(4);

    // Audit log written
    const logs = getDb().select().from(auditLogs).all();
    expect(logs.some((l) => l.kind === "menu_bulk_price" && l.entityId === "curries")).toBe(true);
  });

  it("4. Menu sections, items, recipes, sold-out, reorder, food types & RBAC enforcement (403 for waiter)", async () => {
    const managerCookie = await loginAs("S-02", "1234");
    const kitchenLeadCookie = await loginAs("S-06", "4444");
    const waiterCookie = await loginAs("S-03", "3333");

    // Waiter blocked from all menu write endpoints
    const waiterCreateItem = await itemPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: waiterCookie,
        body: { sectionId: "curries", name: "Unauthorized Dish", basePrice: 500 },
      }),
      {},
    );
    expect(waiterCreateItem.status).toBe(403);

    const waiterSoldOut = await itemSoldOutPatch(
      lanReq("/api/menu/items/chk-karahi/sold-out", {
        method: "PATCH",
        cookie: waiterCookie,
        body: { soldOut: true },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    expect(waiterSoldOut.status).toBe(403);

    // Kitchen Lead (has `menu` perm) can toggle sold-out
    const klSoldOut = await itemSoldOutPatch(
      lanReq("/api/menu/items/chk-karahi/sold-out", {
        method: "PATCH",
        cookie: kitchenLeadCookie,
        body: { soldOut: true },
      }),
      { params: Promise.resolve({ id: "chk-karahi" }) },
    );
    expect(klSoldOut.status).toBe(200);
    expect(((await klSoldOut.json()) as { data: { soldOut: boolean } }).data.soldOut).toBe(true);

    // Create custom section + update + reorder
    const secRes = await sectionPost(
      lanReq("/api/menu/sections", {
        method: "POST",
        cookie: managerCookie,
        body: {
          label: "Chef Specials",
          emoji: "🔥",
          defaultStation: "BBQ",
          addOns: [{ id: "truffle", label: "Butter glaze", price: 120 }],
        },
      }),
      {},
    );
    expect(secRes.status).toBe(201);
    const secId = ((await secRes.json()) as { data: { id: string } }).data.id;

    const secUpd = await sectionPatch(
      lanReq(`/api/menu/sections/${secId}`, {
        method: "PATCH",
        cookie: managerCookie,
        body: { note: "Limited nightly specials" },
      }),
      { params: Promise.resolve({ id: secId }) },
    );
    expect(secUpd.status).toBe(200);

    const reorderRes = await sectionReorderPost(
      lanReq("/api/menu/sections/reorder", {
        method: "POST",
        cookie: managerCookie,
        body: { orderedIds: [secId, "curries", "bbq"] },
      }),
      {},
    );
    expect(reorderRes.status).toBe(200);

    // Create dish with scaled-integer recipes (g/ml/pcs)
    const itemRes = await itemPost(
      lanReq("/api/menu/items", {
        method: "POST",
        cookie: managerCookie,
        body: {
          id: "special-sajji",
          sectionId: secId,
          name: "Balochi Sajji",
          basePrice: 1850,
          station: "BBQ",
          recipes: [
            { stockSku: "whole-chicken", qtyBasePerUnit: 1200 },
            { stockSku: "basmati-rice", qtyBasePerUnit: 350 },
          ],
        },
      }),
      {},
    );
    expect(itemRes.status).toBe(201);
    const createdItem = (await itemRes.json()) as {
      data: { id: string; recipes: Array<{ stockSku: string; qtyBasePerUnit: number }> };
    };
    expect(createdItem.data.recipes).toHaveLength(2);
    expect(createdItem.data.recipes[0]?.qtyBasePerUnit).toBe(1200);

    // Non-empty section cannot be deleted (409)
    const blockedDel = await sectionDelete(
      lanReq(`/api/menu/sections/${secId}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: secId }) },
    );
    expect(blockedDel.status).toBe(409);

    // Update item, soft-delete, then revive via POST (undo delete)
    const updItem = await itemPatch(
      lanReq("/api/menu/items/special-sajji", {
        method: "PATCH",
        cookie: managerCookie,
        body: { basePrice: 1950, recipes: [{ stockSku: "whole-chicken", qtyBasePerUnit: 1250 }] },
      }),
      { params: Promise.resolve({ id: "special-sajji" }) },
    );
    expect(updItem.status).toBe(200);
    expect(((await updItem.json()) as { data: { recipes: unknown[] } }).data.recipes).toHaveLength(1);

    const delItem = await itemDelete(
      lanReq("/api/menu/items/special-sajji", { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: "special-sajji" }) },
    );
    expect(delItem.status).toBe(200);

    // Section now empty -> delete succeeds
    const okSecDel = await sectionDelete(
      lanReq(`/api/menu/sections/${secId}`, { method: "DELETE", cookie: managerCookie }),
      { params: Promise.resolve({ id: secId }) },
    );
    expect(okSecDel.status).toBe(200);

    // Food types GET + POST
    const ftCreate = await foodTypesPost(
      lanReq("/api/menu/food-types", {
        method: "POST",
        cookie: managerCookie,
        body: { name: "Platters", sizes: ["For 2", "For 4", "Family"] },
      }),
      {},
    );
    expect(ftCreate.status).toBe(201);

    const ftList = await foodTypesGet(lanReq("/api/menu/food-types", { cookie: managerCookie }), {});
    expect(ftList.status).toBe(200);
    expect(((await ftList.json()) as { data: { foodTypes: Array<{ name: string }> } }).data.foodTypes[0]?.name).toBe(
      "Platters",
    );
  });
});
