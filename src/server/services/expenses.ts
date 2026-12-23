import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import type { CatId, ExpenseBranch, PayId, UpcomingBill } from "@/lib/expenses-data";
import { newId } from "@/lib/id";
import type {
  CreateExpenseInput,
  DecideExpenseInput,
  PayExpenseInput,
  UpdateExpenseInput,
} from "@/lib/validators/expenses";
import { consumeApprovalToken, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  cashDrawerMoves,
  expensePayments,
  expenses,
  notifications,
  settings,
  staffMembers,
  type ExpensePaymentRow,
  type ExpenseRow,
} from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { requireOpenShift } from "./shifts";

const KARACHI_TZ = "Asia/Karachi";
const KARACHI_OFFSET_MS = 5 * 3_600_000;
const KARACHI_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: KARACHI_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function karachiParts(epochMs: number): { year: number; month: number; day: number } {
  const parts = KARACHI_DATE_FMT.formatToParts(new Date(epochMs));
  let year = 0;
  let month = 1;
  let day = 1;
  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
  }
  return { year, month, day };
}

function karachiMidnightMs(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) - KARACHI_OFFSET_MS;
}

function parseExpenseApprovalAbove(prefsJson: string | null | undefined): number {
  if (!prefsJson) return 0;
  try {
    const parsed = JSON.parse(prefsJson) as { expenseApprovalAbove?: unknown };
    const value = Number(parsed?.expenseApprovalAbove);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function assertNotBlobUrl(url: string | undefined): void {
  if (url && url.trim().toLowerCase().startsWith("blob:")) {
    throw new ApiError(400, "INVALID_RECEIPT_URL", "Receipt must be uploaded before saving");
  }
}

function insertPendingExpenseNotification(
  tx: PosTx,
  opts: { branchId: string; expenseId: string; title: string; amount: number; submittedByName: string; now: number },
): void {
  tx.insert(notifications)
    .values({
      id: newId(),
      branchId: opts.branchId,
      kind: "expense_pending",
      severity: "warn",
      title: "Expense approval needed",
      body: `${opts.submittedByName || "Staff"} requested Rs ${opts.amount.toLocaleString("en-PK")} for ${opts.title}`,
      href: "/expenses/approvals",
      entityType: "expense",
      entityId: opts.expenseId,
      dedupKey: `expense_pending:${opts.expenseId}`,
      targetRolesJson: JSON.stringify(["manager"]),
      createdAt: opts.now,
    })
    .onConflictDoNothing()
    .run();
}

function resolvePendingExpenseNotification(
  tx: PosTx,
  opts: { branchId: string; expenseId: string; now: number },
): boolean {
  const res = tx
    .update(notifications)
    .set({ resolvedAt: opts.now })
    .where(
      and(
        eq(notifications.branchId, opts.branchId),
        eq(notifications.dedupKey, `expense_pending:${opts.expenseId}`),
        isNull(notifications.resolvedAt),
      ),
    )
    .run();
  return res.changes > 0;
}

export interface ExpensePaymentDto {
  id: string;
  expenseId: string;
  amount: number;
  payMethod: PayId;
  cashDrawerMoveId: string | null;
  actorId: string;
  note: string;
  createdAt: number;
}

export interface ExpenseDto {
  id: string;
  branchId: string;
  title: string;
  vendor: string;
  category: CatId;
  payMethod: PayId;
  amount: number;
  paidAmount: number;
  owedAmount: number;
  dueBy: number | null;
  isRecurring: boolean;
  recurringKey: string | null;
  hasReceipt: boolean;
  receiptUrl: string;
  note: string;
  status: ExpenseRow["status"];
  submittedById: string | null;
  submittedByName: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: number | null;
  businessDate: string;
  spentAt: number;
  createdAt: number;
  updatedAt: number;
  payments: ExpensePaymentDto[];
}

export interface ExpensesListResponse {
  expenses: ExpenseDto[];
  requests: ExpenseDto[];
  rejected: ExpenseDto[];
}

/* ------------------------------------------------------------ RBAC helpers */

export function canManageExpenses(auth: AuthContext): boolean {
  return (
    auth.member.role === "manager" ||
    auth.perms.has("reports") ||
    auth.perms.has("staff")
  );
}

export function canReadExpenses(auth: AuthContext): boolean {
  return canManageExpenses(auth) || auth.perms.has("drawer");
}

export function canSubmitExpenseRequest(auth: AuthContext): boolean {
  return (
    auth.member.role !== "rider" ||
    auth.perms.has("orders") ||
    auth.perms.has("reports") ||
    auth.perms.has("drawer") ||
    auth.perms.has("menu") ||
    auth.perms.has("staff")
  );
}

/* ------------------------------------------------------------ DTO helpers */

function toPaymentDto(row: ExpensePaymentRow): ExpensePaymentDto {
  return {
    id: row.id,
    expenseId: row.expenseId,
    amount: row.amount,
    payMethod: row.payMethod,
    cashDrawerMoveId: row.cashDrawerMoveId,
    actorId: row.actorId,
    note: row.note,
    createdAt: row.createdAt,
  };
}

function hydrateExpenses(tx: PosDbOrTx, rows: readonly ExpenseRow[]): ExpenseDto[] {
  if (rows.length === 0) return [];

  const expenseIds = rows.map((r) => r.id);
  const paymentRows = tx
    .select()
    .from(expensePayments)
    .where(inArray(expensePayments.expenseId, expenseIds))
    .orderBy(asc(expensePayments.createdAt))
    .all();

  const paymentsByExpense = new Map<string, ExpensePaymentDto[]>();
  for (const p of paymentRows) {
    const list = paymentsByExpense.get(p.expenseId);
    const dto = toPaymentDto(p);
    if (list) list.push(dto);
    else paymentsByExpense.set(p.expenseId, [dto]);
  }

  const staffIds = [
    ...new Set(
      rows.flatMap((r) => [r.submittedById, r.decidedById].filter((id): id is string => Boolean(id))),
    ),
  ];
  const staffRows = staffIds.length
    ? tx
        .select({ id: staffMembers.id, name: staffMembers.name })
        .from(staffMembers)
        .where(inArray(staffMembers.id, staffIds))
        .all()
    : [];
  const staffNameById = new Map(staffRows.map((s) => [s.id, s.name]));

  return rows.map((row) => ({
    id: row.id,
    branchId: row.branchId,
    title: row.title,
    vendor: row.vendor,
    category: row.category,
    payMethod: row.payMethod,
    amount: row.amount,
    paidAmount: row.paidAmount,
    owedAmount: Math.max(0, row.amount - row.paidAmount),
    dueBy: row.dueBy,
    isRecurring: row.isRecurring === 1,
    recurringKey: row.recurringKey,
    hasReceipt: row.hasReceipt === 1,
    receiptUrl: row.receiptUrl,
    note: row.note,
    status: row.status,
    submittedById: row.submittedById,
    submittedByName:
      row.submittedByName || (row.submittedById ? (staffNameById.get(row.submittedById) ?? "") : ""),
    decidedById: row.decidedById,
    decidedByName: row.decidedById ? (staffNameById.get(row.decidedById) ?? null) : null,
    decidedAt: row.decidedAt,
    businessDate: row.businessDate,
    spentAt: row.spentAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    payments: paymentsByExpense.get(row.id) ?? [],
  }));
}

function getBranchExpenseOrThrow(tx: PosDbOrTx, branchId: string, expenseId: string): ExpenseRow {
  const row = tx
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.id, expenseId),
        eq(expenses.branchId, branchId),
        isNull(expenses.deletedAt),
      ),
    )
    .get();
  if (!row) {
    throw new ApiError(404, "EXPENSE_NOT_FOUND", `Expense "${expenseId}" not found`);
  }
  return row;
}

