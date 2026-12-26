import { z } from "zod";
import type { Operation } from "@/lib/pipeline/execute";
import { conflict, forbidden, invalid, notFound } from "@/lib/pipeline/errors";
import { ACCOUNT_STATUSES, CONNECTION_TYPES, type Customer } from "@/lib/schema";
import { findRow, type Row } from "@/lib/snapshot";
import { dayOf, todayIn } from "@/lib/time";
import { hasHistory } from "./derive";
import { email, optionalDate, optionalText, reason, requiredText, whatsapp } from "./common";

const fields = {
  name: requiredText("Name", 100),
  whatsapp,
  email,
  address: optionalText(300),
  area: optionalText(80),
  package_id: z.string().trim().min(1, "Choose a package"),
  connection_type: z.enum(CONNECTION_TYPES).or(z.literal("")).optional().default(""),
  notes: optionalText(500),
  /** This customer's own monthly bill; blank or 0 = the package's price. */
  monthly_price: z
    .union([z.literal(""), z.coerce.number().int("Whole rupees only").min(0).max(10_000_000)])
    .optional()
    .transform((v) => (v === "" || v === undefined ? 0 : v)),
};

export function assertUniqueWhatsapp(customers: Row<Customer>[], number: string, exceptId?: string) {
  const clash = customers.find((c) => c.data.whatsapp === number && c.data.customer_id !== exceptId);
  if (clash)
    throw conflict(
      clash.data.archived_on
        ? `WhatsApp ${number} belongs to archived customer ${clash.data.name} (${clash.data.customer_id}). Restore them instead of adding them again.`
        : `WhatsApp ${number} already belongs to ${clash.data.name} (${clash.data.customer_id}).`,
    );
}

const createInput = z.object({
  ...fields,
  joined_on: optionalDate,
  /** For onboarding a customer whose current term is already paid elsewhere. */
  activated_on: optionalDate,
  expires_on: optionalDate,
});

export const createCustomer: Operation<z.infer<typeof createInput>, { customer: Customer }> = {
  name: "customer.create",
  permission: "customers.write",
  input: createInput,
  plan({ input, snapshot, tx, now, tz }) {
    const pkg = findRow(snapshot.packages, "package_id", input.package_id);
    if (!pkg) throw invalid(`Package ${input.package_id} does not exist.`);
    if (!pkg.data.is_active) throw invalid(`Package ${pkg.data.package_name} is not offered any more.`);
    assertUniqueWhatsapp(snapshot.customers, input.whatsapp);
    if (input.activated_on && input.expires_on && input.expires_on < input.activated_on) throw invalid("Expiry is before activation.");
    const customer = tx.insert("customers", {
      customer_id: tx.nextId("customers"),
      ...input,
      joined_on: input.joined_on || todayIn(tz, now),
      bill_status: "paid",
      last_invoice_no: "",
      account_status: "active",
      billing_day: input.expires_on ? dayOf(input.expires_on) : 0,
      archived_on: "",
    });
    tx.audit({ action: "customer.create", targetType: "customer", targetId: customer.customer_id, after: customer });
    return { customer };
  },
  recover({ snapshot, requestId }) {
    return { customer: snapshot.customers.find((c) => c.data.request_id === requestId)!.data };
  },
};

const updateInput = z.object({
  customer_id: z.string().trim().min(1),
  ...fields,
  /** Manual term correction: owner only, reason required. Payments are the normal way expires_on moves. */
  expires_on: optionalDate,
  reason: z.string().trim().max(500).optional().default(""),
});

export const updateCustomer: Operation<z.infer<typeof updateInput>, { customer: Customer }> = {
  name: "customer.update",
  permission: "customers.write",
  input: updateInput,
  plan({ input, snapshot, tx, actor }) {
    const row = findRow(snapshot.customers, "customer_id", input.customer_id);
    if (!row) throw notFound(`Customer ${input.customer_id} not found.`);
    if (row.data.archived_on) throw invalid(`${row.data.name} is archived. Restore them first.`);
    if (!findRow(snapshot.packages, "package_id", input.package_id)) throw invalid(`Package ${input.package_id} does not exist.`);
    assertUniqueWhatsapp(snapshot.customers, input.whatsapp, input.customer_id);

    const { reason: why, customer_id: _id, ...changes } = input;
    void _id;
    const expiryChanged = (changes.expires_on || "") !== row.data.expires_on && changes.expires_on !== "";
    if (expiryChanged) {
      if (actor.role !== "owner" && actor.role !== "system") throw forbidden("Only the owner can correct an expiry date by hand.");
      if (why.length < 3) throw invalid("Give a reason for changing the expiry date.");
    }
    const next = tx.update("customers", row, {
      ...row.data,
      ...changes,
      expires_on: expiryChanged ? changes.expires_on : row.data.expires_on,
      // A hand-set expiry sets the renewal day too.
      billing_day: expiryChanged ? dayOf(changes.expires_on) : row.data.billing_day,
    });
    tx.audit({
      action: expiryChanged ? "customer.update+expiry" : "customer.update",
      targetType: "customer",
      targetId: row.data.customer_id,
      before: row.data,
      after: next,
      reason: why,
    });
    return { customer: next };
  },
  recover({ snapshot, input }) {
    return { customer: findRow(snapshot.customers, "customer_id", input.customer_id)!.data };
  },
};

