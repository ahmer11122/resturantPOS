import { z } from "zod";

export const tableStatusSchema = z.enum([
  "available",
  "occupied",
  "billing",
  "reserved",
  "cleaning",
]);

export const floorDecorSchema = z.object({
  label: z.string().trim().min(1).max(60),
  x: z.number().int().min(0).max(2000),
  y: z.number().int().min(0).max(2000),
  w: z.number().int().min(1).max(2000),
  h: z.number().int().min(1).max(2000),
});

export const floorAreaInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  prefix: z.string().trim().min(1).max(8),
  decor: z.array(floorDecorSchema).optional().default([]),
});

export const floorTableInputSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  areaId: z.string().trim().min(1).max(64),
  tableNo: z.string().trim().min(1).max(20),
  seats: z.number().int().min(1).max(40),
  cx: z.number().int().min(0).max(2000),
  cy: z.number().int().min(0).max(2000),
});

export const saveFloorLayoutSchema = z.object({
  areas: z.array(floorAreaInputSchema).min(1),
  tables: z.array(floorTableInputSchema),
});

export const updateTableStatusSchema = z.object({
  status: tableStatusSchema,
  guests: z.number().int().min(1).max(50).nullable().optional(),
  assignedServerId: z.string().trim().min(1).max(64).nullable().optional(),
});

export const transferTableSchema = z.object({
  toTableId: z.string().trim().min(1).max(64),
});

export const mergeTablesSchema = z.object({
  secondaryTableIds: z.array(z.string().trim().min(1).max(64)).min(1),
});

export const reservationStatusSchema = z.enum([
  "booked",
  "confirmed",
  "arrived",
  "completed",
  "no-show",
  "cancelled",
]);

export const createReservationSchema = z
  .object({
    tableId: z.string().trim().min(1).max(64).nullable().optional(),
    tableNo: z.string().trim().min(1).max(20).optional(),
    customerName: z.string().trim().min(1).max(120),
    phone: z.string().trim().max(40).optional().default(""),
    guests: z.number().int().min(1).max(60),
    startsAt: z.number().int().positive(),
    endsAt: z.number().int().positive(),
    source: z.string().trim().max(40).optional().default("Phone"),
    occasion: z.string().trim().max(60).nullable().optional(),
    note: z.string().trim().max(300).optional().default(""),
    depositAmount: z.number().int().min(0).max(1_000_000).optional().default(0),
    depositPaid: z.boolean().optional().default(false),
  })
  .refine((v) => v.endsAt > v.startsAt, {
    message: "Reservation end time must be after start time",
    path: ["endsAt"],
  });

export const updateReservationSchema = z
  .object({
    tableId: z.string().trim().min(1).max(64).nullable().optional(),
    tableNo: z.string().trim().min(1).max(20).optional(),
    customerName: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    guests: z.number().int().min(1).max(60).optional(),
    startsAt: z.number().int().positive().optional(),
    endsAt: z.number().int().positive().optional(),
    status: reservationStatusSchema.optional(),
    source: z.string().trim().max(40).optional(),
    occasion: z.string().trim().max(60).nullable().optional(),
    note: z.string().trim().max(300).optional(),
    depositAmount: z.number().int().min(0).max(1_000_000).optional(),
    depositPaid: z.boolean().optional(),
  })
  .refine(
    (v) => v.startsAt === undefined || v.endsAt === undefined || v.endsAt > v.startsAt,
    {
      message: "Reservation end time must be after start time",
      path: ["endsAt"],
    },
  );

export type SaveFloorLayoutInput = z.infer<typeof saveFloorLayoutSchema>;
export type UpdateTableStatusInput = z.infer<typeof updateTableStatusSchema>;
export type CreateReservationInput = z.infer<typeof createReservationSchema>;
export type UpdateReservationInput = z.infer<typeof updateReservationSchema>;
