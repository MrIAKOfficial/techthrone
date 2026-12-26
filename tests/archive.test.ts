import { describe, expect, it } from "vitest";
import { createPackage } from "@/lib/domain/packages";
import {
  createCustomer,
  deleteCustomer,
  restoreCustomer,
} from "@/lib/domain/customers";
import { generateInvoice, recordPayment } from "@/lib/domain/billing";
import { deleteStaff, restoreStaff, upsertStaff } from "@/lib/domain/admin";
import { customerRows } from "@/lib/domain/views";
import { serviceHistory } from "@/lib/domain/derive";
import { current, settingsOf } from "@/lib/snapshot";
import { createWorld, type World } from "@/lib/testing/world";

async function seed(w: World) {
  const { package: pkg } = await w.value(createPackage, {
    package_name: "Fiber 20",
    speed: "20 Mbps",
    base_price: 1800,
    sell_price: 2500,
    duration_days: 30,
    is_active: true,
    parent_company: "Nayatel",
  });
  const { customer } = await w.value(createCustomer, {
    name: "Ali Khan",
    whatsapp: "03001234567",
    package_id: pkg.package_id,
  });
  return { pkg, c: customer };
}

describe("deleting customers", () => {
  it("removes a customer with no history for good", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    const res = await w.value(deleteCustomer, {
      customer_id: c.customer_id,
      reason: "duplicate entry",
    });
    expect(res.mode).toBe("deleted");
    const snap = await w.snapshot();
    expect(snap.customers).toHaveLength(0);
    expect(snap.audit.some((a) => a.data.action === "customer.delete")).toBe(
      true,
    );
  });

  it("archives a connected customer with no bills, keeping their service dates", async () => {
    const w = await createWorld();
    const { pkg } = await seed(w);
    const { customer } = await w.value(createCustomer, {
      name: "Running Customer",
      whatsapp: "03007654321",
      package_id: pkg.package_id,
      activated_on: "2026-10-05",
      expires_on: "2026-11-05",
    });
    const res = await w.value(deleteCustomer, {
      customer_id: customer.customer_id,
      reason: "terminated",
    });
    expect(res.mode).toBe("archived");
    const snap = await w.snapshot();
    const kept = snap.customers.find(
      (r) => r.data.customer_id === customer.customer_id,
    )!;
    expect(kept.data.archived_on).not.toBe("");
    expect(kept.data.activated_on).toBe("2026-10-05");
    expect(kept.data.expires_on).toBe("2026-11-05");
    const h = serviceHistory(kept.data, [], []);
    expect(h).toMatchObject({
      from: "2026-10-05",
      to: "2026-11-05",
      bills: 0,
      paid: 0,
    });
  });

  it("blocks while a bill is unpaid", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await w.value(generateInvoice, { customer_id: c.customer_id });
    await expect(
      w.run(deleteCustomer, { customer_id: c.customer_id, reason: "left" }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("archives a customer with payments, keeps history, and can restore", async () => {
    const w = await createWorld();
    const { c, pkg } = await seed(w);
    await w.value(generateInvoice, { customer_id: c.customer_id });
    await w.value(recordPayment, {
      customer_id: c.customer_id,
      method: "cash",
    });
    const res = await w.value(deleteCustomer, {
      customer_id: c.customer_id,
      reason: "connection terminated",
    });
    expect(res.mode).toBe("archived");

    let snap = await w.snapshot();
    const row = snap.customers[0]!.data;
    expect(row).toMatchObject({
      account_status: "cancelled",
      archived_on: "2026-03-10",
    });
    expect(snap.payments).toHaveLength(1);
    expect(current(snap.customers)).toHaveLength(0);
    const rows = (o?: { archived?: "exclude" | "include" | "only" }) =>
      customerRows(snap, "2026-03-10", "https://x", settingsOf(snap), o);
    expect(rows()).toHaveLength(0);
    expect(rows({ archived: "only" })).toHaveLength(1);

    // Their number can't be reused while archived, and imports/bills refuse them.
    await expect(
      w.run(createCustomer, {
        name: "New",
        whatsapp: "03001234567",
        package_id: pkg.package_id,
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    await w.value(restoreCustomer, {
      customer_id: c.customer_id,
      reason: "came back",
    });
    snap = await w.snapshot();
    expect(snap.customers[0]!.data).toMatchObject({
      archived_on: "",
      account_status: "cancelled",
    });
  });

  it("collectors cannot delete", async () => {
    const w = await createWorld();
    const { c } = await seed(w);
    await expect(
      w.run(
        deleteCustomer,
        { customer_id: c.customer_id, reason: "x left" },
        "collector",
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("removing staff", () => {
  it("removes unused staff, archives those with work, never yourself", async () => {
    const w = await createWorld();
    const { staff } = await w.value(upsertStaff, {
      email: "temp@example.com",
      name: "Temp",
      role: "viewer",
      status: "active",
    });
    expect(
      (
        await w.value(deleteStaff, {
          staff_id: staff.staff_id,
          reason: "never joined",
        })
      ).mode,
    ).toBe("deleted");

    // The collector records a payment, so they are archived, not removed.
    const { c } = await seed(w);
    await w.value(generateInvoice, { customer_id: c.customer_id });
    await w.value(
      recordPayment,
      { customer_id: c.customer_id, method: "cash" },
      "collector",
    );
    expect(
      (
        await w.value(deleteStaff, {
          staff_id: "S-003",
          reason: "left the company",
        })
      ).mode,
    ).toBe("archived");
    let snap = await w.snapshot();
    expect(
      snap.staff.find((s) => s.data.staff_id === "S-003")!.data,
    ).toMatchObject({ status: "disabled", archived_on: "2026-03-10" });

    await expect(
      w.run(deleteStaff, { staff_id: "S-001", reason: "oops self" }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      w.run(
        deleteStaff,
        { staff_id: "S-004", reason: "manager try" },
        "manager",
      ),
    ).rejects.toMatchObject({ code: "forbidden" });

    await w.value(restoreStaff, { staff_id: "S-003", reason: "rehired" });
    snap = await w.snapshot();
    expect(
      snap.staff.find((s) => s.data.staff_id === "S-003")!.data,
    ).toMatchObject({ status: "disabled", archived_on: "" });
  });
});
