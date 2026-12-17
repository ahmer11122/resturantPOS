import type { Perm, RoleId } from "./staff-data";

export type { Perm, RoleId };

export const ALL_ROLES: readonly RoleId[] = [
  "manager",
  "cashier",
  "waiter",
  "host",
  "kitchen-lead",
  "kitchen",
  "rider",
] as const;

/** Seniority order used when resolving shared PINs on PIN-only login. */
export const ROLE_SENIORITY: readonly RoleId[] = [
  "manager",
  "kitchen-lead",
  "cashier",
  "host",
  "waiter",
  "kitchen",
  "rider",
] as const;

export const ALL_PERMS: readonly Perm[] = [
  "orders",
  "discounts",
  "voids",
  "refunds",
  "drawer",
  "menu",
  "reports",
  "staff",
  "dayClose",
] as const;

export const KDS_STATIONS = ["Kitchen", "BBQ", "Tandoor", "Bar"] as const;
export type KdsStation = (typeof KDS_STATIONS)[number];

export const APPROVAL_ACTIONS = [
  "void",
  "refund",
  "discount",
  "drawer",
  "reprint",
  "cancel_order",
] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export type RolePermsMap = Record<RoleId, Perm[]>;

/** Exact 7 roles x 9 permissions from plan/05-RBAC-AND-SECURITY.md. */
export const DEFAULT_ROLE_PERMS: RolePermsMap = {
  manager: ["orders", "discounts", "voids", "refunds", "drawer", "menu", "reports", "staff", "dayClose"],
  cashier: ["orders", "discounts", "dayClose"],
  waiter: ["orders"],
  host: ["orders"],
  "kitchen-lead": ["voids", "menu", "reports"],
  kitchen: [],
  rider: [],
};

const VALID_PERMS = new Set<string>(ALL_PERMS);

export function isPerm(value: unknown): value is Perm {
  return typeof value === "string" && VALID_PERMS.has(value);
}

export function parsePermList(raw: unknown): Perm[] {
  if (typeof raw === "string") {
    try {
      return parsePermList(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const unique = new Set<Perm>();
  for (const item of raw) {
    if (isPerm(item)) unique.add(item);
  }
  return [...unique];
}

/** Extracts `rolePerms` from `settings.security_config_json`, falling back to `DEFAULT_ROLE_PERMS`. */
export function parseRolePerms(securityConfigJson: string | null | undefined): RolePermsMap {
  const result: RolePermsMap = {
    manager: [...DEFAULT_ROLE_PERMS.manager],
    cashier: [...DEFAULT_ROLE_PERMS.cashier],
    waiter: [...DEFAULT_ROLE_PERMS.waiter],
    host: [...DEFAULT_ROLE_PERMS.host],
    "kitchen-lead": [...DEFAULT_ROLE_PERMS["kitchen-lead"]],
    kitchen: [...DEFAULT_ROLE_PERMS.kitchen],
    rider: [...DEFAULT_ROLE_PERMS.rider],
  };

  if (!securityConfigJson) return result;
  try {
    const parsed = JSON.parse(securityConfigJson) as { rolePerms?: Record<string, unknown> };
    const rawMap = parsed?.rolePerms;
    if (!rawMap || typeof rawMap !== "object") return result;

    for (const role of ALL_ROLES) {
      if (Array.isArray(rawMap[role])) {
        result[role] = parsePermList(rawMap[role]);
      }
    }
  } catch {
    // Keep defaults if JSON is malformed
  }
  return result;
}

/**
 * Computes effective permissions: (rolePerms[role] U extraPerms) \ revokedPerms.
 */
export function effectivePerms(
  role: RoleId,
  rolePerms: RolePermsMap = DEFAULT_ROLE_PERMS,
  extraPerms: readonly Perm[] = [],
  revokedPerms: readonly Perm[] = [],
): Set<Perm> {
  const set = new Set<Perm>([...(rolePerms[role] ?? []), ...extraPerms]);
  for (const p of revokedPerms) {
    set.delete(p);
  }
  return set;
}

export function hasPerm(perms: ReadonlySet<Perm> | readonly Perm[] | null | undefined, perm: Perm): boolean {
  if (!perms) return false;
  return perms instanceof Set ? perms.has(perm) : (perms as readonly Perm[]).includes(perm);
}
