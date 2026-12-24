import { z } from "zod";
import { newToken } from "@/lib/ids";
import type { Operation } from "@/lib/pipeline/execute";
import { OpError, conflict, invalid, notFound } from "@/lib/pipeline/errors";
import type { Transaction } from "@/lib/pipeline/tx";
import { PAYMENT_METHODS, type Customer, type Invoice, type Package, type Payment } from "@/lib/schema";
import { findRow, settingsOf, type Row, type Snapshot } from "@/lib/snapshot";
import { addDays, daysBetween, timestampIn, todayIn } from "@/lib/time";
import { optionalDate, optionalText, positiveMoney, reason } from "./common";
import { nextPeriod } from "./derive";

// ───────────────────────────── helpers ─────────────────────────────

function customerRow(snapshot: Snapshot, id: string): Row<Customer> {
  const row = findRow(snapshot.customers, "customer_id", id);
  if (!row) throw notFound(`Customer ${id} not found.`);
  return row;
}

function packageOf(snapshot: Snapshot, id: string): Package {
  const row = findRow(snapshot.packages, "package_id", id);
  if (!row) throw invalid(`Package ${id} does not exist.`);
  return row.data;
}

export function openInvoiceOf(snapshot: Snapshot, customerId: string): Row<Invoice> | undefined {
  return snapshot.invoices.find((i) => i.data.customer_id === customerId && i.data.status === "unpaid");
}

/** Queue a new invoice for the customer's next period. Pure planning: no I/O. */
function buildInvoice(tx: Transaction, snapshot: Snapshot, customer: Customer, today: string): Invoice {
  const settings = settingsOf(snapshot);
  const pkg = packageOf(snapshot, customer.package_id);
  const period = nextPeriod(customer.expires_on, today, pkg.duration_days);
  return tx.insert("invoices", {
    invoice_no: tx.nextId("invoices", `${settings.invoice_prefix}-`),
    customer_id: customer.customer_id,
    package_id: pkg.package_id,
    package_name: pkg.package_name,
    amount: pkg.sell_price,
    currency: settings.currency,
    issued_on: today,
    due_on: addDays(today, settings.invoice_due_days),
    period_from: period.from,
    period_to: period.to,
    status: "unpaid",
    token: newToken(),
    created_at: timestampIn(tx.ctx.tz, tx.ctx.now),
    paid_on: "",
  });
}

// ───────────────────────────── invoice.generate ─────────────────────────────

const generateInput = z.object({
  customer_id: z.string().trim().min(1),
  /** Void the open invoice and issue a fresh one (new period, current price). */
  replace: z.coerce.boolean().optional().default(false),
});

export interface GenerateResult {
  invoice: Invoice;
  customer: Customer;
  reused: boolean;
}