/* ------------------------------------------------------------ Core payout link */

/**
 * Synchronously records a payment toward an approved expense.
 * When `payMethod === "drawer"`, enforces an open shift (`409 SHIFT_REQUIRED`),
 * enforces `drawer` perm or scoped manager approval token, and inserts a 1-to-1
 * `cash_drawer_moves` row (`kind: "cash_out"`, `expenseId: expense.id`).
 */
export function recordExpensePaymentTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    expense: ExpenseRow;
    amount: number;
    payMethod: PayId;
    note?: string;
    approvalToken?: string | null;
  },
): {
  paymentRow: ExpensePaymentRow;
  updatedExpenseRow: ExpenseRow;
  cashDrawerMoveId: string | null;
} {
  const { auth, expense, amount, payMethod } = opts;
  const note = (opts.note ?? "").trim();

  if (expense.status !== "approved") {
    throw new ApiError(
      409,
      "EXPENSE_NOT_APPROVED",
      "Only approved expenses can receive payments",
    );
  }

  const remaining = expense.amount - expense.paidAmount;
  if (amount <= 0) {
    throw new ApiError(400, "INVALID_PAYMENT_AMOUNT", "Payment amount must be greater than zero");
  }
  if (amount > remaining) {
    throw new ApiError(
      400,
      "PAYMENT_EXCEEDS_OWED",
      `Payment amount exceeds remaining balance of Rs ${remaining}`,
      { remaining, requested: amount },
    );
  }

  const now = Date.now();
  let cashDrawerMoveId: string | null = null;
  let approvedById: string | null = null;

  if (payMethod === "drawer") {
    const shift = requireOpenShift(tx, auth.branchId);
    if (!auth.perms.has("drawer")) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "drawer",
        entityId: expense.id,
        amount,
        params: { payMethod: "drawer" },
      });
      approvedById = consumed.approvedById;
    }

    const moveId = newId();
    tx.insert(cashDrawerMoves)
      .values({
        id: moveId,
        branchId: auth.branchId,
        shiftId: shift.id,
        kind: "cash_out",
        amount,
        reason: `Expense: ${expense.title} (${expense.vendor})`,
        expenseId: expense.id,
        actorId: auth.member.id,
        approvedById,
        createdAt: now,
      })
      .run();

    cashDrawerMoveId = moveId;
  }

  const paymentId = newId();
  tx.insert(expensePayments)
    .values({
      id: paymentId,
      branchId: auth.branchId,
      expenseId: expense.id,
      amount,
      payMethod,
      cashDrawerMoveId,
      actorId: auth.member.id,
      note,
      createdAt: now,
    })
    .run();

  tx.update(expenses)
    .set({
      paidAmount: expense.paidAmount + amount,
      updatedAt: now,
    })
    .where(eq(expenses.id, expense.id))
    .run();

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    approvedById,
    kind: "expense_paid",
    entityType: "expense",
    entityId: expense.id,
    amount,
    reason: note || null,
    summary: `Paid Rs ${amount} toward "${expense.title}" (${expense.vendor}) via ${payMethod}`,
    meta: { paymentId, payMethod, cashDrawerMoveId },
  });

  const paymentRow = tx
    .select()
    .from(expensePayments)
    .where(eq(expensePayments.id, paymentId))
    .get()!;
  const updatedExpenseRow = tx
    .select()
    .from(expenses)
    .where(eq(expenses.id, expense.id))
    .get()!;

  return { paymentRow, updatedExpenseRow, cashDrawerMoveId };
}

