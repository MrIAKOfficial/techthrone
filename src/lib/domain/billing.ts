import { z } from "zod";
import { newToken } from "@/lib/ids";
import type { Operation } from "@/lib/pipeline/execute";
import { OpError, conflict, forbidden, invalid, notFound } from "@/lib/pipeline/errors";
import { can } from "@/lib/auth/permissions";
import type { Transaction } from "@/lib/pipeline/tx";
import { PAYMENT_METHODS, type Customer, type Invoice, type Package, type Payment } from "@/lib/schema";
import { findRow, settingsOf, type Row, type Snapshot } from "@/lib/snapshot";
import { addDays, addMonths, dayOf, daysBetween, timestampIn, todayIn } from "@/lib/time";
import { chargesSchema, chargesTotal, parseCharges, serialiseCharges, type Charge } from "@/lib/billing/charges";
import { optionalDate, optionalText, positiveMoney, reason } from "./common";
import { balanceOf, billingAnchor, isDue, isOpenBill, nextPeriod } from "./derive";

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

/** An unpaid bill for service not yet given: paying it starts the term. At most one per customer. */
export function openInvoiceOf(snapshot: Snapshot, customerId: string): Row<Invoice> | undefined {
  return snapshot.invoices.find((i) => i.data.customer_id === customerId && isOpenBill(i.data));
}

export { isDue, isOpenBill };

/** Outstanding dues of a customer, oldest first. */
export function duesOf(snapshot: Snapshot, customerId: string): Row<Invoice>[] {
  return snapshot.invoices.filter((i) => i.data.customer_id === customerId && isDue(i.data)).sort((a, b) => a.data.period_from.localeCompare(b.data.period_from));
}

/** bill_status after a write: unpaid while any bill (open or due) remains unpaid. */
function billStatusAfter(snapshot: Snapshot, customerId: string, settled: string[], added: string[] = []): "paid" | "unpaid" {
  const left = snapshot.invoices.some((i) => i.data.customer_id === customerId && i.data.status === "unpaid" && !settled.includes(i.data.invoice_no));
  return left || added.length ? "unpaid" : "paid";
}

export interface BillCharges {
  /** The package line; defaults to the customer's own price, else the package's. */
  package_amount?: number;
  charges?: Charge[];
  /** Back-dating: the service period's first day, and the bill's date. */
  period_from?: string;
  issued_on?: string;
}

/** What this customer pays a month: their own price when set, else the package's. */
export function monthlyAmount(customer: Pick<Customer, "monthly_price">, pkg: Pick<Package, "sell_price">): number {
  return customer.monthly_price > 0 ? customer.monthly_price : pkg.sell_price;
}

const BACKDATE_DAYS = 366;

/** Checks back-dated bill dates; returns the period and dates to use. */
function billDates(snapshot: Snapshot, customer: Customer, pkg: Package, today: string, edit: BillCharges) {
  const settings = settingsOf(snapshot);
  if (edit.issued_on && edit.issued_on > today) throw invalid("The bill date cannot be in the future.");
  if (edit.issued_on && daysBetween(edit.issued_on, today) > BACKDATE_DAYS) throw invalid("The bill date is more than a year ago.");
  if (edit.period_from && daysBetween(edit.period_from, today) > BACKDATE_DAYS) throw invalid("The service start date is more than a year ago.");
  if (edit.period_from && daysBetween(today, edit.period_from) > 60) throw invalid("The service start date is more than 60 days ahead.");
  const period = edit.period_from
    ? nextPeriod(edit.period_from, edit.period_from, pkg, dayOf(edit.period_from))
    : nextPeriod(customer.expires_on, today, pkg, customer.billing_day);
  const issued_on = edit.issued_on || today;
  return { period, issued_on, due_on: addDays(issued_on, settings.invoice_due_days) };
}

/** Package line + extras → the stored fields. A bill must come to more than zero. */
function priced(packageAmount: number, charges: Charge[]) {
  const amount = packageAmount + chargesTotal(charges);
  if (amount <= 0) throw invalid("The bill total must be more than zero. Reduce the discount.");
  return { amount, package_amount: packageAmount, extra_charges: serialiseCharges(charges) };
}

