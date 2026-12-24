import { describe, expect, it } from "vitest";
import { createPackage, updatePackage } from "@/lib/domain/packages";
import { createCustomer, setCustomerStatus, updateCustomer } from "@/lib/domain/customers";
import { generateInvoice, recordPayment, reversePayment, voidInvoice } from "@/lib/domain/billing";
import { recordExpense, reverseExpense, updateSettings, upsertStaff } from "@/lib/domain/admin";
import { chipCounts, daysLeft, inChip, nextPeriod, packageStats } from "@/lib/domain/derive";
import { can, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { createWorld, type World } from "@/lib/testing/world";

// World clock: 2026-03-10 12:00 Karachi.
const TODAY = "2026-03-10";

async function seed(w: World, customer: Partial<Record<string, string>> = {}) {
  const { package: pkg } = await w.value(createPackage, {
    package_name: "Fiber 20",
    speed: "20 Mbps",
    base_price: 1800,
    sell_price: 2500,
    duration_days: 30,
    is_active: true,
    parent_company: "Nayatel",
  });
  const { customer: c } = await w.value(createCustomer, { name: "Ali Khan", whatsapp: "03001234567", package_id: pkg.package_id, ...customer });
  return { pkg, c };
}

describe("renewal rule", () => {
  it("adds onto the current term when time is left", () => {
    expect(nextPeriod("2026-03-15", TODAY, 30)).toEqual({ from: "2026-03-15", to: "2026-04-14" });
  });
  it("starts today when the term has lapsed or ends today", () => {
    expect(nextPeriod("2026-03-01", TODAY, 30)).toEqual({ from: TODAY, to: "2026-04-09" });
    expect(nextPeriod(TODAY, TODAY, 30)).toEqual({ from: TODAY, to: "2026-04-09" });
    expect(nextPeriod("", TODAY, 30)).toEqual({ from: TODAY, to: "2026-04-09" });
  });

  it("paying early never loses days", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { expires_on: "2026-03-15", activated_on: "2026-02-13" });
    const { invoice } = await w.value(generateInvoice, { customer_id: c.customer_id });
    expect(invoice).toMatchObject({ period_from: "2026-03-15", period_to: "2026-04-14", amount: 2500, due_on: "2026-03-13" });
    const { customer } = await w.value(recordPayment, { customer_id: c.customer_id, method: "easypaisa" });
    expect(customer).toMatchObject({ activated_on: "2026-03-15", expires_on: "2026-04-14", bill_status: "paid" });
  });

  it("a lapsed customer restarts from today", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { expires_on: "2026-02-20", activated_on: "2026-01-21" });
    const { customer } = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" });
    expect(customer).toMatchObject({ activated_on: TODAY, expires_on: "2026-04-09" });
  });

  it("activates the period locked on the invoice, even if paid days later", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { expires_on: "2026-03-08" }); // lapsed
    const { invoice } = await w.value(generateInvoice, { customer_id: c.customer_id });
    w.setNow("2026-03-14T07:00:00Z");
    const { customer, payment } = await w.value(recordPayment, { customer_id: c.customer_id, method: "jazzcash" });
    expect(payment).toMatchObject({ period_from: invoice.period_from, period_to: invoice.period_to, paid_on: "2026-03-14" });
    expect(customer.expires_on).toBe(invoice.period_to);
  });
});

describe("bills", () => {
  it("reuses the open bill unless asked to replace it", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const first = await w.value(generateInvoice, { customer_id: c.customer_id });
    expect(first.reused).toBe(false);
    expect(first.invoice.invoice_no).toBe("INV-00001");
    expect(first.invoice.token).toMatch(/^[0-9a-f]{64}$/);
    expect(first.customer.bill_status).toBe("unpaid");
    const again = await w.value(generateInvoice, { customer_id: c.customer_id });
    expect(again.reused).toBe(true);
    expect(again.invoice.invoice_no).toBe("INV-00001");
    const replaced = await w.value(generateInvoice, { customer_id: c.customer_id, replace: true });
    expect(replaced.invoice.invoice_no).toBe("INV-00002");
    const snap = await w.snapshot();
    expect(snap.invoices.map((i) => i.data.status)).toEqual(["void", "unpaid"]);
  });

  it("voiding clears the unpaid flag; paid bills cannot be voided", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(generateInvoice, { customer_id: c.customer_id });
    await w.value(voidInvoice, { invoice_no: invoice.invoice_no, reason: "sent by mistake" });
    let snap = await w.snapshot();
    expect(snap.customers[0]!.data.bill_status).toBe("paid");
    const paid = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" });
    await expect(w.run(voidInvoice, { invoice_no: paid.invoice.invoice_no, reason: "oops" })).rejects.toMatchObject({ code: "conflict" });
    snap = await w.snapshot();
    expect(snap.invoices.filter((i) => i.data.status === "paid")).toHaveLength(1);
  });

  it("uses the invoice prefix setting", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(updateSettings, { values: { invoice_prefix: "TT" } });
    const { invoice } = await w.value(generateInvoice, { customer_id: c.customer_id });
    expect(invoice.invoice_no).toBe("TT-00001");
  });
});