/* ------------------------------------------------------------ Queries & mutations */

export function listBranchExpenses(db: PosDb, branchId: string): ExpensesListResponse {
  const rows = db
    .select()
    .from(expenses)
    .where(and(eq(expenses.branchId, branchId), isNull(expenses.deletedAt)))
    .orderBy(desc(expenses.spentAt), desc(expenses.createdAt))
    .all();

  const hydrated = hydrateExpenses(db, rows);

  return {
    expenses: hydrated.filter((e) => e.status === "approved"),
    requests: hydrated
      .filter((e) => e.status === "pending")
      .sort((a, b) => b.createdAt - a.createdAt),
    rejected: hydrated
      .filter((e) => e.status === "rejected")
      .sort((a, b) => (b.decidedAt ?? b.updatedAt) - (a.decidedAt ?? a.updatedAt)),
  };
}

export function createExpenseTx(
  tx: PosTx,
  opts: { auth: AuthContext; input: CreateExpenseInput; approvalToken?: string | null },
): { expense: ExpenseDto; cashDrawerMoveId: string | null; notificationCreated: boolean } {
  const { auth, input } = opts;
  assertNotBlobUrl(input.receiptUrl);
  const now = Date.now();
  const isManagerial = canManageExpenses(auth);

  const settingsRow = tx
    .select({ dayClosesAt: settings.dayClosesAt, prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, auth.branchId))
    .get();
  const approvalThreshold = parseExpenseApprovalAbove(settingsRow?.prefsJson);

  const managerRequestsApproval =
    input.status === "pending" ||
    input.needsApproval === true ||
    (approvalThreshold > 0 &&
      input.amount > approvalThreshold &&
      input.requestApproval !== false);

  const status: ExpenseRow["status"] =
    isManagerial && !managerRequestsApproval ? "approved" : "pending";

  const spentAt = input.spentAt ?? now;
  const businessDate = getBusinessDate(spentAt, settingsRow?.dayClosesAt ?? "04:00", KARACHI_TZ);

  const expenseId = input.id ?? newId();
  const initialPaid = status === "pending" ? 0 : (input.paidAmount ?? input.amount);
  const hasReceipt = input.hasReceipt || Boolean(input.receiptUrl.trim());
  const vendor = input.vendor.trim() || "Not given";

  // Insert with paidAmount: 0 first, then apply payment via recordExpensePaymentTx so
  // drawer shift checks & 1-to-1 cash_drawer_moves roll back atomically on failure.
  tx.insert(expenses)
    .values({
      id: expenseId,
      branchId: auth.branchId,
      title: input.title,
      vendor,
      category: input.category,
      payMethod: input.payMethod,
      amount: input.amount,
      paidAmount: 0,
      dueBy: input.dueBy ?? null,
      isRecurring: input.isRecurring ? 1 : 0,
      recurringKey: input.recurringKey ?? null,
      hasReceipt: hasReceipt ? 1 : 0,
      receiptUrl: input.receiptUrl,
      note: input.note,
      status,
      submittedById: auth.member.id,
      submittedByName: auth.member.name,
      decidedById: status === "approved" ? auth.member.id : null,
      decidedAt: status === "approved" ? now : null,
      businessDate,
      spentAt,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const inserted = getBranchExpenseOrThrow(tx, auth.branchId, expenseId);
  let cashDrawerMoveId: string | null = null;
  let notificationCreated = false;

  if (status === "approved" && initialPaid > 0) {
    const payOut = recordExpensePaymentTx(tx, {
      auth,
      expense: inserted,
      amount: initialPaid,
      payMethod: input.payMethod,
      note: initialPaid < input.amount ? "Initial payment" : "Paid in full",
      approvalToken: opts.approvalToken,
    });
    cashDrawerMoveId = payOut.cashDrawerMoveId;
  } else if (status === "pending") {
    insertPendingExpenseNotification(tx, {
      branchId: auth.branchId,
      expenseId,
      title: input.title,
      amount: input.amount,
      submittedByName: auth.member.name,
      now,
    });
    notificationCreated = true;
  }

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: status === "pending" ? "expense_requested" : "expense_created",
    entityType: "expense",
    entityId: expenseId,
    amount: input.amount,
    summary:
      status === "pending"
        ? `Requested expense "${input.title}" (Rs ${input.amount}) from ${vendor}`
        : `Recorded expense "${input.title}" (Rs ${input.amount}, paid Rs ${initialPaid})`,
    meta: {
      status,
      payMethod: input.payMethod,
      initialPaid,
      recurringKey: input.recurringKey ?? null,
      cashDrawerMoveId,
      approvalThreshold,
    },
  });

  const finalRow = getBranchExpenseOrThrow(tx, auth.branchId, expenseId);
  const [hydrated] = hydrateExpenses(tx, [finalRow]);
  return { expense: hydrated!, cashDrawerMoveId, notificationCreated };
}