/** Queue a new invoice for the customer's next period. Pure planning: no I/O. */
function buildInvoice(tx: Transaction, snapshot: Snapshot, customer: Customer, today: string, edit: BillCharges = {}): Invoice {
  const settings = settingsOf(snapshot);
  const pkg = packageOf(snapshot, customer.package_id);
  const { period, issued_on, due_on } = billDates(snapshot, customer, pkg, today, edit);
  return tx.insert("invoices", {
    invoice_no: tx.nextId("invoices", `${settings.invoice_prefix}-`),
    customer_id: customer.customer_id,
    package_id: pkg.package_id,
    package_name: pkg.package_name,
    ...priced(edit.package_amount ?? monthlyAmount(customer, pkg), edit.charges ?? []),
    currency: settings.currency,
    issued_on,
    due_on,
    period_from: period.from,
    period_to: period.to,
    status: "unpaid",
    token: newToken(),
    created_at: timestampIn(tx.ctx.tz, tx.ctx.now),
    paid_on: "",
    credit_activated_on: "",
    amount_paid: 0,
    cost: "",
  });
}

/** Package cost booked against a bill: its own when set (old dues), else the package's base price. */
function invoiceCost(inv: Invoice, pkg: Package): number {
  return inv.cost === "" || inv.cost === undefined ? pkg.base_price : Number(inv.cost) || 0;
}

// ───────────────────────────── invoice.generate ─────────────────────────────