describe("payments", () => {
  it("snapshots the economics at the moment of payment", async () => {
    const w = await createWorld();
    const { pkg, c } = await seed(w);
    const { payment } = await w.value(recordPayment, { customer_id: c.customer_id, method: "bank" });
    expect(payment).toMatchObject({ amount: 2500, base_price_at_payment: 1800, sell_price_at_payment: 2500, profit_at_payment: 700, recorded_by: "S-001" });
    // Prices change next year: history is untouched.
    await w.value(updatePackage, { ...pkg, base_price: 2000, sell_price: 3000 });
    const snap = await w.snapshot();
    expect(snap.payments[0]!.data.profit_at_payment).toBe(700);
  });

  it("replaying a payment request does not record it twice", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const rid = "pay-replay-0000000001";
    const a = await w.run(recordPayment, { customer_id: c.customer_id, method: "cash" }, "collector", rid);
    const b = await w.run(recordPayment, { customer_id: c.customer_id, method: "cash" }, "collector", rid);
    expect(b.replayed).toBe(true);
    expect(b.result.payment.payment_id).toBe(a.result.payment.payment_id);
    const snap = await w.snapshot();
    expect(snap.payments).toHaveLength(1);
    expect(snap.customers[0]!.data.expires_on).toBe("2026-04-09"); // moved once, not twice
  });

  it("a second, different payment for a paid invoice is refused", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" });
    await expect(w.run(recordPayment, { customer_id: c.customer_id, invoice_no: invoice.invoice_no, method: "cash" })).rejects.toMatchObject({ code: "conflict" });
  });

  it("rejects future-dated payments", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await expect(w.run(recordPayment, { customer_id: c.customer_id, method: "cash", paid_on: "2026-03-11" })).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("reversals", () => {
  it("is a new negative row; sums net to zero and the term is restored", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { expires_on: "2026-03-15", activated_on: "2026-02-13" });
    const { payment } = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" });
    const { reversal, customer } = await w.value(reversePayment, { payment_id: payment.payment_id, reason: "wrong customer" }, "manager");
    expect(reversal).toMatchObject({ amount: -2500, profit_at_payment: -700, base_price_at_payment: -1800, reverses_payment_id: payment.payment_id });
    expect(customer).toMatchObject({ activated_on: "2026-02-13", expires_on: "2026-03-15", bill_status: "unpaid" });

    const snap = await w.snapshot();
    expect(snap.payments).toHaveLength(2); // original untouched
    expect(snap.payments[0]!.data.amount).toBe(2500);
    const sum = (k: "amount" | "profit_at_payment" | "base_price_at_payment") => snap.payments.reduce((s, p) => s + p.data[k], 0);
    expect(sum("amount")).toBe(0);
    expect(sum("profit_at_payment")).toBe(0);
    expect(sum("base_price_at_payment")).toBe(0);
    expect(snap.invoices[0]!.data).toMatchObject({ status: "unpaid", paid_on: "" });
  });

  it("cannot reverse twice, reverse a reversal, or skip a later payment", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const p1 = (await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" })).payment;
    const p2 = (await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" })).payment;
    await expect(w.run(reversePayment, { payment_id: p1.payment_id, reason: "test" })).rejects.toThrow(/later payment/);
    const { reversal } = await w.value(reversePayment, { payment_id: p2.payment_id, reason: "test" });
    await expect(w.run(reversePayment, { payment_id: p2.payment_id, reason: "test" })).rejects.toMatchObject({ code: "conflict" });
    await expect(w.run(reversePayment, { payment_id: reversal.payment_id, reason: "test" })).rejects.toMatchObject({ code: "invalid" });
    // p1 is now the latest effective payment.
    await expect(w.run(reversePayment, { payment_id: p1.payment_id, reason: "test" })).resolves.toBeTruthy();
    const snap = await w.snapshot();
    expect(snap.customers[0]!.data.expires_on).toBe(""); // back to never activated
  });

  it("expense reversals are negative rows too", async () => {
    const w = await createWorld();
    const { expense } = await w.value(recordExpense, { date: TODAY, category: "fuel", amount: 1200 });
    await w.value(reverseExpense, { expense_id: expense.expense_id, reason: "duplicate" });
    await expect(w.run(reverseExpense, { expense_id: expense.expense_id, reason: "again" })).rejects.toMatchObject({ code: "conflict" });
    const snap = await w.snapshot();
    expect(snap.expenses.reduce((s, e) => s + e.data.amount, 0)).toBe(0);
  });
});