export function decideExpenseTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    expenseId: string;
    input: DecideExpenseInput;
    approvalToken?: string | null;
  },
): {
  expense: ExpenseDto;
  cashDrawerMoveId: string | null;
  notificationEvent: "created" | "resolved" | null;
} {
  const { auth, expenseId, input } = opts;
  if (!canManageExpenses(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to approve or reject expenses is required");
  }

  const existing = getBranchExpenseOrThrow(tx, auth.branchId, expenseId);
  const now = Date.now();
  let cashDrawerMoveId: string | null = null;
  let notificationEvent: "created" | "resolved" | null = null;
  let auditReason: string | null = null;

  if (input.decision === "approved") {
    if (existing.status !== "pending") {
      throw new ApiError(
        409,
        "EXPENSE_ALREADY_DECIDED",
        `Cannot approve an expense with status "${existing.status}"`,
      );
    }

    const payMethod: PayId = input.payMethod ?? existing.payMethod;
    const payNow = input.payNow ?? existing.amount;
    if (payNow > existing.amount) {
      throw new ApiError(
        400,
        "PAYMENT_EXCEEDS_OWED",
        `Payment amount exceeds remaining balance of Rs ${existing.amount}`,
        { remaining: existing.amount, requested: payNow },
      );
    }

    const approvalNote = (input.note ?? "").trim();
    auditReason = approvalNote || null;
    const nextNote = approvalNote
      ? [existing.note, approvalNote].filter(Boolean).join(" · ")
      : existing.note;

    tx.update(expenses)
      .set({
        status: "approved",
        payMethod,
        note: nextNote,
        decidedById: auth.member.id,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(expenses.id, existing.id))
      .run();

    const approvedRow = getBranchExpenseOrThrow(tx, auth.branchId, existing.id);
    if (payNow > 0) {
      const payOut = recordExpensePaymentTx(tx, {
        auth,
        expense: approvedRow,
        amount: payNow,
        payMethod,
        note: `Approved payout by ${auth.member.name}`,
        approvalToken: opts.approvalToken,
      });
      cashDrawerMoveId = payOut.cashDrawerMoveId;
    }

    if (resolvePendingExpenseNotification(tx, { branchId: auth.branchId, expenseId: existing.id, now })) {
      notificationEvent = "resolved";
    }
  } else if (input.decision === "rejected") {
    if (existing.status !== "pending") {
      throw new ApiError(
        409,
        "EXPENSE_ALREADY_DECIDED",
        `Cannot reject an expense with status "${existing.status}"`,
      );
    }

    const reason = (input.rejectionReason ?? input.note ?? "").trim();
    auditReason = reason || null;
    const nextNote = reason
      ? [existing.note, `Rejected: ${reason}`].filter(Boolean).join(" · ")
      : existing.note;

    tx.update(expenses)
      .set({
        status: "rejected",
        note: nextNote,
        decidedById: auth.member.id,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(expenses.id, existing.id))
      .run();

    if (resolvePendingExpenseNotification(tx, { branchId: auth.branchId, expenseId: existing.id, now })) {
      notificationEvent = "resolved";
    }
  } else {
    // Restore rejected -> pending
    if (existing.status !== "rejected") {
      throw new ApiError(
        409,
        "INVALID_EXPENSE_TRANSITION",
        `Only rejected expenses can be restored to pending`,
      );
    }

    tx.update(expenses)
      .set({
        status: "pending",
        decidedById: null,
        decidedAt: null,
        updatedAt: now,
      })
      .where(eq(expenses.id, existing.id))
      .run();

    insertPendingExpenseNotification(tx, {
      branchId: auth.branchId,
      expenseId: existing.id,
      title: existing.title,
      amount: existing.amount,
      submittedByName: existing.submittedByName,
      now,
    });
    notificationEvent = "created";
  }

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "expense_decided",
    entityType: "expense",
    entityId: existing.id,
    amount: existing.amount,
    reason: auditReason,
    summary: `Expense "${existing.title}" marked ${input.decision}`,
    meta: { from: existing.status, to: input.decision, cashDrawerMoveId, rejectionReason: input.decision === "rejected" ? auditReason : null },
  });

  const finalRow = getBranchExpenseOrThrow(tx, auth.branchId, existing.id);
  const [hydrated] = hydrateExpenses(tx, [finalRow]);
  return { expense: hydrated!, cashDrawerMoveId, notificationEvent };
}

export function payExpenseTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    expenseId: string;
    input: PayExpenseInput;
    approvalToken?: string | null;
  },
): { expense: ExpenseDto; payment: ExpensePaymentDto; cashDrawerMoveId: string | null } {
  const { auth, expenseId, input } = opts;
  if (!canManageExpenses(auth) && !auth.perms.has("drawer")) {
    throw new ApiError(403, "FORBIDDEN", "Permission to record expense payments is required");
  }

  const existing = getBranchExpenseOrThrow(tx, auth.branchId, expenseId);
  const { paymentRow, updatedExpenseRow, cashDrawerMoveId } = recordExpensePaymentTx(tx, {
    auth,
    expense: existing,
    amount: input.amount,
    payMethod: input.payMethod,
    note: input.note,
    approvalToken: opts.approvalToken,
  });

  const [hydrated] = hydrateExpenses(tx, [updatedExpenseRow]);
  return {
    expense: hydrated!,
    payment: toPaymentDto(paymentRow),
    cashDrawerMoveId,
  };
}

