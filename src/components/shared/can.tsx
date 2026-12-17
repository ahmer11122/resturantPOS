"use client";

import type { ReactNode } from "react";
import type { Perm, RoleId } from "@/lib/permissions";
import { useSession } from "@/lib/session";

export interface CanProps {
  /** Single permission required. */
  perm?: Perm;
  /** Multiple permissions; by default any one matches unless `all` is true. */
  perms?: readonly Perm[];
  /** Require every permission in `perms` instead of any one. */
  all?: boolean;
  /** Restrict to specific role(s). */
  role?: RoleId | readonly RoleId[];
  /** Rendered when the active session lacks access. */
  fallback?: ReactNode;
  children: ReactNode;
}

/** Declarative RBAC visibility gate backed by server-verified `useSession().perms`. */
export function Can({ perm, perms, all = false, role, fallback = null, children }: CanProps) {
  const session = useSession();

  if (!session || session.locked) {
    return <>{fallback}</>;
  }

  if (role !== undefined) {
    const allowedRoles = Array.isArray(role) ? role : [role];
    const currentRole = session.member?.role;
    if (!currentRole || !allowedRoles.includes(currentRole)) {
      return <>{fallback}</>;
    }
  }

  const granted = session.perms ?? [];

  if (perm !== undefined && !granted.includes(perm)) {
    return <>{fallback}</>;
  }

  if (perms && perms.length > 0) {
    const passed = all
      ? perms.every((p) => granted.includes(p))
      : perms.some((p) => granted.includes(p));
    if (!passed) {
      return <>{fallback}</>;
    }
  }

  return <>{children}</>;
}
