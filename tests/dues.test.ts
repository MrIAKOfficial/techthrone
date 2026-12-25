import { describe, expect, it } from "vitest";
import { createPackage } from "@/lib/domain/packages";
import { createCustomer } from "@/lib/domain/customers";
import {
  addOldDues,
  generateInvoice,
  recordPayment,
  reversePayment,
} from "@/lib/domain/billing";
import { customerRows } from "@/lib/domain/views";
import { settingsOf } from "@/lib/snapshot";
import { createWorld, type World } from "@/lib/testing/world";

// World clock: 2026-03-10 in Karachi. Package: base 700, price 1000.
async function seed(w: World, extra: Record<string, unknown> = {}) {
  const { package: pkg } = await w.value(createPackage, {
    package_name: "Basic",
    speed: "10 Mbps",
    base_price: 700,
    sell_price: 1000,
    duration_days: 30,
    billing_cycle: "monthly",
    is_active: true,
    parent_company: "Optix",
  });
  const { customer } = await w.value(createCustomer, {
    name: "Ali",
    whatsapp: "03001234567",
    package_id: pkg.package_id,
    ...extra,
  });
  return { pkg, c: customer };
}
const dues = async (w: World) => {
  const snap = await w.snapshot();
  return customerRows(snap, "2026-03-10", "https://x", settingsOf(snap))[0]!;
};

describe("old dues for running customers", () => {
  it("records old dues without touching the term", async () => {
    const w = await createWorld();
    const { c } = await seed(w, {
      activated_on: "2026-03-01",
      expires_on: "2026-04-01",
    });
    const { invoice, customer } = await w.value(addOldDues, {
      customer_id: c.customer_id,
      amount: 3000,
      months: 3,
      owed_since: "2025-12-01",
      label: "Dues Dec–Feb",
    });
    expect(invoice).toMatchObject({
      amount: 3000,
      status: "unpaid",
      credit_activated_on: "2026-03-10",
      period_from: "2025-12-01",
      period_to: "2026-02-28",
      package_name: "Dues Dec–Feb",
      cost: "2100",
    });
    expect(customer).toMatchObject({
      expires_on: "2026-04-01",
      bill_status: "unpaid",
    });
    expect((await dues(w)).dues_amount).toBe(3000);
  });

  it("is paid in parts; cost is booked in proportion and profit adds up", async () => {
    const w = await createWorld();
    const { c } = await seed(w, {
      activated_on: "2026-03-01",
      expires_on: "2026-04-01",
    });
    const { invoice } = await w.value(addOldDues, {
      customer_id: c.customer_id,
      amount: 3000,
      months: 3,
    });
    const p1 = await w.value(
      recordPayment,
      {
        customer_id: c.customer_id,
        invoice_no: invoice.invoice_no,
        amount: "1000",
        method: "cash",
      },
      "collector",
    );
    expect(p1.invoice).toMatchObject({ status: "unpaid", amount_paid: 1000 });
    expect(p1.payment).toMatchObject({
      base_price_at_payment: 700,
      profit_at_payment: 300,
    });
    expect(p1.customer.expires_on).toBe("2026-04-01");
    expect((await dues(w)).dues).toMatchObject([
      { amount: 2000, total: 3000, paid: 1000 },
    ]);

    // Paying without an amount pays the balance.
    const p2 = await w.value(recordPayment, {
      customer_id: c.customer_id,
      invoice_no: invoice.invoice_no,
      method: "cash",
    });
    expect(p2.payment.amount).toBe(2000);
    expect(p2.invoice).toMatchObject({ status: "paid", amount_paid: 3000 });
    expect(
      p1.payment.base_price_at_payment + p2.payment.base_price_at_payment,
    ).toBe(2100);
    expect(p2.customer.bill_status).toBe("paid");

    // Reversing the last part re-opens the balance.
    await w.value(reversePayment, {
      payment_id: p2.payment.payment_id,
      reason: "bounced",
    });
    expect((await dues(w)).dues_amount).toBe(2000);
  });

  it("0 months means no package cost (e.g. a loan)", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(addOldDues, {
      customer_id: c.customer_id,
      amount: 500,
      months: 0,
      label: "Router loan",
    });
    const { payment } = await w.value(recordPayment, {
      customer_id: c.customer_id,
      invoice_no: invoice.invoice_no,
      method: "cash",
    });
    expect(payment.profit_at_payment).toBe(500);
  });

  it("collectors cannot add dues", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await expect(
      w.run(
        addOldDues,
        { customer_id: c.customer_id, amount: 500 },
        "collector",
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("part payment of a monthly bill", () => {
  it("starts service and leaves the rest as dues (manager)", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(generateInvoice, {
      customer_id: c.customer_id,
    });
    const r = await w.value(
      recordPayment,
      { customer_id: c.customer_id, amount: "600", method: "cash" },
      "manager",
    );
    expect(r.customer).toMatchObject({
      activated_on: "2026-03-10",
      expires_on: "2026-04-10",
      bill_status: "unpaid",
    });
    expect(r.invoice).toMatchObject({
      status: "unpaid",
      amount_paid: 600,
      credit_activated_on: "2026-03-10",
    });
    expect((await dues(w)).dues).toMatchObject([
      { invoice_no: invoice.invoice_no, amount: 400 },
    ]);

    // Undo: the bill is open again and the term goes back.
    await w.value(reversePayment, {
      payment_id: r.payment.payment_id,
      reason: "wrong amount",
    });
    const row = await dues(w);
    expect(row).toMatchObject({
      open_invoice_no: invoice.invoice_no,
      dues_amount: 0,
      expires_on: "",
    });
  });

  it("collectors must take the full amount", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(generateInvoice, { customer_id: c.customer_id });
    await expect(
      w.run(
        recordPayment,
        { customer_id: c.customer_id, amount: "600", method: "cash" },
        "collector",
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a cancelled customer can still pay old dues", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(addOldDues, {
      customer_id: c.customer_id,
      amount: 800,
    });
    const { setCustomerStatus } = await import("@/lib/domain/customers");
    await w.value(setCustomerStatus, {
      customer_id: c.customer_id,
      account_status: "cancelled",
      reason: "left",
    });
    await expect(
      w.run(recordPayment, {
        customer_id: c.customer_id,
        invoice_no: invoice.invoice_no,
        method: "cash",
      }),
    ).resolves.toBeTruthy();
  });
});
