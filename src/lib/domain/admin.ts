import { z } from "zod";
import { parseAccounts, serialiseAccounts } from "@/lib/billing/accounts";
import { normaliseWhatsapp } from "@/lib/format";
import type { Operation } from "@/lib/pipeline/execute";
import { conflict, invalid, notFound } from "@/lib/pipeline/errors";
import { EXPENSE_CATEGORIES, ROLES, SETTING_DEFAULTS, STAFF_STATUSES, type Expense, type StaffMember } from "@/lib/schema";
import { findRow } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";
import { isoDate, optionalText, positiveMoney, reason } from "./common";

// ───────────────────────────── expenses ─────────────────────────────

const expenseInput = z.object({
  date: isoDate,
  category: z.enum(EXPENSE_CATEGORIES),
  parent_company: optionalText(80),
  amount: positiveMoney,
  related_package_id: optionalText(40),
  invoice_ref: optionalText(80),
  notes: optionalText(500),
});

export const recordExpense: Operation<z.infer<typeof expenseInput>, { expense: Expense }> = {
  name: "expense.record",
  permission: "expenses.write",
  input: expenseInput,
  plan({ input, snapshot, tx, actor, now, tz }) {
    if (input.date > todayIn(tz, now)) throw invalid("Expense date cannot be in the future.");
    if (input.related_package_id && !findRow(snapshot.packages, "package_id", input.related_package_id)) {
      throw invalid(`Package ${input.related_package_id} does not exist.`);
    }
    const expense = tx.insert("expenses", { expense_id: tx.nextId("expenses"), ...input, recorded_by: actor.staffId });
    tx.audit({ action: "expense.record", targetType: "expense", targetId: expense.expense_id, after: expense });
    return { expense };
  },
  recover({ snapshot, requestId }) {
    return { expense: snapshot.expenses.find((e) => e.data.request_id === requestId)!.data };
  },
};

export const REVERSAL_NOTE = /^reverses:(\S+)/;

const reverseExpenseInput = z.object({ expense_id: z.string().trim().min(1), reason });

export const reverseExpense: Operation<z.infer<typeof reverseExpenseInput>, { expense: Expense }> = {
  name: "expense.reverse",
  permission: "expenses.write",
  input: reverseExpenseInput,
  plan({ input, snapshot, tx, actor, now, tz }) {
    const orig = findRow(snapshot.expenses, "expense_id", input.expense_id)?.data;
    if (!orig) throw notFound(`Expense ${input.expense_id} not found.`);
    if (orig.amount < 0) throw invalid("A reversal cannot itself be reversed.");
    if (snapshot.expenses.some((e) => REVERSAL_NOTE.exec(e.data.notes)?.[1] === orig.expense_id)) {
      throw conflict(`Expense ${orig.expense_id} has already been reversed.`);
    }
    const expense = tx.insert("expenses", {
      ...orig,
      expense_id: tx.nextId("expenses"),
      date: todayIn(tz, now),
      amount: -orig.amount,
      recorded_by: actor.staffId,
      notes: `reverses:${orig.expense_id} ${input.reason}`,
    });
    tx.audit({ action: "expense.reverse", targetType: "expense", targetId: expense.expense_id, before: orig, after: expense, reason: input.reason });
    return { expense };
  },
  recover({ snapshot, requestId }) {
    return { expense: snapshot.expenses.find((e) => e.data.request_id === requestId)!.data };
  },
};

// ───────────────────────────── staff ─────────────────────────────

const staffInput = z.object({
  staff_id: z.string().trim().optional().default(""),
  email: z.string().trim().toLowerCase().pipe(z.email("Not a valid email")),
  name: z.string().trim().min(1, "Name is required").max(80),
  role: z.enum(ROLES),
  status: z.enum(STAFF_STATUSES),
  notes: optionalText(300),
});

