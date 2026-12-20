import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import type { Variant } from "../src/lib/menu-data";
import { DEFAULT_ROLE_PERMS } from "../src/lib/permissions";
import type { AuthContext } from "../src/server/auth/guard";
import { applyPragmas, getDbPath, getMigrationsFolder } from "../src/server/db/index";
import * as schema from "../src/server/db/schema";
import {
  DEFAULT_BRANCH_ID,
  seedDatabase,
  seedInventory,
  seedMenu,
  seedTables,
} from "../src/server/db/seed";
import { hashPayload, withIdempotency } from "../src/server/http";
import { createOrderTx, payAndCloseOrderTx } from "../src/server/services/orders";
import { openShift } from "../src/server/services/shifts";

export interface LatencyStats {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface SqliteBenchOptions {
  iterations?: number;
  baseDir?: string;
  thresholdP95Ms?: number;
}

export interface SqliteBenchResult {
  targetDir: string;
  journalMode: string;
  synchronous: number;
  iterations: number;
  totalWriteTx: number;
  totalDurationMs: number;
  txPerSec: number;
  thresholdP95Ms: number;
  passed: boolean;
  createOrder: LatencyStats;
  payOrder: LatencyStats;
  allWriteTx: LatencyStats;
  cycle: LatencyStats;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[idx];
}

function computeStats(samples: number[]): LatencyStats {
  if (samples.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: round2(sorted[0]),
    p50: round2(percentile(sorted, 50)),
    p95: round2(percentile(sorted, 95)),
    p99: round2(percentile(sorted, 99)),
    max: round2(sorted[sorted.length - 1]),
    mean: round2(sum / sorted.length),
  };
}

function parseFirstVariantId(variantsJson: string): string | undefined {
  try {
    const parsed = JSON.parse(variantsJson) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    const first = parsed[0] as Partial<Variant> | undefined;
    return typeof first?.id === "string" && first.id ? first.id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Benchmarks `iterations` realistic order + payment write transactions under
 * `journal_mode = WAL` and `synchronous = FULL` using an isolated temporary DB
 * inside `baseDir` (defaults to `data/`'s directory) and always removes temp files.
 */
export function runSqliteBenchmark(opts: SqliteBenchOptions = {}): SqliteBenchResult {
  const iterations = opts.iterations ?? 100;
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error(`iterations must be a positive integer (got ${iterations})`);
  }
  const thresholdP95Ms = opts.thresholdP95Ms ?? 50;
  const resolvedBaseDir = path.resolve(opts.baseDir ?? process.env.BENCH_DIR ?? path.dirname(getDbPath()));
  fs.mkdirSync(resolvedBaseDir, { recursive: true });

  const benchDir = fs.mkdtempSync(path.join(resolvedBaseDir, ".bench-sqlite-"));
  const benchDbPath = path.join(benchDir, "bench.db");
  const sqlite = new Database(benchDbPath);

  try {
    applyPragmas(sqlite);
    const journalMode = String(sqlite.pragma("journal_mode", { simple: true }));
    const synchronous = Number(sqlite.pragma("synchronous", { simple: true }));
    if (journalMode !== "wal" || synchronous !== 2) {
      throw new Error(
        `Unexpected SQLite PRAGMAs: journal_mode=${journalMode}, synchronous=${synchronous} (expected wal, 2)`,
      );
    }

    const db = drizzle(sqlite, { schema });
    drizzleMigrate(db, { migrationsFolder: getMigrationsFolder() });

    seedDatabase(db);
    seedMenu(db);
    seedTables(db);
    seedInventory(db);

    const now = Date.now();
    db.insert(schema.staffMembers)
      .values({
        id: "S-02",
        branchId: DEFAULT_BRANCH_ID,
        empId: "SR-1002",
        name: "Faisal Mirza",
        phone: "0300 4412908",
        title: "Manager",
        photoUrl: "",
        role: "manager",
        workplaceStation: "Floor",
        kdsStation: null,
        team: "front",
        hourlyRate: 900,
        pinHash: "bench-placeholder-not-for-login",
        pinLength: 4,
        extraPermsJson: "[]",
        revokedPermsJson: "[]",
        active: 1,
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const auth: AuthContext = {
      tokenHash: "bench-token-hash",
      branchId: DEFAULT_BRANCH_ID,
      locked: false,
      expiresAt: now + 3_600_000,
      member: {
        id: "S-02",
        branchId: DEFAULT_BRANCH_ID,
        empId: "SR-1002",
        name: "Faisal Mirza",
        title: "Manager",
        photoUrl: "",
        role: "manager",
        workplaceStation: "Floor",
        kdsStation: null,
        team: "front",
        pinLength: 4,
        active: true,
      },
      perms: new Set(DEFAULT_ROLE_PERMS.manager),
    };

    openShift(db, {
      auth,
      input: { shiftKind: "day", openingFloat: 10_000, notes: "Benchmark shift" },
    });

    const sampleItems = db
      .select({
        id: schema.menuItems.id,
        variantsJson: schema.menuItems.variantsJson,
        soldOut: schema.menuItems.soldOut,
        isDeal: schema.menuItems.isDeal,
      })
      .from(schema.menuItems)
      .all()
      .filter((m) => m.soldOut === 0 && m.isDeal === 0)
      .slice(0, 3)
      .map((m) => ({
        menuItemId: m.id,
        variantId: parseFirstVariantId(m.variantsJson),
      }));

    if (sampleItems.length < 2) {
      throw new Error("Expected at least 2 seeded non-sold-out menu items for benchmark");
    }

    const createSamples: number[] = [];
    const paySamples: number[] = [];
    const cycleSamples: number[] = [];
    const allWriteTxSamples: number[] = [];

    const totalStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      const isDineIn = i % 2 === 0;
      const lines = sampleItems.slice(0, isDineIn ? 3 : 2).map((item, idx) => ({
        menuItemId: item.menuItemId,
        ...(item.variantId ? { variantId: item.variantId } : {}),
        modifierIds: [] as string[],
        addOnIds: [] as string[],
        qty: idx === 0 ? 2 : 1,
        note: "",
      }));

      const createPayload = {
        serviceType: isDineIn ? ("dine-in" as const) : ("takeaway" as const),
        ...(isDineIn ? { tableNo: "T1" } : {}),
        customerName: "",
        guests: isDineIn ? 2 : 1,
        deliveryPhone: "",
        deliveryAddress: "",
        park: false,
        sendNow: true,
        lines,
      };

      const t0 = performance.now();
      const created = withIdempotency(
        db,
        {
          key: `bench-create-${i}`,
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders",
          actorId: auth.member.id,
          requestHash: hashPayload(createPayload),
        },
        (tx) => createOrderTx(tx, { auth, input: createPayload }),
      );
      const t1 = performance.now();

      const orderId = created.body.order.id;
      const total = created.body.order.total;
      const payPayload = {
        method: i % 2 === 0 ? ("Cash" as const) : ("Card" as const),
        tendered: total,
        referenceNo: i % 2 === 0 ? "" : `BENCH-${i}`,
        tipAmount: 0,
      };

      const t2 = performance.now();
      withIdempotency(
        db,
        {
          key: `bench-pay-${i}`,
          branchId: DEFAULT_BRANCH_ID,
          route: "POST /api/orders/[id]/pay",
          actorId: auth.member.id,
          requestHash: hashPayload(payPayload),
        },
        (tx) =>
          payAndCloseOrderTx(tx, {
            auth,
            orderId,
            input: payPayload,
            approvalToken: null,
          }),
      );
      const t3 = performance.now();

      const createMs = t1 - t0;
      const payMs = t3 - t2;
      createSamples.push(createMs);
      paySamples.push(payMs);
      allWriteTxSamples.push(createMs, payMs);
      cycleSamples.push(createMs + payMs);
    }
    const totalDurationMs = round2(performance.now() - totalStart);

    const createOrder = computeStats(createSamples);
    const payOrder = computeStats(paySamples);
    const allWriteTx = computeStats(allWriteTxSamples);
    const cycle = computeStats(cycleSamples);
    const totalWriteTx = iterations * 2;
    const txPerSec = totalDurationMs > 0 ? round2((totalWriteTx / totalDurationMs) * 1000) : 0;
    const passed =
      allWriteTx.p95 < thresholdP95Ms &&
      createOrder.p95 < thresholdP95Ms &&
      payOrder.p95 < thresholdP95Ms;

    return {
      targetDir: resolvedBaseDir,
      journalMode,
      synchronous,
      iterations,
      totalWriteTx,
      totalDurationMs,
      txPerSec,
      thresholdP95Ms,
      passed,
      createOrder,
      payOrder,
      allWriteTx,
      cycle,
    };
  } finally {
    try {
      if (sqlite.open) sqlite.close();
    } finally {
      fs.rmSync(benchDir, { recursive: true, force: true });
    }
  }
}

function parseCliArgs(argv: string[]): SqliteBenchOptions {
  const opts: SqliteBenchOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--count" && argv[i + 1]) {
      opts.iterations = Number(argv[++i]);
    } else if (arg === "--dir" && argv[i + 1]) {
      opts.baseDir = argv[++i];
    } else if (arg === "--threshold" && argv[i + 1]) {
      opts.thresholdP95Ms = Number(argv[++i]);
    } else if (arg) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function fmtRow(label: string, s: LatencyStats): string {
  return `${label.padEnd(22)} min=${s.min.toFixed(2)}ms  p50=${s.p50.toFixed(2)}ms  p95=${s.p95.toFixed(2)}ms  p99=${s.p99.toFixed(2)}ms  max=${s.max.toFixed(2)}ms  mean=${s.mean.toFixed(2)}ms`;
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const res = runSqliteBenchmark(opts);
    console.log("SQLite synchronous=FULL Write Benchmark");
    console.log(`  Target dir : ${res.targetDir}`);
    console.log(`  PRAGMAs    : journal_mode=${res.journalMode}, synchronous=${res.synchronous} (FULL)`);
    console.log(`  Workload   : ${res.iterations} order+pay cycles (${res.totalWriteTx} write tx)`);
    console.log(`  Throughput : ${res.txPerSec} tx/s (${res.totalDurationMs}ms total)`);
    console.log("");
    console.log(`  ${fmtRow("createOrder tx", res.createOrder)}`);
    console.log(`  ${fmtRow("payAndCloseOrder tx", res.payOrder)}`);
    console.log(`  ${fmtRow("All write tx (2x)", res.allWriteTx)}`);
    console.log(`  ${fmtRow("Order+Pay cycle", res.cycle)}`);
    console.log("");
    if (res.passed) {
      console.log(`PASS: p95 write latency is below ${res.thresholdP95Ms}ms under synchronous=FULL.`);
    } else {
      console.log(
        `WARN: p95 write latency exceeded ${res.thresholdP95Ms}ms under synchronous=FULL. Inspect SSD health or add a UPS before considering NORMAL.`,
      );
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("SQLite benchmark failed:", err);
    process.exitCode = 1;
  }
}