export function updateExpense(
  db: PosDb,
  opts: { auth: AuthContext; input: UpdateExpenseInput },
): ExpenseDto {
  const { auth, input } = opts;
  if (!canManageExpenses(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to edit expenses is required");
  }
  assertNotBlobUrl(input.receiptUrl);

  const updated = db.transaction((tx) => {
    const existing = getBranchExpenseOrThrow(tx, auth.branchId, input.id);
    const now = Date.now();
    const amountChanging = input.amount !== undefined && input.amount !== existing.amount;
    const payMethodChanging = input.payMethod !== undefined && input.payMethod !== existing.payMethod;

    if (existing.paidAmount > 0 && (amountChanging || payMethodChanging)) {
      throw new ApiError(
        409,
        "EXPENSE_ALREADY_PAID",
        "Amount and payment method cannot be changed after a payment has been recorded",
      );
    }

    const values: Partial<typeof expenses.$inferInsert> = {
      updatedAt: now,
    };

    if (input.title !== undefined) values.title = input.title;
    if (input.vendor !== undefined) values.vendor = input.vendor;
    if (input.category !== undefined) values.category = input.category;
    if (input.amount !== undefined) values.amount = input.amount;
    if (input.payMethod !== undefined) values.payMethod = input.payMethod;
    if (input.dueBy !== undefined) values.dueBy = input.dueBy;
    if (input.isRecurring !== undefined) values.isRecurring = input.isRecurring ? 1 : 0;
    if (input.hasReceipt !== undefined) values.hasReceipt = input.hasReceipt ? 1 : 0;
    if (input.receiptUrl !== undefined) {
      values.receiptUrl = input.receiptUrl;
      if (input.receiptUrl.trim()) values.hasReceipt = 1;
    }
    if (input.note !== undefined) values.note = input.note;
    if (input.spentAt !== undefined) {
      values.spentAt = input.spentAt;
      const settingsRow = tx
        .select({ dayClosesAt: settings.dayClosesAt })
        .from(settings)
        .where(eq(settings.branchId, auth.branchId))
        .get();
      values.businessDate = getBusinessDate(
        input.spentAt,
        settingsRow?.dayClosesAt ?? "04:00",
        KARACHI_TZ,
      );
    }

    tx.update(expenses).set(values).where(eq(expenses.id, existing.id)).run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "expense_updated",
      entityType: "expense",
      entityId: existing.id,
      amount: input.amount ?? existing.amount,
      summary: `Updated expense "${input.title ?? existing.title}"`,
    });

    const row = getBranchExpenseOrThrow(tx, auth.branchId, existing.id);
    const [hydrated] = hydrateExpenses(tx, [row]);
    return hydrated!;
  });

  publishPosEvent(auth.branchId, "expense.updated", { id: updated.id, action: "updated" });
  return updated;
}

