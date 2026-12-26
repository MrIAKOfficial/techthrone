import { describe, expect, it } from "vitest";
import { createPackage } from "@/lib/domain/packages";
import { createCustomer, updateCustomer } from "@/lib/domain/customers";
import {
  activateOnCredit,
  generateInvoice,
  recordPayment,
} from "@/lib/domain/billing";
import { planImport } from "@/lib/domain/imports";
import { createWorld, type World } from "@/lib/testing/world";

// World clock: 2026-03-10 in Karachi.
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

describe("customer's own monthly price", () => {
  it("bills their own price and books profit against the package cost", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { monthly_price: "1500" });
    expect(c.monthly_price).toBe(1500);
    const { invoice } = await w.value(generateInvoice, {
      customer_id: c.customer_id,
    });
    expect(invoice.amount).toBe(1500);
    const { payment } = await w.value(recordPayment, {
      customer_id: c.customer_id,
      method: "cash",
    });
    expect(payment.profit_at_payment).toBe(800);
  });

  it("blank means the package price, and it can be changed later", async () => {
    const w = await createWorld();
    const { c } = await seed(w, { monthly_price: "" });
    expect(c.monthly_price).toBe(0);
    expect(
      (await w.value(generateInvoice, { customer_id: c.customer_id })).invoice
        .amount,
    ).toBe(1000);
    const { customer } = await w.value(updateCustomer, {
      ...c,
      monthly_price: "1200",
      expires_on: "",
    });
    expect(customer.monthly_price).toBe(1200);
    const { invoice } = await w.value(generateInvoice, {
      customer_id: c.customer_id,
      replace: true,
    });
    expect(invoice.amount).toBe(1200);
  });

  it("imports a monthly_price column", () => {
    const snap = {
      customers: [],
      packages: [
        { row: 2, data: { package_id: "PKG-001", package_name: "Basic" } },
      ],
    } as never;
    const plan = planImport(
      'name,whatsapp,package,monthly_price\nAli,03001234567,Basic,"1,200"\nBad,03001234568,Basic,abc\n',
      snap,
      "2026-03-10",
    );
    expect(plan.rows[0]).toMatchObject({ action: "create" });
    expect(plan.rows[0]!.data!.monthly_price).toBe(1200);
    expect(plan.rows[1]).toMatchObject({ action: "reject" });
  });
});

describe("bills for earlier dates", () => {
  it("a running customer is billed from their real start date", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const { invoice } = await w.value(generateInvoice, {
      customer_id: c.customer_id,
      period_from: "2026-02-05",
      issued_on: "2026-02-05",
    });
    expect(invoice).toMatchObject({
      period_from: "2026-02-05",
      period_to: "2026-03-05",
      issued_on: "2026-02-05",
    });
    const { customer } = await w.value(recordPayment, {
      customer_id: c.customer_id,
      method: "cash",
      paid_on: "2026-02-20",
    });
    expect(customer).toMatchObject({
      activated_on: "2026-02-05",
      expires_on: "2026-03-05",
      billing_day: 5,
    });
    // The next bill continues from there.
    const next = await w.value(generateInvoice, { customer_id: c.customer_id });
    expect(next.invoice).toMatchObject({
      period_from: "2026-03-10",
      period_to: "2026-04-10",
    });
  });

  it("an open bill can be moved to earlier dates", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(generateInvoice, { customer_id: c.customer_id });
    const { invoice, reused } = await w.value(generateInvoice, {
      customer_id: c.customer_id,
      period_from: "2026-01-15",
    });
    expect(reused).toBe(true);
    expect(invoice).toMatchObject({
      period_from: "2026-01-15",
      period_to: "2026-02-15",
    });
  });

  it("pay later works on a back-dated bill whose due date has passed", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(generateInvoice, {
      customer_id: c.customer_id,
      period_from: "2026-01-01",
      issued_on: "2026-01-01",
    });
    const { invoice } = await w.value(activateOnCredit, {
      customer_id: c.customer_id,
      reason: "running customer",
    });
    expect(invoice.due_on).toBe("2026-03-10");
  });

  it("an old period never moves the term backwards", async () => {
    const w = await createWorld();
    const { c } = await seed(w, {
      activated_on: "2026-03-01",
      expires_on: "2026-04-01",
    });
    await w.value(generateInvoice, {
      customer_id: c.customer_id,
      period_from: "2026-01-01",
    });
    const { customer } = await w.value(recordPayment, {
      customer_id: c.customer_id,
      method: "cash",
    });
    expect(customer.expires_on).toBe("2026-04-01");
  });

  it("rejects future bill dates and dates over a year back", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await expect(
      w.run(generateInvoice, {
        customer_id: c.customer_id,
        issued_on: "2026-03-11",
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      w.run(generateInvoice, {
        customer_id: c.customer_id,
        period_from: "2024-12-01",
      }),
    ).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("package figures use real customer prices", () => {
  it("averages, ranges and tiers come from what each customer pays", async () => {
    const { packageStats } = await import("@/lib/domain/derive");
    const pkg = {
      package_id: "PKG-1",
      package_name: "Plus",
      speed: "6Mbps",
      base_price: 700,
      sell_price: 1500,
      duration_days: 30,
      is_active: true,
      parent_company: "X",
    } as unknown as Parameters<typeof packageStats>[0];
    const cust = (id: string, monthly_price: number) =>
      ({
        customer_id: id,
        package_id: "PKG-1",
        account_status: "active",
        activated_on: "2026-12-01",
        expires_on: "2027-01-20",
        monthly_price,
        archived_on: "",
      }) as unknown as Parameters<typeof packageStats>[1][number];
    const s = packageStats(
      pkg,
      [cust("a", 1000), cust("b", 1200), cust("c", 1200), cust("d", 0)],
      "2026-12-26",
    );
    expect(s.activeCount).toBe(4);
    expect([s.minPrice, s.maxPrice, s.avgPrice]).toEqual([1000, 1500, 1225]);
    expect(s.avgProfit).toBe(525);
    expect(s.monthlyProfit).toBe(1000 + 1200 + 1200 + 1500 - 4 * 700);
    expect(s.tiers[0]).toEqual({ price: 1200, count: 2 });
  });
});