const statusInput = z.object({
  customer_id: z.string().trim().min(1),
  account_status: z.enum(ACCOUNT_STATUSES),
  reason,
});

export const setCustomerStatus: Operation<z.infer<typeof statusInput>, { customer: Customer }> = {
  name: "customer.setStatus",
  permission: "customers.write",
  input: statusInput,
  plan({ input, snapshot, tx }) {
    const row = findRow(snapshot.customers, "customer_id", input.customer_id);
    if (!row) throw notFound(`Customer ${input.customer_id} not found.`);
    if (row.data.archived_on) throw invalid(`${row.data.name} is archived. Restore them first.`);
    if (row.data.account_status === input.account_status) return { customer: row.data };
    const next = tx.update("customers", row, { ...row.data, account_status: input.account_status });
    tx.audit({
      action: `customer.${input.account_status === "active" ? "reactivate" : input.account_status === "suspended" ? "suspend" : "cancel"}`,
      targetType: "customer",
      targetId: row.data.customer_id,
      before: { account_status: row.data.account_status },
      after: { account_status: input.account_status },
      reason: input.reason,
    });
    return { customer: next };
  },
  recover({ snapshot, input }) {
    return { customer: findRow(snapshot.customers, "customer_id", input.customer_id)!.data };
  },
};

// ───────────────────────────── delete / archive ─────────────────────────────

const deleteInput = z.object({ customer_id: z.string().trim().min(1), reason });

/**
 * "Delete" a terminated customer. With no bills and no payments the row is
 * removed outright; otherwise the customer is archived (hidden everywhere,
 * cancelled) so payment history, profit and reports stay correct.
 */
export const deleteCustomer: Operation<z.infer<typeof deleteInput>, { mode: "deleted" | "archived" }> = {
  name: "customer.delete",
  permission: "customers.write",
  input: deleteInput,
  plan({ input, snapshot, tx, now, tz }) {
    const row = findRow(snapshot.customers, "customer_id", input.customer_id);
    if (!row) throw notFound(`Customer ${input.customer_id} not found.`);
    if (row.data.archived_on) return { mode: "archived" };
    const bills = snapshot.invoices.filter((i) => i.data.customer_id === row.data.customer_id);
    const unpaid = bills.find((i) => i.data.status === "unpaid");
    if (unpaid)
      throw invalid(
        `${row.data.name} still has unpaid bill ${unpaid.data.invoice_no}. Record the payment, or void / write it off on their page, then delete.`,
      );
    // Service dates, bills or payments are history: keep them (archive). Only a
    // customer who was never connected and has no records is removed for good.
    const keep = hasHistory(
      row.data,
      bills.map((i) => i.data),
      snapshot.payments.map((p) => p.data),
    );
    if (!keep) {
      tx.remove("customers", row);
      tx.audit({ action: "customer.delete", targetType: "customer", targetId: row.data.customer_id, before: row.data, reason: input.reason });
      return { mode: "deleted" };
    }
    const next = tx.update("customers", row, { ...row.data, account_status: "cancelled", archived_on: todayIn(tz, now) });
    tx.audit({
      action: "customer.archive",
      targetType: "customer",
      targetId: row.data.customer_id,
      before: { account_status: row.data.account_status, archived_on: "" },
      after: { account_status: next.account_status, archived_on: next.archived_on },
      reason: input.reason,
    });
    return { mode: "archived" };
  },
  recover({ snapshot, input }) {
    return { mode: findRow(snapshot.customers, "customer_id", input.customer_id) ? "archived" : "deleted" };
  },
};

const restoreInput = z.object({ customer_id: z.string().trim().min(1), reason });

/** Brings an archived customer back to the lists. They stay cancelled until their status is changed. */
export const restoreCustomer: Operation<z.infer<typeof restoreInput>, { customer: Customer }> = {
  name: "customer.restore",
  permission: "customers.write",
  input: restoreInput,
  plan({ input, snapshot, tx }) {
    const row = findRow(snapshot.customers, "customer_id", input.customer_id);
    if (!row) throw notFound(`Customer ${input.customer_id} not found.`);
    if (!row.data.archived_on) return { customer: row.data };
    const next = tx.update("customers", row, { ...row.data, archived_on: "" });
    tx.audit({ action: "customer.restore", targetType: "customer", targetId: row.data.customer_id, before: { archived_on: row.data.archived_on }, after: { archived_on: "" }, reason: input.reason });
    return { customer: next };
  },
  recover({ snapshot, input }) {
    return { customer: findRow(snapshot.customers, "customer_id", input.customer_id)!.data };
  },
};