export function deleteExpense(
  db: PosDb,
  opts: { auth: AuthContext; expenseId: string },
): { id: string; deleted: true } {
  const { auth, expenseId } = opts;
  if (!canManageExpenses(auth)) {
    throw new ApiError(403, "FORBIDDEN", "Permission to delete expenses is required");
  }

  const outcome = db.transaction((tx) => {
    const existing = getBranchExpenseOrThrow(tx, auth.branchId, expenseId);

    const drawerPayment = tx
      .select({ id: expensePayments.id, cashDrawerMoveId: expensePayments.cashDrawerMoveId })
      .from(expensePayments)
      .where(
        and(
          eq(expensePayments.expenseId, existing.id),
          isNotNull(expensePayments.cashDrawerMoveId),
        ),
      )
      .get();

    if (drawerPayment) {
      throw new ApiError(
        409,
        "EXPENSE_HAS_DRAWER_PAYOUT",
        "Expenses paid from the cash drawer cannot be deleted; record a cash-in adjustment instead",
      );
    }

    const now = Date.now();
    tx.update(expenses)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(expenses.id, existing.id))
      .run();

    const notificationResolved = resolvePendingExpenseNotification(tx, {
      branchId: auth.branchId,
      expenseId: existing.id,
      now,
    });

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "expense_deleted",
      entityType: "expense",
      entityId: existing.id,
      amount: existing.amount,
      summary: `Deleted expense "${existing.title}"`,
    });

    return { id: existing.id, deleted: true as const, notificationResolved };
  });

  publishPosEvent(auth.branchId, "expense.updated", { id: outcome.id, action: "deleted" });
  if (outcome.notificationResolved) {
    publishPosEvent(auth.branchId, "notification.updated", {
      kind: "expense_pending",
      entityId: outcome.id,
      resolved: true,
    });
  }
  return { id: outcome.id, deleted: true };
}

