import { z } from "zod";
import { ALL_PERMS, ALL_ROLES, KDS_STATIONS, type Perm, type RoleId } from "@/lib/permissions";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export const photoUrlSchema = z
  .string()
  .trim()
  .max(300_000, "Photo data is too large")
  .refine(
    (val) => {
      if (val === "") return true;
      if (val.startsWith("/api/uploads/")) return !val.includes("..");
      if (/^https?:\/\//i.test(val)) return true;
      return SAFE_DATA_IMAGE_RE.test(val);
    },
    { message: "Photo must be an upload path, http(s) URL, or JPEG/PNG/WebP image data" },
  );

export const shiftWindowSchema = z
  .object({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  })
  .refine((s) => s.end > s.start, {
    message: "Shift end must be after start",
    path: ["end"],
  });

export const pinDigitsSchema = z
  .string()
  .trim()
  .regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits");

const roleEnum = z.enum(ALL_ROLES as [RoleId, ...RoleId[]]);
const permEnum = z.enum(ALL_PERMS as [Perm, ...Perm[]]);
const kdsStationEnum = z.enum(KDS_STATIONS);
const teamEnum = z.enum(["front", "counter", "kitchen", "delivery"]);

export const createStaffSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  phone: z.string().trim().max(32).optional().default(""),
  title: z.string().trim().min(1, "Job title is required").max(80),
  role: roleEnum,
  workplaceStation: z.string().trim().max(60).optional().default(""),
  kdsStation: kdsStationEnum.nullable().optional(),
  team: teamEnum.optional(),
  hourlyRate: z.number().int().min(0).max(100_000).optional().default(0),
  photoUrl: photoUrlSchema.optional().default(""),
  pin: pinDigitsSchema.optional(),
  extraPerms: z.array(permEnum).optional().default([]),
  revokedPerms: z.array(permEnum).optional().default([]),
  shift: shiftWindowSchema.nullable().optional(),
});

export const updateStaffSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100).optional(),
  phone: z.string().trim().max(32).optional(),
  title: z.string().trim().min(1, "Job title is required").max(80).optional(),
  role: roleEnum.optional(),
  workplaceStation: z.string().trim().max(60).optional(),
  kdsStation: kdsStationEnum.nullable().optional(),
  team: teamEnum.optional(),
  hourlyRate: z.number().int().min(0).max(100_000).optional(),
  photoUrl: photoUrlSchema.optional(),
  extraPerms: z.array(permEnum).optional(),
  revokedPerms: z.array(permEnum).optional(),
  active: z.boolean().optional(),
  shift: shiftWindowSchema.nullable().optional(),
});

export const resetPinSchema = z.object({
  pin: pinDigitsSchema.optional(),
  currentPin: pinDigitsSchema.optional(),
});

export const punchStaffSchema = z.object({
  action: z.enum(["clock_in", "break_start", "break_end", "clock_out"]),
});

export const payrollQuerySchema = z
  .object({
    from: z.string().regex(DATE_RE, "from must be YYYY-MM-DD").optional(),
    to: z.string().regex(DATE_RE, "to must be YYYY-MM-DD").optional(),
    format: z.enum(["json", "xlsx", "csv"]).optional().default("json"),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: "from date must not be after to date",
    path: ["to"],
  });

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type ResetPinInput = z.infer<typeof resetPinSchema>;
export type PunchStaffInput = z.infer<typeof punchStaffSchema>;
export type PayrollQueryInput = z.infer<typeof payrollQuerySchema>;