const generateInput = z.object({
  customer_id: z.string().trim().min(1),
  /** Void the open invoice and issue a fresh one (new period, current price). */
  replace: z.coerce.boolean().optional().default(false),
  /**
   * Edited lines from the send dialog. Omitted: a new bill is priced from the
   * package and an open bill is re-sent unchanged. Given: applied to the new
   * bill, or to the open bill before re-sending it.
   */
  package_amount: z.coerce.number().int("Whole rupees only").min(0).max(10_000_000).optional(),
  charges: chargesSchema.optional(),
  /** Back-dating for customers already running: first day of the service period, and the bill's date. */
  period_from: optionalDate,
  issued_on: optionalDate,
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
    const dated = !!(input.period_from || input.issued_on);
    const edited = input.package_amount !== undefined || input.charges !== undefined || dated;
    if (open && !input.replace) {
      if (!edited) return { invoice: open.data, customer, reused: true };
      const o = open.data;
      const before = { amount: o.amount, package_amount: o.package_amount, extra_charges: o.extra_charges, period_from: o.period_from, period_to: o.period_to, issued_on: o.issued_on, due_on: o.due_on };
      const pkgLine = input.package_amount ?? (o.package_amount || o.amount - chargesTotal(parseCharges(o.extra_charges)));
      let dates = { period_from: o.period_from, period_to: o.period_to, issued_on: o.issued_on, due_on: o.due_on };
      if (dated) {
        const d = billDates(snapshot, customer, packageOf(snapshot, o.package_id), today, { period_from: input.period_from || o.period_from, issued_on: input.issued_on || o.issued_on });
        dates = { period_from: d.period.from, period_to: d.period.to, issued_on: d.issued_on, due_on: d.due_on };
      }
      const after = { ...priced(pkgLine, input.charges ?? parseCharges(o.extra_charges)), ...dates };
      if ((Object.keys(before) as (keyof typeof before)[]).every((k) => before[k] === after[k])) {
        return { invoice: open.data, customer, reused: true };
      }
      const invoice = tx.update("invoices", open, { ...open.data, ...after });
      tx.audit({ action: "invoice.edit", targetType: "invoice", targetId: invoice.invoice_no, before, after });
      return { invoice, customer, reused: true };
    }
    if (open) {
      tx.update("invoices", open, { ...open.data, status: "void" });
      tx.audit({ action: "invoice.void", targetType: "invoice", targetId: open.data.invoice_no, before: { status: "unpaid" }, after: { status: "void" }, reason: "Replaced by a new bill" });
    }

    const invoice = buildInvoice(tx, snapshot, customer, today, { package_amount: input.package_amount, charges: input.charges, period_from: input.period_from, issued_on: input.issued_on });
    const next = tx.update("customers", row, { ...customer, bill_status: "unpaid", last_invoice_no: invoice.invoice_no });
    tx.audit({ action: "invoice.generate", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" } });
    return { invoice, customer: next, reused: false };
  },
  recover({ snapshot, requestId, input }) {
    const created = snapshot.invoices.find((i) => i.data.request_id === requestId)?.data;
    const invoice = created ?? openInvoiceOf(snapshot, input.customer_id)!.data;
    return { invoice, customer: customerRow(snapshot, input.customer_id).data, reused: !created };
  },
};

// ───────────────────────────── invoice.activate_credit ─────────────────────────────

const creditInput = z.object({
  customer_id: z.string().trim().min(1),
  /** Promised payment date; defaults to the bill's due date. */
  due_on: optionalDate,
  reason,
});

export interface CreditResult {
  invoice: Invoice;
  customer: Customer;
}

/**
 * "Activate now, pay later": starts the next term on the open bill (creating
 * one if needed) without a payment. The bill stays unpaid as an outstanding
 * due; paying it later settles the debt without extending the term again.
 */
export const activateOnCredit: Operation<z.infer<typeof creditInput>, CreditResult> = {
  name: "invoice.activate_credit",
  permission: "credit.grant",
  input: creditInput,
  plan({ input, snapshot, tx, now, tz }) {
    const today = todayIn(tz, now);
    const row = customerRow(snapshot, input.customer_id);
    const customer = row.data;
    if (customer.account_status === "cancelled") throw invalid(`${customer.name}'s account is cancelled.`);

    const open = openInvoiceOf(snapshot, customer.customer_id);
    let invoice = open?.data ?? buildInvoice(tx, snapshot, customer, today);
    // A back-dated bill's own due date may have passed: default to today then.
    const due_on = input.due_on || (invoice.due_on < today ? today : invoice.due_on);
    if (due_on < today) throw invalid("The promised payment date cannot be in the past.");
    if (daysBetween(today, due_on) > 120) throw invalid("The promised payment date is more than 120 days away.");

    const credit = { credit_activated_on: today, due_on };
    if (open) invoice = tx.update("invoices", open, { ...open.data, ...credit });
    else Object.assign(invoice, credit); // the queued insert

    const next = tx.update("customers", row, {
      ...customer,
      activated_on: invoice.period_from,
      expires_on: invoice.period_to,
      billing_day: billingAnchor(invoice.period_from, customer.billing_day),
      account_status: "active",
      bill_status: "unpaid",
      last_invoice_no: invoice.invoice_no,
    });
    if (!open) tx.audit({ action: "invoice.generate", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" }, reason: "Generated to activate on credit" });
    tx.audit({
      action: "invoice.activate_credit",
      targetType: "invoice",
      targetId: invoice.invoice_no,
      before: { customer_id: customer.customer_id, activated_on: customer.activated_on, expires_on: customer.expires_on, account_status: customer.account_status },
      after: { invoice_no: invoice.invoice_no, amount: invoice.amount, period_from: invoice.period_from, period_to: invoice.period_to, due_on },
      reason: input.reason,
    });
    return { invoice, customer: next };
  },
  recover({ snapshot, requestId, input }) {
    const a = snapshot.audit.find((x) => x.data.action === "invoice.activate_credit" && x.data.request_id === requestId);
    const no = a ? (JSON.parse(a.data.after_json) as { invoice_no: string }).invoice_no : "";
    return { invoice: findRow(snapshot.invoices, "invoice_no", no)!.data, customer: customerRow(snapshot, input.customer_id).data };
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
    // A due's service was already given: voiding it writes the debt off and leaves the term alone.
    if (cust) tx.update("customers", cust, { ...cust.data, bill_status: billStatusAfter(snapshot, cust.data.customer_id, [input.invoice_no]) });
    tx.audit({
      action: isDue(inv.data) ? "invoice.write_off" : "invoice.void",
      targetType: "invoice",
      targetId: input.invoice_no,
      before: { status: inv.data.status, amount: inv.data.amount },
      after: { status: "void" },
      reason: input.reason,
    });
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
    if (daysBetween(paidOn, today) > BACKDATE_DAYS) throw invalid("Payment date is more than a year ago.");

    const custRow = customerRow(snapshot, input.customer_id);
    const customer = custRow.data;
    const payingDue = !!input.invoice_no && isDue(findRow(snapshot.invoices, "invoice_no", input.invoice_no)?.data ?? { status: "void", credit_activated_on: "" });
    if (customer.account_status === "cancelled" && !payingDue) throw invalid(`${customer.name}'s account is cancelled.`);

    let invoice: Invoice;
    let invRow: Row<Invoice> | undefined;
    if (input.invoice_no) {
      invRow = findRow(snapshot.invoices, "invoice_no", input.invoice_no);
      if (!invRow) throw notFound(`Invoice ${input.invoice_no} not found.`);
      if (invRow.data.customer_id !== customer.customer_id) throw invalid(`Invoice ${input.invoice_no} belongs to another customer.`);
      if (invRow.data.status === "paid") throw conflict(`Invoice ${input.invoice_no} is already paid.`);
      if (invRow.data.status === "void") throw conflict(`Invoice ${input.invoice_no} was voided. Send a new bill.`);
      invoice = invRow.data;
      // A due's service is already running; an open bill's has not started.
    } else {
      invRow = openInvoiceOf(snapshot, customer.customer_id);
      if (invRow) invoice = invRow.data;
      else {
        invoice = buildInvoice(tx, snapshot, customer, today);
        tx.audit({ action: "invoice.generate", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" }, reason: "Generated while recording payment" });
      }
    }

    const pkg = packageOf(snapshot, invoice.package_id);
    const balance = balanceOf(invoice);
    const amount = input.amount ?? balance;
    const settles = amount >= balance;
    // Part of an open bill: the service starts and the rest becomes dues — that is credit.
    const wasOpen = !invoice.credit_activated_on;
    const converts = !settles && wasOpen;
    if (converts && !can(actor.role, "credit.grant")) {
      throw forbidden(`Only an owner or manager can accept part payment. The bill is ${balance.toLocaleString("en-US")}.`);
    }
    // The bill's package cost is booked across its payments in proportion; the last one takes the rest.
    const cost = invoiceCost(invoice, pkg);
    const costBooked = snapshot.payments.filter((p) => p.data.invoice_no === invoice.invoice_no).reduce((s, p) => s + p.data.base_price_at_payment, 0);
    const costLeft = Math.max(0, cost - costBooked);
    const base = settles ? costLeft : Math.min(costLeft, Math.round((cost * amount) / Math.max(1, invoice.amount)));
    const payment = tx.insert("payments", {
      payment_id: tx.nextId("payments"),
      customer_id: customer.customer_id,
      invoice_no: invoice.invoice_no,
      package_id: invoice.package_id,
      amount,
      base_price_at_payment: base,
      sell_price_at_payment: invoice.amount,
      profit_at_payment: amount - base,
      method: input.method,
      paid_on: paidOn,
      // The period locked onto the invoice — the dates on the customer's bill.
      period_from: invoice.period_from,
      period_to: invoice.period_to,
      recorded_by: actor.staffId,
      reverses_payment_id: "",
      notes: input.notes,
    });

    // Paying a due settles the debt only: its term was started when it was activated on credit.
    // A back-dated bill for a period already covered never moves the term backwards.
    const termMoves = wasOpen && invoice.period_to > customer.expires_on;

    const amount_paid = (invoice.amount_paid || 0) + amount;
    const change: Partial<Invoice> = settles
      ? { status: "paid", paid_on: paidOn, amount_paid }
      : converts
        ? { amount_paid, credit_activated_on: today, due_on: invoice.due_on < today ? today : invoice.due_on }
        : { amount_paid };
    const paidInvoice: Invoice = { ...invoice, ...change };
    if (invRow) tx.update("invoices", invRow, paidInvoice);
    else Object.assign(invoice, change); // the queued insert

    const bill_status = settles ? billStatusAfter(snapshot, customer.customer_id, [invoice.invoice_no]) : "unpaid";
    const nextCustomer = tx.update(
      "customers",
      custRow,
      termMoves
        ? {
            ...customer,
            activated_on: invoice.period_from,
            expires_on: invoice.period_to,
            billing_day: billingAnchor(invoice.period_from, customer.billing_day),
            bill_status,
            last_invoice_no: invoice.invoice_no,
          }
        : { ...customer, bill_status },
    );

    tx.audit({
      action: "payment.record",
      targetType: "payment",
      targetId: payment.payment_id,
      // before_json carries the term being replaced: a reversal restores it.
      before: {
        customer_id: customer.customer_id,
        activated_on: customer.activated_on,
        expires_on: customer.expires_on,
        billing_day: customer.billing_day,
        bill_status: customer.bill_status,
        term_moved: termMoves,
        converted_to_due: converts,
      },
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

    // Payments of dues never moved the term, so they reverse in any order and leave the term alone.
    const termMoved = (p: Payment) => {
      const a = snapshot.audit.find((x) => x.data.action === "payment.record" && x.data.target_id === p.payment_id);
      try {
        const before = a?.data.before_json ? (JSON.parse(a.data.before_json) as { term_moved?: boolean }) : {};
        return before.term_moved !== false;
      } catch {
        return true;
      }
    };
    const origMoved = termMoved(orig);
    const reversed = new Set(snapshot.payments.map((p) => p.data.reverses_payment_id).filter(Boolean));
    const effective = snapshot.payments.filter(
      (p) => p.data.customer_id === orig.customer_id && p.data.amount > 0 && !p.data.reverses_payment_id && !reversed.has(p.data.payment_id) && termMoved(p.data),
    );
    const latest = effective.reduce<Payment | undefined>((acc, p) => (!acc || p.data.payment_id > acc.payment_id ? p.data : acc), undefined);
    if (origMoved && latest && latest.payment_id !== orig.payment_id) {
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
    if (inv) {
      // A part payment that turned an open bill into dues: undoing it makes the bill open again.
      const rec = snapshot.audit.find((a) => a.data.action === "payment.record" && a.data.target_id === orig.payment_id);
      let converted = false;
      try {
        converted = !!(rec?.data.before_json && (JSON.parse(rec.data.before_json) as { converted_to_due?: boolean }).converted_to_due);
      } catch {
        converted = false;
      }
      if (converted) {
        const others = snapshot.payments.some(
          (p) => p.data.invoice_no === orig.invoice_no && p.data.payment_id !== orig.payment_id && p.data.amount > 0 && !reversed.has(p.data.payment_id),
        );
        if (others) throw conflict(`Reverse the later payments on ${orig.invoice_no} first.`);
      }
      const amount_paid = Math.max(0, (inv.data.amount_paid || 0) - orig.amount);
      tx.update("invoices", inv, {
        ...inv.data,
        amount_paid,
        ...(inv.data.status === "paid" ? { status: "unpaid" as const, paid_on: "" } : {}),
        ...(converted ? { credit_activated_on: "" } : {}),
      });
    }

    // Restore the term the payment replaced, from the payment's own audit row.
    const custRow = customerRow(snapshot, orig.customer_id);
    const auditRow = snapshot.audit.find((a) => a.data.action === "payment.record" && a.data.target_id === orig.payment_id);
    let before: { activated_on?: string; expires_on?: string; billing_day?: number } = {};
    try {
      before = auditRow?.data.before_json ? JSON.parse(auditRow.data.before_json) : {};
    } catch {
      before = {};
    }
    const restored = origMoved
      ? {
          activated_on: typeof before.activated_on === "string" ? before.activated_on : "",
          expires_on: typeof before.expires_on === "string" ? before.expires_on : orig.period_from,
          billing_day: typeof before.billing_day === "number" ? before.billing_day : custRow.data.billing_day,
        }
      : { activated_on: custRow.data.activated_on, expires_on: custRow.data.expires_on, billing_day: custRow.data.billing_day };
    const nextCustomer = tx.update("customers", custRow, {
      ...custRow.data,
      ...restored,
      bill_status: inv ? "unpaid" : custRow.data.bill_status,
      last_invoice_no: origMoved ? orig.invoice_no : custRow.data.last_invoice_no,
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

// ───────────────────────────── invoice.add_dues ─────────────────────────────

export interface OldDues {
  amount: number;
  /** Months of service it covers; their package cost is booked against it. */
  months: number;
  since: string;
  due_on: string;
  label?: string;
}

/** Queue an old-dues bill (also used by the customer import). Pure planning: no I/O. */
export function insertOldDues(tx: Transaction, snapshot: Snapshot, customer: Pick<Customer, "customer_id" | "package_id">, today: string, d: OldDues): Invoice {
  const settings = settingsOf(snapshot);
  const pkg = packageOf(snapshot, customer.package_id);
  const end = d.months > 0 ? addDays(addMonths(d.since, d.months), -1) : d.since;
  return tx.insert("invoices", {
    invoice_no: tx.nextId("invoices", `${settings.invoice_prefix}-`),
    customer_id: customer.customer_id,
    package_id: pkg.package_id,
    package_name: d.label || "Previous dues",
    amount: d.amount,
    package_amount: d.amount,
    extra_charges: "",
    currency: settings.currency,
    issued_on: today,
    due_on: d.due_on,
    period_from: d.since,
    period_to: end > today ? today : end,
    status: "unpaid",
    token: newToken(),
    created_at: timestampIn(tx.ctx.tz, tx.ctx.now),
    paid_on: "",
    credit_activated_on: today,
    amount_paid: 0,
    cost: String(d.months * pkg.base_price),
  });
}

const duesInput = z.object({
  customer_id: z.string().trim().min(1),
  amount: positiveMoney,
  /** Shown on the bill, e.g. "Previous dues (Oct–Dec)". */
  label: z.string().trim().max(60).optional().default(""),
  /** Months of service the amount covers: their package cost is booked against it. 0 = no cost (e.g. a loan or a fine). */
  months: z.coerce.number().int().min(0).max(36).optional().default(1),
  /** When the debt started. */
  owed_since: optionalDate,
  /** Promised payment date; defaults to today. */
  due_on: optionalDate,
  notes: optionalText(500),
});

/**
 * Old dues: money a customer already owed before they were added (or from
 * outside the app). Recorded as a due bill: it shows on their page, bill
 * link and reminders, can be paid in parts, and never moves their term.
 */
export const addOldDues: Operation<z.infer<typeof duesInput>, { invoice: Invoice; customer: Customer }> = {
  name: "invoice.add_dues",
  permission: "credit.grant",
  input: duesInput,
  plan({ input, snapshot, tx, now, tz }) {
    const today = todayIn(tz, now);
    const row = customerRow(snapshot, input.customer_id);
    const customer = row.data;
    if (customer.archived_on) throw invalid(`${customer.name} is archived. Restore them first.`);
    const since = input.owed_since || today;
    if (since > today) throw invalid("The 'owed since' date cannot be in the future.");
    if (daysBetween(since, today) > 3 * 366) throw invalid("The 'owed since' date is more than three years ago.");
    const due_on = input.due_on || today;
    if (due_on < today) throw invalid("The promised payment date cannot be in the past.");
    if (daysBetween(today, due_on) > 120) throw invalid("The promised payment date is more than 120 days away.");

    const invoice = insertOldDues(tx, snapshot, customer, today, { amount: input.amount, months: input.months, since, due_on, label: input.label });
    const next = tx.update("customers", row, { ...customer, bill_status: "unpaid" });
    tx.audit({ action: "invoice.add_dues", targetType: "invoice", targetId: invoice.invoice_no, after: { ...invoice, token: "(hidden)" }, reason: input.notes });
    return { invoice, customer: next };
  },
  recover({ snapshot, requestId, input }) {
    return {
      invoice: snapshot.invoices.find((i) => i.data.request_id === requestId)!.data,
      customer: customerRow(snapshot, input.customer_id).data,
    };
  },
};