export const upsertStaff: Operation<z.infer<typeof staffInput>, { staff: StaffMember }> = {
  name: "staff.upsert",
  permission: "staff.manage",
  input: staffInput,
  plan({ input, snapshot, tx, actor, now, tz }) {
    const clash = snapshot.staff.find((s) => s.data.email.toLowerCase() === input.email && s.data.staff_id !== input.staff_id);
    if (clash) throw conflict(`${input.email} is already ${clash.data.staff_id}.`);

    const activeOwners = snapshot.staff.filter((s) => s.data.role === "owner" && s.data.status === "active");
    if (input.staff_id) {
      const row = findRow(snapshot.staff, "staff_id", input.staff_id);
      if (!row) throw notFound(`Staff ${input.staff_id} not found.`);
      const losesOwner = row.data.role === "owner" && row.data.status === "active" && (input.role !== "owner" || input.status !== "active");
      if (losesOwner && activeOwners.length <= 1) throw invalid("This is the last active owner. Add another owner first.");
      if (row.data.staff_id === actor.staffId && input.status !== "active") throw invalid("You cannot disable your own account.");
      const next = tx.update("staff", row, { ...row.data, ...input, staff_id: row.data.staff_id });
      tx.audit({ action: "staff.update", targetType: "staff", targetId: row.data.staff_id, before: row.data, after: next });
      return { staff: next };
    }
    const staff = tx.insert("staff", { ...input, staff_id: tx.nextId("staff"), added_on: todayIn(tz, now) });
    tx.audit({ action: "staff.create", targetType: "staff", targetId: staff.staff_id, after: staff });
    return { staff };
  },
  recover({ snapshot, input, requestId }) {
    const row = snapshot.staff.find((s) => s.data.request_id === requestId) ?? snapshot.staff.find((s) => s.data.email === input.email);
    return { staff: row!.data };
  },
};

// ───────────────────────────── settings ─────────────────────────────

const SETTING_RULES: Record<string, (v: string) => string | null> = {
  invoice_due_days: (v) => (/^\d{1,2}$/.test(v) && Number(v) <= 60 ? null : "invoice_due_days must be 0–60"),
  invoice_prefix: (v) => (/^[A-Za-z0-9]{1,8}$/.test(v) ? null : "invoice_prefix must be 1–8 letters or digits"),
  currency: (v) => (/^[A-Z]{3}$/.test(v) ? null : "currency must be a 3-letter code, e.g. PKR"),
  app_url: (v) => (v === "" || /^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(v) ? null : "app_url must start with https://"),
  support_whatsapp: (v) => (v === "" || normaliseWhatsapp(v) ? null : "support_whatsapp is not a usable number"),
  support_email: (v) => (v === "" || z.email().safeParse(v).success ? null : "support_email is not a valid email"),
};

const settingsInput = z.object({ values: z.record(z.string(), z.string().trim().max(1000)) });

export const updateSettings: Operation<z.infer<typeof settingsInput>, { changed: string[] }> = {
  name: "settings.update",
  permission: "settings.manage",
  input: settingsInput,
  plan({ input, snapshot, tx }) {
    const changed: string[] = [];
    for (const [key, raw] of Object.entries(input.values)) {
      if (!(key in SETTING_DEFAULTS)) throw invalid(`Unknown setting ${key}.`);
      let value = raw;
      if (key === "support_whatsapp" && value) value = normaliseWhatsapp(value) ?? value;
      if (key === "app_url") value = value.replace(/\/+$/, "");
      if (key === "payment_accounts") {
        const accounts = parseAccounts(value);
        if (value && !accounts.length) throw invalid("Each payment account needs a name and an account number.");
        value = serialiseAccounts(accounts);
      }
      const problem = SETTING_RULES[key]?.(value);
      if (problem) throw invalid(problem);
      const row = findRow(snapshot.settings, "key", key);
      if (row && row.data.value === value) continue;
      if (row) tx.update("settings", row, { ...row.data, value });
      else tx.insert("settings", { key, value, description: SETTING_DEFAULTS[key]!.description });
      tx.audit({ action: "settings.update", targetType: "setting", targetId: key, before: row ? { value: row.data.value } : null, after: { value } });
      changed.push(key);
    }
    return { changed };
  },
  recover() {
    return { changed: [] };
  },
};
