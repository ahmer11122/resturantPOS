import { z } from "zod";
import { APPROVAL_ACTIONS } from "@/lib/permissions";

export const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits");

export const loginBodySchema = z.object({
  pin: pinSchema,
  /** Strict single-member login (enforces exact per-member rate limiting). */
  memberId: z.string().trim().min(1).max(64).optional(),
  /** Optional hint on a locked till: try this member first, then fall back to any matching active member. */
  preferredMemberId: z.string().trim().min(1).max(64).optional(),
  deviceLabel: z.string().trim().max(80).optional(),
});

export const approveBodySchema = z.object({
  pin: pinSchema,
  action: z.enum(APPROVAL_ACTIONS),
  entityId: z.string().trim().min(1).max(128).optional(),
  maxAmount: z.number().int().nonnegative().optional(),
  params: z.record(z.string(), z.unknown()).optional().default({}),
});

export type LoginBody = z.infer<typeof loginBodySchema>;
export type ApproveBody = z.infer<typeof approveBodySchema>;
