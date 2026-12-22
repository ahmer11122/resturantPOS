import { ApiError } from "@/server/http";

const WINDOW_MS = 5 * 60_000; // 5 minutes
const COOLDOWN_MS = 120_000; // 120 seconds
const MEMBER_LIMIT = 5;
const IP_LIMIT = 25;
const PIN_ONLY_GLOBAL_LIMIT = 15;
const MAX_BUCKETS = 1000;

interface Bucket {
  failures: number[];
  cooldownUntil: number;
}

interface RateLimitStore {
  members: Map<string, Bucket>;
  ips: Map<string, Bucket>;
  pinOnlyGlobal: Bucket;
}

declare global {
  var __posPinRateLimit: RateLimitStore | undefined;
}

function getStore(): RateLimitStore {
  if (!globalThis.__posPinRateLimit) {
    globalThis.__posPinRateLimit = {
      members: new Map(),
      ips: new Map(),
      pinOnlyGlobal: { failures: [], cooldownUntil: 0 },
    };
  }
  return globalThis.__posPinRateLimit;
}

function pruneMap(map: Map<string, Bucket>, now: number): void {
  if (map.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of map) {
    const activeFailures = bucket.failures.filter((t) => now - t < WINDOW_MS);
    if (activeFailures.length === 0 && bucket.cooldownUntil <= now) {
      map.delete(key);
    }
  }
}

function checkBucket(
  map: Map<string, Bucket>,
  key: string,
  scope: "member" | "ip",
  now: number,
): void {
  const bucket = map.get(key);
  if (!bucket) return;
  if (bucket.cooldownUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.cooldownUntil - now) / 1000));
    const msg =
      scope === "member"
        ? `Too many failed PIN attempts for this staff member. Try again in ${retryAfterSec}s.`
        : `Too many failed PIN attempts from this device. Try again in ${retryAfterSec}s.`;
    throw new ApiError(
      429,
      "RATE_LIMITED",
      msg,
      { scope, retryAfterSec },
      { "Retry-After": String(retryAfterSec) },
    );
  }
}

function recordBucketFailure(map: Map<string, Bucket>, key: string, limit: number, now: number): void {
  pruneMap(map, now);
  const existing = map.get(key);
  const recent = (existing?.failures ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  const cooldownUntil = recent.length >= limit ? now + COOLDOWN_MS : (existing?.cooldownUntil ?? 0);
  map.set(key, {
    failures: recent.length >= limit ? [] : recent,
    cooldownUntil,
  });
}

export function getClientIp(req: Request): string {
  const trustProxy =
    process.env.TRUST_PROXY === "true" ||
    process.env.VITEST === "true" ||
    process.env.NODE_ENV === "test";
  if (trustProxy) {
    const forwarded = req.headers.get("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return "lan-local";
}

/** Checks per-member (5 / 5m -> 120s), per-IP (25 / 5m -> 120s), and optional global PIN-only (15 / 5m -> 120s) lockouts. */
export function checkPinRateLimit(opts: {
  memberId?: string;
  ip: string;
  pinOnly?: boolean;
  now?: number;
}): void {
  const now = opts.now ?? Date.now();
  const store = getStore();
  if (opts.memberId) {
    checkBucket(store.members, opts.memberId, "member", now);
  }
  if (opts.pinOnly && store.pinOnlyGlobal.cooldownUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((store.pinOnlyGlobal.cooldownUntil - now) / 1000));
    throw new ApiError(
      429,
      "RATE_LIMITED",
      `Too many failed PIN-only attempts. Select your name or try again in ${retryAfterSec}s.`,
      { scope: "pin-only-global", retryAfterSec },
      { "Retry-After": String(retryAfterSec) },
    );
  }
  checkBucket(store.ips, opts.ip, "ip", now);
}

/** Returns true if a specific member is currently in PIN cooldown without throwing. */
export function isMemberRateLimited(memberId: string, now = Date.now()): boolean {
  const bucket = getStore().members.get(memberId);
  return Boolean(bucket && bucket.cooldownUntil > now);
}

/** Records a failed PIN attempt against the IP ceiling, optional target member, and optional global PIN-only bucket. */
export function recordPinFailure(opts: {
  memberId?: string;
  ip: string;
  pinOnly?: boolean;
  now?: number;
}): void {
  const now = opts.now ?? Date.now();
  const store = getStore();
  if (opts.memberId) {
    recordBucketFailure(store.members, opts.memberId, MEMBER_LIMIT, now);
  }
  if (opts.pinOnly) {
    const recent = store.pinOnlyGlobal.failures.filter((t) => now - t < WINDOW_MS);
    recent.push(now);
    const cooldownUntil =
      recent.length >= PIN_ONLY_GLOBAL_LIMIT
        ? now + COOLDOWN_MS
        : store.pinOnlyGlobal.cooldownUntil;
    store.pinOnlyGlobal = {
      failures: recent.length >= PIN_ONLY_GLOBAL_LIMIT ? [] : recent,
      cooldownUntil,
    };
  }
  recordBucketFailure(store.ips, opts.ip, IP_LIMIT, now);
}

/** Clears failure counter for a member after successful PIN authentication. */
export function clearMemberPinFailures(memberId: string): void {
  getStore().members.delete(memberId);
}

/** Resets all in-memory PIN rate-limit buckets (intended for tests). */
export function resetPinRateLimits(): void {
  const store = getStore();
  store.members.clear();
  store.ips.clear();
  store.pinOnlyGlobal = { failures: [], cooldownUntil: 0 };
}
