import { describe, expect, it } from "vitest";
import { createPackage } from "@/lib/domain/packages";
import { createCustomer } from "@/lib/domain/customers";
import { recordPayment } from "@/lib/domain/billing";
import { commitImport, planImport, rollbackImport } from "@/lib/domain/imports";
import { createWorld, type World } from "@/lib/testing/world";

async function seed(w: World) {
  await w.value(createPackage, {
    package_name: "Basic",
    speed: "10 Mbps",
    base_price: 700,
    sell_price: 1000,
    duration_days: 30,
    billing_cycle: "monthly",
    is_active: true,
    parent_company: "Optix",
  });
  await w.value(createCustomer, {
    name: "Old Ali",
    whatsapp: "03001111111",
    package_id: "PKG-001",
  });
}
const CSV = [
  "name,whatsapp,package,previous_dues,dues_months,dues_since",
  'New Sara,03002222222,Basic,"3,000",3,2025-12-01',
  "Old Ali,03001111111,Basic,1500,,",
  "Bad,03003333333,Basic,abc,,",
  "Bad2,03004444444,Basic,500,99,",
].join("\n");

describe("previous_dues import column", () => {
  it("previews, imports, does not duplicate, and rolls back", async () => {
    const w = await createWorld();
    await seed(w);
    const plan = planImport(CSV, await w.snapshot(), "2026-03-10");
    expect(plan.counts).toMatchObject({ create: 1, update: 1, reject: 2 });
    expect(plan.dues).toEqual({ count: 2, amount: 4500 });

    await w.run(
      commitImport,
      { csv: CSV, expected: { create: 1, update: 1 } },
      "owner",
      "import-dues-0001",
    );
    let snap = await w.snapshot();
    const dues = snap.invoices.map((i) => i.data);
    expect(dues).toHaveLength(2);
    expect(dues.find((i) => i.amount === 3000)).toMatchObject({
      period_from: "2025-12-01",
      cost: "2100",
      credit_activated_on: "2026-03-10",
      status: "unpaid",
    });
    expect(dues.find((i) => i.amount === 1500)).toMatchObject({
      period_from: "2026-03-10",
      cost: "700",
    });
    expect(snap.customers.every((c) => c.data.bill_status === "unpaid")).toBe(
      true,
    );

    // The same file again adds nothing.
    const again = planImport(CSV, snap, "2026-03-10");
    expect(again.dues.count).toBe(0);

    await w.value(rollbackImport, {
      import_request_id: "import-dues-0001",
      reason: "test file",
    });
    snap = await w.snapshot();
    expect(snap.invoices).toHaveLength(0);
    expect(snap.customers.map((c) => c.data.name)).toEqual(["Old Ali"]);
    expect(snap.customers[0]!.data.bill_status).toBe("paid");
  });

  it("rollback leaves a customer whose imported dues were paid", async () => {
    const w = await createWorld();
    await seed(w);
    await w.run(
      commitImport,
      { csv: CSV, expected: { create: 1, update: 1 } },
      "owner",
      "import-dues-0002",
    );
    const inv = (await w.snapshot()).invoices.find(
      (i) => i.data.amount === 1500,
    )!.data;
    await w.value(recordPayment, {
      customer_id: inv.customer_id,
      invoice_no: inv.invoice_no,
      amount: "500",
      method: "cash",
    });
    const rb = await w.value(rollbackImport, {
      import_request_id: "import-dues-0002",
      reason: "test file",
    });
    expect(rb.skipped.map((x) => x.customer_id)).toEqual([inv.customer_id]);
    expect(
      (await w.snapshot()).invoices.some(
        (i) => i.data.invoice_no === inv.invoice_no,
      ),
    ).toBe(true);
    expect(rb.removed).toBe(1);
  });
});