function toExpenseBranch(branchId: string): ExpenseBranch {
  return branchId || "main";
}

function slugPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20) || "item";
}

function clampedMonthDueMs(year: number, monthIndex: number, dayOfMonth: number): number {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return karachiMidnightMs(year, monthIndex + 1, Math.min(dayOfMonth, lastDay));
}

/**
 * Upcoming bills derived strictly from real approved SQLite expenses (Asia/Karachi dates):
 * 1) Unpaid or partially paid credit expenses carrying a `dueBy` timestamp (`id: due-<expenseId>`)
 * 2) Next monthly cycle of recurring expenses (`isRecurring = 1`) not yet recorded for that cycle
 */
export function getUpcomingBranchBills(
  db: PosDb,
  branchId: string,
): { bills: UpcomingBill[] } {
  const rows = db
    .select({
      id: expenses.id,
      branchId: expenses.branchId,
      title: expenses.title,
      vendor: expenses.vendor,
      category: expenses.category,
      amount: expenses.amount,
      paidAmount: expenses.paidAmount,
      dueBy: expenses.dueBy,
      isRecurring: expenses.isRecurring,
      recurringKey: expenses.recurringKey,
      spentAt: expenses.spentAt,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.branchId, branchId),
        eq(expenses.status, "approved"),
        isNull(expenses.deletedAt),
      ),
    )
    .orderBy(desc(expenses.spentAt))
    .all();

  const paidKeys = new Set(
    rows.map((r) => r.recurringKey).filter((k): k is string => Boolean(k)),
  );

  const todayParts = karachiParts(Date.now());
  const todayMidnight = karachiMidnightMs(todayParts.year, todayParts.month, todayParts.day);

  const bills: UpcomingBill[] = [];

  // 1) Open credit / unpaid balances with an explicit due date
  for (const row of rows) {
    if (row.paidAmount < row.amount && row.dueBy != null) {
      bills.push({
        id: `due-${row.id}`,
        what: row.title,
        who: row.vendor,
        cat: row.category,
        branch: toExpenseBranch(row.branchId),
        due: row.dueBy,
        amount: row.amount - row.paidAmount,
      });
    }
  }

  // 2) Next monthly cycle for each recurring expense series (latest occurrence only)
  const latestRecurringByKey = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.isRecurring !== 1) continue;
    const rawKey = row.recurringKey?.replace(/-\d{4}-\d{1,2}$/, "");
    const baseKey = (
      rawKey && rawKey.length > 0
        ? rawKey
        : `${row.category}-${slugPart(row.vendor)}-${slugPart(row.title)}`
    ).slice(0, 64);
    if (!latestRecurringByKey.has(baseKey)) {
      latestRecurringByKey.set(baseKey, row);
    }
  }

  for (const [baseKey, row] of latestRecurringByKey.entries()) {
    const lastParts = karachiParts(row.spentAt);
    const dayOfMonth = lastParts.day;
    let year = lastParts.year;
    let monthIndex = lastParts.month; // 1-indexed month acts as 0-indexed next month

    if (monthIndex > 11) {
      monthIndex = 0;
      year += 1;
    }

    let dueMs = clampedMonthDueMs(year, monthIndex, dayOfMonth);
    while (dueMs < todayMidnight) {
      monthIndex += 1;
      if (monthIndex > 11) {
        monthIndex = 0;
        year += 1;
      }
      dueMs = clampedMonthDueMs(year, monthIndex, dayOfMonth);
    }

    const dueParts = karachiParts(dueMs);
    const cycleId = `${baseKey}-${dueParts.year}-${dueParts.month}`;
    const alreadySameMonth =
      lastParts.year === dueParts.year && lastParts.month === dueParts.month;

    if (!paidKeys.has(cycleId) && !alreadySameMonth) {
      bills.push({
        id: cycleId,
        what: row.title,
        who: row.vendor,
        cat: row.category,
        branch: toExpenseBranch(row.branchId),
        due: dueMs,
        amount: row.amount,
      });
    }
  }

  bills.sort((a, b) => a.due - b.due || b.amount - a.amount);
  return { bills };
}