describe("customers", () => {
  it("normalises WhatsApp and rejects duplicates", async () => {
    const w = await createWorld();
    const { c, pkg } = await seed(w);
    expect(c.whatsapp).toBe("923001234567");
    expect(c.customer_id).toBe("C-0001");
    await expect(w.run(createCustomer, { name: "Dup", whatsapp: "+92 300 1234567", package_id: pkg.package_id })).rejects.toMatchObject({ code: "conflict" });
    await expect(w.run(createCustomer, { name: "Bad", whatsapp: "123", package_id: pkg.package_id })).rejects.toMatchObject({ code: "invalid" });
  });

  it("only the owner can hand-correct expiry, with a reason", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const edit = { ...c, expires_on: "2026-05-01" };
    await expect(w.run(updateCustomer, edit, "manager")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(updateCustomer, edit, "owner")).rejects.toMatchObject({ code: "invalid" });
    const { customer } = await w.value(updateCustomer, { ...edit, reason: "migrated from old register" });
    expect(customer.expires_on).toBe("2026-05-01");
    // Manager may still edit other fields.
    const { customer: renamed } = await w.value(updateCustomer, { ...customer, name: "Ali K.", expires_on: "" }, "manager");
    expect(renamed).toMatchObject({ name: "Ali K.", expires_on: "2026-05-01" });
  });

  it("suspend is a human-set status with a reason", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { customer } = await w.value(setCustomerStatus, { customer_id: c.customer_id, account_status: "suspended", reason: "non-payment" });
    expect(customer.account_status).toBe("suspended");
    const snap = await w.snapshot();
    expect(snap.audit.some((a) => a.data.action === "customer.suspend" && a.data.reason === "non-payment")).toBe(true);
  });
});

describe("permissions per role", () => {
  it("matches the brief's role table", () => {
    expect([...ROLE_PERMISSIONS.owner]).toContain("staff.manage");
    expect(can("manager", "payments.reverse")).toBe(true);
    expect(can("manager", "staff.manage")).toBe(false);
    expect(can("manager", "settings.manage")).toBe(false);
    expect(can("collector", "payments.record")).toBe(true);
    expect(can("collector", "invoices.generate")).toBe(true);
    expect(can("collector", "customers.read")).toBe(true);
    expect(can("collector", "customers.write")).toBe(false);
    expect(can("collector", "payments.reverse")).toBe(false);
    for (const p of ROLE_PERMISSIONS.viewer) expect(p.endsWith(".read") || p === "export").toBe(true);
  });

  it("is enforced inside operations", async () => {
    const w = await createWorld();
    const { c, pkg } = await seed(w);
    await expect(w.run(createCustomer, { name: "X", whatsapp: "03111111111", package_id: pkg.package_id }, "collector")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(generateInvoice, { customer_id: c.customer_id }, "viewer")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(generateInvoice, { customer_id: c.customer_id }, "collector")).resolves.toBeTruthy();
    const { payment } = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" }, "collector");
    await expect(w.run(reversePayment, { payment_id: payment.payment_id, reason: "nope" }, "collector")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(upsertStaff, { email: "x@example.com", name: "X", role: "viewer", status: "active" }, "manager")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(updateSettings, { values: { brand_name: "X" } }, "manager")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("records actor id and role on every audit row", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" }, "collector");
    const snap = await w.snapshot();
    const rows = snap.audit.filter((a) => a.data.action === "payment.record");
    expect(rows[0]!.data).toMatchObject({ actor_id: "S-003", actor_role: "collector" });
  });

  it("protects the last owner", async () => {
    const w = await createWorld();
    await expect(w.run(upsertStaff, { staff_id: "S-001", email: "owner@example.com", name: "Owner", role: "manager", status: "active" })).rejects.toThrow(/last active owner/);
    const disabled = await w.value(upsertStaff, { staff_id: "S-004", email: "viewer@example.com", name: "viewer", role: "viewer", status: "disabled" });
    expect(disabled.staff.status).toBe("disabled");
    await expect(w.run(createCustomer, {}, "viewer")).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("derived views", () => {
  const subj = (d: number | null, extra: Partial<{ bill_status: string; account_status: string }> = {}) => ({ days_left: d, bill_status: "paid", account_status: "active", ...extra });

  it("buckets are cumulative", () => {
    const rows = [subj(0), subj(1), subj(2), subj(3), subj(5), subj(7), subj(8), subj(-1), subj(null), subj(10, { account_status: "suspended" }), subj(20, { bill_status: "unpaid" })];
    const counts = chipCounts(rows);
    expect(counts).toMatchObject({ d1: 2, d2: 3, d3: 4, w1: 6, active: 2, expired: 2, inactive: 1, unpaid: 1, all: 11 });
    expect(inChip("w1", subj(0))).toBe(true);
  });

  it("days left is computed, never stored", () => {
    expect(daysLeft("2026-03-09", TODAY)).toBe(-1);
    expect(daysLeft("", TODAY)).toBeNull();
  });

  it("computes package profit and margin", async () => {
    const w = await createWorld();
    const { pkg } = await seed(w, { expires_on: "2026-03-20" });
    const snap = await w.snapshot();
    const stats = packageStats(pkg, snap.customers.map((c) => c.data), TODAY);
    expect(stats).toMatchObject({ profit: 700, activeCount: 1, monthlyProfit: 700, monthlyRevenue: 2500 });
    expect(stats.margin).toBeCloseTo(0.28);
  });
});