export const generateInvoice: Operation<z.infer<typeof generateInput>, GenerateResult> = {
  name: "invoice.generate",
  permission: "invoices.generate",
  input: generateInput,
  plan({ input, snapshot, tx, now, tz }) {
    const row = customerRow(snapshot, input.customer_id);
    const customer = row.data;
    if (customer.account_status === "cancelled") throw invalid(`${customer.name}'s account is cancelled.`);
    const today = todayIn(tz, now);

    const open = openInvoiceOf(snapshot, customer.customer_id);
    if (open && !input.replace) return { invoice: open.data, customer, reused: true };
    if (open) {
      tx.update("invoices", open, { ...open.data, status: "void" });
      tx.audit({ action: "invoice.void", targetType: "invoice", targetId: open.data.invoice_no, before: { status: "unpaid" }, after: { status: "void" }, reason: "Replaced by a new bill" });
    }

    const invoice = buildInvoice(tx, snapshot, customer, today);
    const next = tx.update("customers", row, { ...customer, bill_status: "unpaid", last_invoice_no: invoice.invoice_no });
    tx.audit({ action: "invoice.generate", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" } });
    return { invoice, customer: next, reused: false };
  },
  recover({ snapshot, requestId, input }) {
    const invoice = snapshot.invoices.find((i) => i.data.request_id === requestId)?.data ?? openInvoiceOf(snapshot, input.customer_id)!.data;
    return { invoice, customer: customerRow(snapshot, input.customer_id).data, reused: false };
  },
};

// ───────────────────────────── invoice.void ─────────────────────────────

const voidInput = z.object({ invoice_no: z.string().trim().min(1), reason });

export const voidInvoice: Operation<z.infer<typeof voidInput>, { invoice: Invoice }> = {
  name: "invoice.void",
  permission: "invoices.void",
  input: voidInput,
  plan({ input, snapshot, tx }) {
    const inv = findRow(snapshot.invoices, "invoice_no", input.invoice_no);
    if (!inv) throw notFound(`Invoice ${input.invoice_no} not found.`);
    if (inv.data.status !== "unpaid") throw conflict(`Invoice ${input.invoice_no} is ${inv.data.status}; only unpaid bills can be voided. Reverse the payment instead.`);
    const next = tx.update("invoices", inv, { ...inv.data, status: "void" });
    const cust = findRow(snapshot.customers, "customer_id", inv.data.customer_id);
    if (cust) {
      const otherOpen = snapshot.invoices.some((i) => i.data.customer_id === cust.data.customer_id && i.data.status === "unpaid" && i.data.invoice_no !== input.invoice_no);
      if (!otherOpen) tx.update("customers", cust, { ...cust.data, bill_status: "paid" });
    }
    tx.audit({ action: "invoice.void", targetType: "invoice", targetId: input.invoice_no, before: { status: inv.data.status }, after: { status: "void" }, reason: input.reason });
    return { invoice: next };
  },
  recover({ snapshot, input }) {
    return { invoice: findRow(snapshot.invoices, "invoice_no", input.invoice_no)!.data };
  },
};

// ───────────────────────────── payment.record ─────────────────────────────

const recordInput = z.object({
  customer_id: z.string().trim().min(1),
  /** Defaults to the open invoice; with none, one is generated and paid in the same write. */
  invoice_no: z.string().trim().optional().default(""),
  /** Defaults to the invoice amount. */
  amount: z.union([positiveMoney, z.literal("").transform(() => undefined)]).optional(),
  method: z.enum(PAYMENT_METHODS),
  paid_on: optionalDate,
  notes: optionalText(500),
});

export interface RecordResult {
  payment: Payment;
  invoice: Invoice;
  customer: Customer;
}

export const recordPayment: Operation<z.infer<typeof recordInput>, RecordResult> = {
  name: "payment.record",
  permission: "payments.record",
  input: recordInput,
  plan({ input, snapshot, tx, now, tz, actor }) {
    const today = todayIn(tz, now);
    const paidOn = input.paid_on || today;
    if (paidOn > today) throw invalid("Payment date cannot be in the future.");
    if (daysBetween(paidOn, today) > 60) throw invalid("Payment date is more than 60 days ago.");

    const custRow = customerRow(snapshot, input.customer_id);
    const customer = custRow.data;
    if (customer.account_status === "cancelled") throw invalid(`${customer.name}'s account is cancelled.`);

    let invoice: Invoice;
    let invRow: Row<Invoice> | undefined;
    if (input.invoice_no) {
      invRow = findRow(snapshot.invoices, "invoice_no", input.invoice_no);
      if (!invRow) throw notFound(`Invoice ${input.invoice_no} not found.`);
      if (invRow.data.customer_id !== customer.customer_id) throw invalid(`Invoice ${input.invoice_no} belongs to another customer.`);
      if (invRow.data.status === "paid") throw conflict(`Invoice ${input.invoice_no} is already paid.`);
      if (invRow.data.status === "void") throw conflict(`Invoice ${input.invoice_no} was voided. Send a new bill.`);
      invoice = invRow.data;
    } else {
      invRow = openInvoiceOf(snapshot, customer.customer_id);
      if (invRow) invoice = invRow.data;
      else {
        invoice = buildInvoice(tx, snapshot, customer, today);
        tx.audit({ action: "invoice.generate", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" }, reason: "Generated while recording payment" });
      }
    }

    const pkg = packageOf(snapshot, invoice.package_id);
    const amount = input.amount ?? invoice.amount;
    const payment = tx.insert("payments", {
      payment_id: tx.nextId("payments"),
      customer_id: customer.customer_id,
      invoice_no: invoice.invoice_no,
      package_id: invoice.package_id,
      amount,
      base_price_at_payment: pkg.base_price,
      sell_price_at_payment: invoice.amount,
      profit_at_payment: amount - pkg.base_price,
      method: input.method,
      paid_on: paidOn,
      // The period locked onto the invoice — the dates on the customer's bill.
      period_from: invoice.period_from,
      period_to: invoice.period_to,
      recorded_by: actor.staffId,
      reverses_payment_id: "",
      notes: input.notes,
    });

    const paidInvoice: Invoice = { ...invoice, status: "paid", paid_on: paidOn };
    if (invRow) tx.update("invoices", invRow, paidInvoice);
    else Object.assign(invoice, { status: "paid", paid_on: paidOn }); // the queued insert

    const nextCustomer = tx.update("customers", custRow, {
      ...customer,
      activated_on: invoice.period_from,
      expires_on: invoice.period_to,
      bill_status: "paid",
      last_invoice_no: invoice.invoice_no,
    });

    tx.audit({
      action: "payment.record",
      targetType: "payment",
      targetId: payment.payment_id,
      // before_json carries the term being replaced: a reversal restores it.
      before: { customer_id: customer.customer_id, activated_on: customer.activated_on, expires_on: customer.expires_on, bill_status: customer.bill_status },
      after: payment,
    });
    return { payment, invoice: paidInvoice, customer: nextCustomer };
  },
  recover({ snapshot, requestId, input }) {
    const payment = snapshot.payments.find((p) => p.data.request_id === requestId)!.data;
    return {
      payment,
      invoice: findRow(snapshot.invoices, "invoice_no", payment.invoice_no)!.data,
      customer: customerRow(snapshot, input.customer_id).data,
    };
  },
};

// ───────────────────────────── payment.reverse ─────────────────────────────

const reverseInput = z.object({ payment_id: z.string().trim().min(1), reason });

export const reversePayment: Operation<z.infer<typeof reverseInput>, { reversal: Payment; customer: Customer }> = {
  name: "payment.reverse",
  permission: "payments.reverse",
  input: reverseInput,
  plan({ input, snapshot, tx, now, tz, actor }) {
    const orig = findRow(snapshot.payments, "payment_id", input.payment_id)?.data;
    if (!orig) throw notFound(`Payment ${input.payment_id} not found.`);
    if (orig.reverses_payment_id || orig.amount < 0) throw invalid("A reversal cannot itself be reversed.");
    if (snapshot.payments.some((p) => p.data.reverses_payment_id === orig.payment_id)) {
      throw conflict(`Payment ${orig.payment_id} has already been reversed.`);
    }

    const reversed = new Set(snapshot.payments.map((p) => p.data.reverses_payment_id).filter(Boolean));
    const effective = snapshot.payments.filter((p) => p.data.customer_id === orig.customer_id && p.data.amount > 0 && !p.data.reverses_payment_id && !reversed.has(p.data.payment_id));
    const latest = effective.reduce<Payment | undefined>((acc, p) => (!acc || p.data.payment_id > acc.payment_id ? p.data : acc), undefined);
    if (latest && latest.payment_id !== orig.payment_id) {
      throw new OpError("conflict", `Reverse the later payment ${latest.payment_id} first, so the customer's term can be restored exactly.`);
    }

    const reversal = tx.insert("payments", {
      payment_id: tx.nextId("payments"),
      customer_id: orig.customer_id,
      invoice_no: orig.invoice_no,
      package_id: orig.package_id,
      amount: -orig.amount,
      base_price_at_payment: -orig.base_price_at_payment,
      sell_price_at_payment: -orig.sell_price_at_payment,
      profit_at_payment: -orig.profit_at_payment,
      method: orig.method,
      paid_on: todayIn(tz, now),
      period_from: orig.period_from,
      period_to: orig.period_to,
      recorded_by: actor.staffId,
      reverses_payment_id: orig.payment_id,
      notes: input.reason,
    });

    const inv = findRow(snapshot.invoices, "invoice_no", orig.invoice_no);
    if (inv && inv.data.status === "paid") tx.update("invoices", inv, { ...inv.data, status: "unpaid", paid_on: "" });

    // Restore the term the payment replaced, from the payment's own audit row.
    const custRow = customerRow(snapshot, orig.customer_id);
    const auditRow = snapshot.audit.find((a) => a.data.action === "payment.record" && a.data.target_id === orig.payment_id);
    let before: { activated_on?: string; expires_on?: string } = {};
    try {
      before = auditRow?.data.before_json ? JSON.parse(auditRow.data.before_json) : {};
    } catch {
      before = {};
    }
    const restored = {
      activated_on: typeof before.activated_on === "string" ? before.activated_on : "",
      expires_on: typeof before.expires_on === "string" ? before.expires_on : orig.period_from,
    };
    const nextCustomer = tx.update("customers", custRow, {
      ...custRow.data,
      ...restored,
      bill_status: inv ? "unpaid" : custRow.data.bill_status,
      last_invoice_no: orig.invoice_no,
    });

    tx.audit({
      action: "payment.reverse",
      targetType: "payment",
      targetId: reversal.payment_id,
      before: { payment: orig, customer: { activated_on: custRow.data.activated_on, expires_on: custRow.data.expires_on } },
      after: { reversal, customer: restored },
      reason: input.reason,
    });
    return { reversal, customer: nextCustomer };
  },
  recover({ snapshot, requestId }) {
    const reversal = snapshot.payments.find((p) => p.data.request_id === requestId)!.data;
    return { reversal, customer: customerRow(snapshot, reversal.customer_id).data };
  },
};
